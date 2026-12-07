-- Read-only checks after the cash_adjustments_and_query_indexes migration.
with checks(item,ok) as (
  select 'cash_adjustment_rpc',to_regprocedure('public.apply_cash_adjustment(uuid,jsonb,uuid)') is not null
  union all select 'operation_foreign_key_index',to_regclass('public.balance_adjustments_operation_idx') is not null
  union all select 'ledger_stable_pagination_index',to_regclass('public.capital_movements_month_cursor_idx') is not null
  union all select 'cash_adjustment_rpc_permissions',coalesce((
    select has_function_privilege('service_role',p.oid,'EXECUTE')
      and not has_function_privilege('anon',p.oid,'EXECUTE')
      and not has_function_privilege('authenticated',p.oid,'EXECUTE')
      and not p.prosecdef
      and array_to_string(p.proconfig,',') like '%search_path=%'
    from pg_proc p where p.oid=to_regprocedure('public.apply_cash_adjustment(uuid,jsonb,uuid)')
  ),false)
  union all select 'legacy_trigger_search_path',not exists (
    select 1 from pg_proc p where p.oid=to_regprocedure('public.set_updated_at()')
      and not coalesce(array_to_string(p.proconfig,',') like '%search_path=%',false)
  )
)
select item,case when ok then 'PASS' else 'FAIL' end as status from checks order by item;
