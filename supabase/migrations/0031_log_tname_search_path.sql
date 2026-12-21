-- журнал действий: фиксированный search_path у вспомогательной функции (предупреждение советника Supabase)
alter function public.log_tname(text, date) set search_path = public;
