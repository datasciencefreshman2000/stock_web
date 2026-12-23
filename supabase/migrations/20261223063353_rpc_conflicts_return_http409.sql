-- Keep optimistic concurrency checks; custom 40001 can loop inside PostgREST.
DO $migration$
declare
  signature text;
  definition text;
begin
  foreach signature in array array[
    'public.apply_app_operation(text,jsonb,uuid,uuid,bigint,jsonb)',
    'public.apply_cash_adjustment(uuid,jsonb,uuid)'
  ] loop
    definition := pg_get_functiondef(signature::regprocedure);
    definition := replace(definition, 'errcode=''40001''', 'errcode=''PT409''');
    if position('40001' in definition) > 0 then
      raise exception 'Unconverted serialization code in %', signature;
    end if;
    execute definition;
  end loop;
end $migration$;
