begin;
-- NULL distinguishes old checkpoints whose dividend state was never stored.
alter table public.fifo_checkpoints add column if not exists dividend_income numeric;

create or replace function public.write_fifo_checkpoints(p_revision bigint,p_rows jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
declare item jsonb;
begin
  perform 1 from public.app_state where id for update;
  if p_revision<>(select revision from public.app_state where id) then return false; end if;
  for item in select value from jsonb_array_elements(p_rows) loop
    insert into public.fifo_checkpoints(account,ticker,as_of_date,lots,total_cost,realized_pnl,total_fee,total_tax,dividend_income,unmatched_sell_balance,unmatched_sell_qty,unmatched_sell_value,trade_count,calculation_version)
    values(item->>'account',item->>'ticker',(item->>'as_of_date')::date,item->'lots',(item->>'total_cost')::numeric,(item->>'realized_pnl')::numeric,(item->>'total_fee')::numeric,(item->>'total_tax')::numeric,(item->>'dividend_income')::numeric,(item->>'unmatched_sell_balance')::numeric,(item->>'unmatched_sell_qty')::numeric,(item->>'unmatched_sell_value')::numeric,(item->>'trade_count')::integer,2)
    on conflict(account,ticker,as_of_date) do update set lots=excluded.lots,total_cost=excluded.total_cost,realized_pnl=excluded.realized_pnl,total_fee=excluded.total_fee,total_tax=excluded.total_tax,dividend_income=excluded.dividend_income,unmatched_sell_balance=excluded.unmatched_sell_balance,unmatched_sell_qty=excluded.unmatched_sell_qty,unmatched_sell_value=excluded.unmatched_sell_value,trade_count=excluded.trade_count,calculation_version=2;
  end loop;
  -- Batch retention inside the same transaction (avoid one HTTP call per ticker).
  delete from public.fifo_checkpoints f using (
    select account,ticker,as_of_date,
      row_number() over(partition by account,ticker order by as_of_date desc) as position
    from public.fifo_checkpoints
    where (account,ticker) in (
      select value->>'account',value->>'ticker' from jsonb_array_elements(p_rows)
    )
  ) ranked
  where (f.account,f.ticker,f.as_of_date)=(ranked.account,ranked.ticker,ranked.as_of_date)
    and ranked.position>2 and extract(day from (f.as_of_date+1))<>1;
  return true;
end $$;

-- Return one checkpoint per symbol rather than downloading every month-end.
create or replace function public.latest_fifo_checkpoints(p_accounts text[],p_before date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(q)),'[]'::jsonb) from (
    select distinct on (account,ticker) * from public.fifo_checkpoints
    where account=any(p_accounts) and as_of_date<=p_before
    order by account,ticker,as_of_date desc
  ) q;
$$;

-- Only daily closing points and the fields needed by the chart cross the API.
create or replace function public.dashboard_history(p_account text,p_start date)
returns jsonb language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(to_jsonb(q) order by q.date),'[]'::jsonb) from (
    select distinct on (snapshot_date_taipei)
      snapshot_date_taipei as date,snapshot_at,account_total_twd as total_assets,
      market_value_twd as market_value,cash_twd as cash,invested_twd as invested,
      realized_pnl_twd as realized_pnl,unrealized_pnl_twd as unrealized_pnl
    from public.account_snapshots
    where account=p_account and snapshot_date_taipei>=p_start
      and coalesce(payload->>'valuation_complete','true')='true'
    order by snapshot_date_taipei,snapshot_at desc
  ) q;
$$;
create index if not exists account_snapshots_dashboard_day_idx
  on public.account_snapshots(account,snapshot_date_taipei,snapshot_at desc);

revoke all on function public.latest_fifo_checkpoints(text[],date),public.dashboard_history(text,date) from public,anon,authenticated;
grant execute on function public.latest_fifo_checkpoints(text[],date),public.dashboard_history(text,date) to service_role;
notify pgrst,'reload schema';
commit;
