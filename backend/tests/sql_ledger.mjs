import { PGlite } from '../../frontend/node_modules/@electric-sql/pglite/dist/index.js'
import { fileURLToPath } from 'node:url'
process.chdir(fileURLToPath(new URL('../..', import.meta.url)))
import { readFile, readdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
const db = new PGlite()
await db.exec('create role anon; create role authenticated; create role service_role bypassrls;')
const schema = (await readFile('backend/sql/schema.sql','utf8')).replace('create extension if not exists "pgcrypto";','')
await db.exec(schema)
for (const name of (await readdir('backend/sql/migrations')).filter(n=>n.endsWith('.sql')).sort()) await db.exec(await readFile('backend/sql/migrations/'+name,'utf8'))
await db.exec("insert into cash_accounts(name,currency,amount) values('duplicate','TWD',5),('duplicate','TWD',7)")
const migration=(await readdir('supabase/migrations')).find(name=>name.endsWith('_reliable_ledger.sql'))
const sql=await readFile('supabase/migrations/'+migration,'utf8')
await db.exec(sql)
const scalar = async sql=>(await db.query(sql)).rows[0]
assert.equal((await scalar("select amount::float8 as amount from cash_accounts where name='duplicate' and archived_at is null")).amount,12)
assert.equal((await scalar("select count(*)::integer as n from cash_accounts where name='duplicate' and archived_at is not null")).n,1)
await db.exec(sql) // repeatable and no second merge
await db.exec('create or replace function public.set_updated_at() returns trigger language plpgsql as $$ begin new.updated_at=now(); return new; end $$;')
for (const name of (await readdir('supabase/migrations')).filter(n=>n.endsWith('.sql') && n!==migration).sort()) {
  const upgrade=await readFile('supabase/migrations/'+name,'utf8')
  await db.exec(upgrade)
  await db.exec(upgrade) // additive upgrades also support a safe replay
}
assert.ok((await db.query("select proconfig from pg_proc where oid='public.set_updated_at()'::regprocedure")).rows[0].proconfig.some(value=>value.startsWith('search_path=')))
assert.equal((await scalar("select amount::float8 as amount from cash_accounts where name='duplicate' and archived_at is null")).amount,12)
await db.exec("insert into cash_accounts(name,currency,amount) values('test-bank','TWD',100000); insert into manual_values(key,value) values('invested_美股',2000) on conflict(key) do update set value=2000;")
const revision = async ()=>(await scalar('select app_data_revision() as n')).n
const call = async (action,payload,id,op,effects,rev=null)=>(await db.query('select apply_app_operation($1,$2,$3,$4,$5,$6) as result',[action,payload,id,op,rev,effects])).rows[0].result
let request={movement_date:'2026-10-28',from_bucket:'test-bank',to_bucket:'美股',amount:32000,currency:'TWD',to_amount:1000,to_currency:'USD',note:'synthetic'}
let effects=[{kind:'cash',bucket:'test-bank',currency:'TWD',delta:'-32000'},{kind:'account',bucket:'美股',currency:'USD',delta:'1000'}]
const op='00000000-0000-4000-8000-000000000001'
const created=await call('movement.create',request,null,op,effects,await revision())
await call('movement.create',request,null,op,effects,0) // replay after revision changes
assert.equal((await scalar("select value::float8 as amount from manual_values where key='invested_美股'")).amount,3000)
assert.equal((await scalar("select amount::float8 as amount from cash_accounts where name='test-bank' and archived_at is null")).amount,68000)
await assert.rejects(call('movement.create',{...request,amount:32001},null,op,effects,await revision()))
request={movement_date:'2026-10-28',from_bucket:'美股',to_bucket:'test-bank',amount:500,currency:'USD',to_amount:16000,to_currency:'TWD'}
effects=[{kind:'account',bucket:'美股',currency:'USD',delta:'-500',available_cash:'1000'},{kind:'cash',bucket:'test-bank',currency:'TWD',delta:'16000'}]
const r=await revision()
await call('movement.create',request,null,'00000000-0000-4000-8000-000000000002',effects,r)
assert.equal((await scalar("select value::float8 as amount from manual_values where key='invested_美股'")).amount,2500)
assert.equal((await scalar("select amount::float8 as amount from cash_accounts where name='test-bank' and archived_at is null")).amount,84000)
await assert.rejects(call('movement.create',request,null,'00000000-0000-4000-8000-000000000003',effects,r)) // concurrent stale calculation
await assert.rejects(call('movement.create',request,null,'00000000-0000-4000-8000-000000000004',[...effects,{kind:'invalid',delta:1}],await revision()))
assert.equal((await scalar("select amount::float8 as amount from cash_accounts where name='test-bank' and archived_at is null")).amount,84000) // full rollback
await assert.rejects(call('movement.create',{...request,currency:'TWD'},null,'00000000-0000-4000-8000-000000000005',effects,await revision()))
await assert.rejects(call('movement.create',request,null,'00000000-0000-4000-8000-000000000006',[{...effects[0],available_cash:'100'}],await revision()))
// Audited calibration then editing/deleting older ledger entries must preserve confirmed cash.
const bank=await scalar("select id,updated_at from cash_accounts where name='test-bank' and archived_at is null")
await call('cash.update',{amount:90000,currency:'TWD',expected_updated_at:bank.updated_at.toISOString()},bank.id,'00000000-0000-4000-8000-000000000007',[])
assert.equal((await scalar('select count(*)::integer as n from balance_adjustments')).n,1)
const deleted=await call('movement.delete',{},created.id,'00000000-0000-4000-8000-000000000008',[{kind:'cash',bucket:'test-bank',currency:'TWD',delta:'32000'}],await revision())
assert.ok(deleted.balance_effect_note)
assert.equal((await scalar("select amount::float8 as amount from cash_accounts where name='test-bank' and archived_at is null")).amount,90000)
await assert.rejects(call('investment.bulk',{investments:[{id:'00000000-0000-4000-8000-000000000099',name:'deleted',cost:0,value:0,cash_amount:0,currency:'TWD'}]},null,'00000000-0000-4000-8000-000000000009',[]))
// Keyset pagination must not drop same-day/same-timestamp trades.
await db.exec("insert into trades(account,ticker,date,buy_qty,price,fee) select '美股','PAGE','2026-01-01',1,1,0 from generate_series(1,4)")
const page1=(await db.query("select list_app_trades_page('美股','PAGE',null,null,null,2) as rows")).rows[0].rows
assert.equal(page1.length,3)
const before={date:page1[1].date,created_at:page1[1].created_at,id:page1[1].id}
const page2=(await db.query("select list_app_trades_page('美股','PAGE',null,null,$1,2) as rows",[before])).rows[0].rows
assert.equal(page2.length,2);assert.equal(new Set([...page1.slice(0,2),...page2].map(row=>row.id)).size,4)
const rev=await revision()
assert.ok((await db.query('select publish_app_caches($1,$2) as stamp',[rev,{main:{ok:true}}])).rows[0].stamp)
assert.ok((await scalar("select read_app_cache('main') as payload")).payload)
await db.exec("update cash_accounts set amount=amount+1 where name='test-bank'")
assert.equal((await scalar("select read_app_cache('main') as payload")).payload,null)
assert.equal((await db.query('select publish_app_caches($1,$2) as stamp',[rev,{main:{ok:true}}])).rows[0].stamp,null)
await db.exec('set role anon')
await assert.rejects(db.query("select read_app_cache('main')"))
await db.exec('reset role')
console.log('PASS: complete schema + migrations, duplicate archive/idempotent upgrade, TWD → USD, USD → TWD, replay/conflict, rollback, currency/cash guard, revision CAS cache, anon denied')
await db.close()
// Build a genuinely empty new environment, without legacy personal seed balances.
execFileSync('python',['backend/scripts/database_setup.py'])
const clean = new PGlite()
await clean.exec('create role anon; create role authenticated; create role service_role bypassrls;')
await clean.exec((await readFile('tmp/database_setup.sql','utf8')).replace('create extension if not exists "pgcrypto";',''))
for (const table of ['trades','cash_accounts','manual_values','manual_investments','capital_movements']) {
  assert.equal((await clean.query(`select count(*)::int as n from ${table}`)).rows[0].n,0,`${table} must start empty`)
}
const cashVerification=(await clean.exec(await readFile('backend/sql/verify_cash_adjustments.sql','utf8')))[0].rows
assert.equal(cashVerification.length,5)
assert.ok(cashVerification.every(row=>row.status==='PASS'))
const verification = await clean.exec(await readFile('backend/sql/verify_reliable_ledger.sql','utf8'))
assert.equal(verification.length,1)
assert.equal(verification[0].rows[0].item,'overall')
assert.equal(verification[0].rows[0].detail,'50 checks; 0 failed')
assert.ok(verification[0].rows.every(row=>row.status==='PASS'))
await clean.exec('alter table public.cash_accounts disable row level security')
const failedVerification = (await clean.exec(await readFile('backend/sql/verify_reliable_ledger.sql','utf8')))[0].rows
assert.equal(failedVerification[0].status,'FAIL')
assert.ok(failedVerification.some(row=>row.kind==='table_permissions' && row.item==='cash_accounts' && row.status==='FAIL'))
await clean.exec('alter table public.cash_accounts enable row level security')

// A custom liability is the same balance used by summaries, not a second ledger.
const cashOp='10000000-0000-4000-8000-000000000001'
const debt=(await clean.query("select apply_app_operation('cash.create',$1,null,$2) as result",[
  {name:'小明借款',category:'負債',currency:'TWD',amount:-1000},cashOp,
])).rows[0].result
await clean.exec("insert into cash_accounts(name,currency,amount) values('銀行測試','TWD',5000)")
const adjustOp='10000000-0000-4000-8000-000000000002'
const payload={delta:250.25,reason:'已還部分款項',expected_updated_at:debt.updated_at}
const adjust=async (row,data,operation)=>(await clean.query('select apply_cash_adjustment($1,$2,$3) as result',[row,data,operation])).rows[0].result
const currentRevision=async ()=>(await clean.query('select app_data_revision() as n')).rows[0].n
const beforeRevision=await currentRevision()
await clean.query('select publish_app_caches($1,$2)',[beforeRevision,{main:{ok:true}}])
await clean.exec('set role service_role')
const updated=await adjust(debt.id,payload,adjustOp)
assert.equal(Number(updated.amount),-749.75)
assert.ok((await currentRevision())>beforeRevision)
assert.equal((await clean.query("select read_app_cache('main') as value")).rows[0].value,null)
const replayRevision=await currentRevision()
assert.deepEqual(await adjust(debt.id,payload,adjustOp),updated) // replay before checking stale version
assert.equal(await currentRevision(),replayRevision)
assert.equal((await clean.query("select count(*)::int as n from balance_adjustments where operation_id=$1",[adjustOp])).rows[0].n,1)
assert.equal(Number((await clean.query("select amount from cash_accounts where name='銀行測試'")).rows[0].amount),5000)
await assert.rejects(adjust(debt.id,{...payload,delta:300},adjustOp),e=>e.code==='22023')
await assert.rejects(adjust(debt.id,{...payload,delta:1},'10000000-0000-4000-8000-000000000003'),e=>e.code==='PT409')
for (const delta of [0,0.001,750,'NaN','Infinity']) {
  await assert.rejects(adjust(debt.id,{delta,reason:'invalid'},'10000000-0000-4000-8000-000000000004'),e=>e.code==='22023')
}
await assert.rejects(adjust(debt.id,{delta:1,reason:'   '},'10000000-0000-4000-8000-000000000004'),e=>e.code==='22023')
await assert.rejects(adjust('10000000-0000-4000-8000-000000000099',{delta:1,reason:'missing'},'10000000-0000-4000-8000-000000000004'),e=>e.code==='P0002')
assert.equal(await currentRevision(),replayRevision) // rejected writes roll back all effects
const cleared=await adjust(debt.id,{delta:749.75,reason:'結清',expected_updated_at:updated.updated_at},'10000000-0000-4000-8000-000000000005')
assert.equal(Number(cleared.amount),0)
assert.equal((await clean.query("select count(*)::int as n from balance_adjustments")).rows[0].n,2)
await clean.exec('reset role')
const large=(await clean.query("insert into cash_accounts(name,category,currency,amount) values('大額邊界','自訂資產','TWD',90071992547409) returning id")).rows[0]
await assert.rejects(adjust(large.id,{delta:0.01,reason:'unsafe cents'},'10000000-0000-4000-8000-000000000007'),e=>e.code==='22023')
const relative=(await clean.query("insert into cash_accounts(name,category,currency,amount) values('日常加減','自訂資產','TWD',1000) returning id")).rows[0]
const creditEffect=[{kind:'cash',bucket:'日常加減',currency:'TWD',delta:'100'}]
const credit=(await clean.query("select apply_app_operation('movement.create',$1,null,$2,null,$3) as result",[
  {movement_date:'2026-12-07',to_bucket:'日常加減',currency:'TWD',amount:100},
  '10000000-0000-4000-8000-000000000008',creditEffect,
])).rows[0].result
await adjust(relative.id,{delta:25,reason:'另一次相對加項'},'10000000-0000-4000-8000-000000000009')
await clean.query("select apply_app_operation('movement.delete','{}',$1,$2,null,$3)",[
  credit.id,'10000000-0000-4000-8000-000000000010',[{...creditEffect[0],delta:'-100'}],
])
assert.equal(Number((await clean.query('select amount from cash_accounts where id=$1',[relative.id])).rows[0].amount),1025,
  'relative adjustments must not be treated as absolute corrections when reversing an older movement')
await clean.exec("update cash_accounts set archived_at=now() where id='"+debt.id+"'")
await assert.rejects(adjust(debt.id,{delta:-1,reason:'archived'},'10000000-0000-4000-8000-000000000006'),e=>e.code==='P0002')
for (const role of ['anon','authenticated']) {
  await clean.exec('set role '+role)
  await assert.rejects(adjust(debt.id,payload,adjustOp),e=>e.code==='42501')
  await clean.exec('reset role')
}
assert.ok((await clean.query("select to_regclass('public.balance_adjustments_operation_idx') is not null as ok")).rows[0].ok)
assert.ok((await clean.query("select to_regclass('public.capital_movements_month_cursor_idx') is not null as ok")).rows[0].ok)
console.log('PASS: custom cash delta, service-role permissions, replay/stale conflict, audit, cache revision, overpayment rollback, settle, archived/anonymous denial, indexes')
// Dashboard reads one closing point per Taipei day, not hourly JSON payloads.
await clean.exec(`insert into account_snapshots(snapshot_at,snapshot_date,snapshot_hour,snapshot_date_taipei,snapshot_hour_taipei,account,account_total_twd,invested_twd,realized_pnl_twd,unrealized_pnl_twd,payload) values
 ('2026-07-01T01:00:00Z','2026-07-01',1,'2026-07-01',9,'__overall__',1000,100,10,0,'{}'),
 ('2026-07-01T15:00:00Z','2026-07-01',15,'2026-07-01',23,'__overall__',2000,100,10,20,'{}'),
 ('2026-07-02T01:00:00Z','2026-07-02',1,'2026-07-02',9,'__overall__',0,100,10,20,'{"valuation_complete":false}'),
 ('2026-07-01T15:00:00Z','2026-07-01',15,'2026-07-01',23,'爸媽美股',99999,100,10,20,'{}');`)
const historyRows=(await clean.query("select dashboard_history('__overall__','2026-07-01') as points")).rows[0].points
assert.equal(historyRows.length,1)
assert.equal(historyRows[0].total_assets,2000)
assert.equal(historyRows[0].date,'2026-07-01')
assert.equal(historyRows[0].payload,undefined)
const fifoRow={account:'台股',ticker:'DIV-CACHE',as_of_date:'2026-07-01',lots:[],total_cost:0,realized_pnl:0,total_fee:0,total_tax:0,dividend_income:24,unmatched_sell_balance:0,unmatched_sell_qty:0,unmatched_sell_value:0,trade_count:0}
const fifoRev=await currentRevision()
assert.equal((await clean.query('select write_fifo_checkpoints($1,$2) as ok',[fifoRev,[fifoRow]])).rows[0].ok,true)
assert.equal((await clean.query('select write_fifo_checkpoints($1,$2) as ok',[-1,[fifoRow]])).rows[0].ok,false)
await clean.query('select write_fifo_checkpoints($1,$2)',[fifoRev,[{...fifoRow,as_of_date:'2026-07-02',dividend_income:30}]])
const latestRows=(await clean.query("select latest_fifo_checkpoints(array['台股'],'2026-07-02') as points")).rows[0].points
const dividendRows=latestRows.filter(row=>row.ticker==='DIV-CACHE')
assert.equal(dividendRows.length,1)
assert.equal(dividendRows[0].dividend_income,30)
await clean.query('select write_fifo_checkpoints($1,$2)',[fifoRev,[{...fifoRow,as_of_date:'2026-06-30'},{...fifoRow,as_of_date:'2026-07-03'}]])
const keptDates=(await clean.query("select as_of_date::text as date from fifo_checkpoints where ticker='DIV-CACHE' order by as_of_date")).rows.map(row=>row.date)
assert.deepEqual(keptDates,['2026-06-30','2026-07-02','2026-07-03'])
for(const role of ['anon','authenticated']) {
  await clean.exec('set role '+role)
  await assert.rejects(clean.query("select dashboard_history('__overall__','2026-07-01')"),e=>e.code==='42501')
  await assert.rejects(clean.query("select latest_fifo_checkpoints(array['台股'],'2026-07-02')"),e=>e.code==='42501')
  await clean.exec('reset role')
}
console.log('PASS: daily history selection, scope and incomplete-valuation exclusion, compact results, dividend checkpoint persistence, latest-only checkpoints, revision guard and private RPCs')
const conflictRow=(await clean.query("insert into manual_investments(name,asset_type,currency,cost,value,cash_amount) values('conflict-test','其他','TWD',100,120,0) returning id")).rows[0]
for (const action of ['investment.update','investment.bulk']) {
  const item={id:conflictRow.id,expected_updated_at:'1900-01-01T00:00:00Z',value:999}
  await assert.rejects(clean.query('select apply_app_operation($1,$2,$3,$4)',[
    action,action==='investment.bulk'?{investments:[item]}:item,conflictRow.id,crypto.randomUUID(),
  ]),e=>e.code==='PT409')
}
assert.equal(Number((await clean.query('select value from manual_investments where id=$1',[conflictRow.id])).rows[0].value),120)
assert.equal((await clean.query("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and prosrc like '%40001%'")).rows.length,0)
console.log('PASS: stale individual/bulk investment writes return PT409 without overwriting values; no custom serialization failures remain')
await clean.close()
console.log('PASS: generated fresh-database setup creates all tables/RPCs without personal seed assets')
