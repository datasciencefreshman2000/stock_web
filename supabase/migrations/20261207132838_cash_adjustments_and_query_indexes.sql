-- Additive upgrade: same cash rows, revision lock and audit trail as existing writes.
begin;

create index if not exists balance_adjustments_operation_idx
  on public.balance_adjustments(operation_id);
-- Stable order for month-ledger pagination, even when timestamps are identical.
create index if not exists capital_movements_month_cursor_idx
  on public.capital_movements(movement_date desc,created_at desc,id desc);

-- Existing trigger only touches NEW; no schema lookup is needed.
do $$ begin
  if to_regprocedure('public.set_updated_at()') is not null then
    alter function public.set_updated_at() set search_path = '';
  end if;
end $$;

create or replace function public.apply_cash_adjustment(
  p_record_id uuid,p_payload jsonb,p_operation_id uuid
) returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  existing public.app_operations%rowtype;
  account_row public.cash_accounts%rowtype;
  request_data jsonb;
  result_data jsonb;
  change_amount numeric;
  next_amount numeric;
  adjustment_reason text;
begin
  -- Match apply_app_operation's lock order; avoid lost updates and deadlocks.
  perform 1 from public.app_state where id for update;
  request_data := jsonb_build_object('record_id',p_record_id,'payload',p_payload - 'operation_id');
  select * into existing from public.app_operations where operation_id=p_operation_id;
  if found then
    if existing.action<>'cash.adjust' or existing.request<>request_data then
      raise exception using errcode='22023',message='重試識別碼與原操作不一致';
    end if;
    return existing.result;
  end if;
  change_amount := (p_payload->>'delta')::numeric;
  adjustment_reason := trim(p_payload->>'reason');
  if change_amount is null or change_amount::text in ('NaN','Infinity','-Infinity')
      or change_amount=0 or change_amount<>round(change_amount,2)
      or adjustment_reason is null or adjustment_reason='' or length(adjustment_reason)>200 then
    raise exception using errcode='22023',message='請填寫非零的加減金額（最多兩位小數）及調整原因';
  end if;
  select * into account_row from public.cash_accounts
    where id=p_record_id and archived_at is null for update;
  if not found then raise exception using errcode='P0002',message='帳目不存在或已封存'; end if;
  if p_payload->>'expected_updated_at' is not null
      and (p_payload->>'expected_updated_at')::timestamptz is distinct from account_row.updated_at then
    raise exception using errcode='40001',message='餘額已更新，請重新讀取後再調整';
  end if;
  next_amount := coalesce(account_row.amount,0)+change_amount;
  if abs(next_amount)>90071992547409 then
    raise exception using errcode='22023',message='調整後金額太大，請分開記錄';
  end if;
  if (account_row.category='負債' and next_amount>0)
      or (account_row.category='應收款' and next_amount<0) then
    raise exception using errcode='22023',message='調整超過未結清金額，請核對正負方向';
  end if;
  update public.cash_accounts set amount=next_amount where id=p_record_id
    returning to_jsonb(cash_accounts.*) into result_data;
  insert into public.app_operations(operation_id,action,request,result)
    values(p_operation_id,'cash.adjust',request_data,result_data);
  insert into public.balance_adjustments(operation_id,kind,record_key,previous_value,new_value,reason)
    -- A relative delta must not suppress reversal of an older movement. The
    -- existing ledger reserves kind='cash' for absolute balance corrections.
    values(p_operation_id,'cash_delta',p_record_id::text,coalesce(account_row.amount,0),next_amount,adjustment_reason);
  return result_data;
end $$;

revoke all on function public.apply_cash_adjustment(uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.apply_cash_adjustment(uuid,jsonb,uuid) to service_role;

notify pgrst,'reload schema';
commit;
