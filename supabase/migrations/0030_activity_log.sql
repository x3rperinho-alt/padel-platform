-- Журнал действий для админов (лига 048): база сама пишет в logs, кто что сделал с турнирами и играми.
-- Любая ошибка записи в журнал гасится — само действие (создание, удаление, запись…) никогда из-за журнала не падает.

create or replace function public.log_tname(p_name text, p_date date)
returns text language sql stable as $$
  select '«' || coalesce(nullif(p_name, ''), '—') || '»' || coalesce(' · ' || to_char(p_date, 'DD.MM'), '')
$$;

-- турниры / игры: создание, удаление, смена названия или даты, отмена
create or replace function public.trg_tournament_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare r public.tournaments; a text; k text;
begin
  begin
    if tg_op = 'DELETE' then r := old; else r := new; end if;
    if r.league_id is distinct from '048' then return null; end if;
    k := case when r.settings->>'kind' = 'ftour' then 'гру' else 'турнір' end;
    if tg_op = 'INSERT' then
      a := 'Створив ' || k || ' ' || log_tname(r.name, r.date);
    elsif tg_op = 'DELETE' then
      a := 'Видалив ' || k || ' ' || log_tname(r.name, r.date);
    elsif new.status is distinct from old.status and new.status = 'cancelled' then
      a := 'Скасував ' || k || ' ' || log_tname(r.name, r.date);
    elsif new.name is distinct from old.name or new.date is distinct from old.date
       or (new.settings->>'time') is distinct from (old.settings->>'time') then
      a := 'Змінив ' || k || ': ' || log_tname(old.name, old.date) || coalesce(' ' || (old.settings->>'time'), '')
        || ' → ' || log_tname(new.name, new.date) || coalesce(' ' || (new.settings->>'time'), '');
    end if;
    if a is not null then
      insert into public.logs (league_id, user_id, action) values (r.league_id, auth.uid(), a);
    end if;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists tournaments_activity_log on public.tournaments;
create trigger tournaments_activity_log after insert or update or delete on public.tournaments
  for each row execute function public.trg_tournament_log();

-- события игр (их пишут функции базы): анонс, запись, выход, счёт, спор, отмена
create or replace function public.trg_game_event_log()
returns trigger language plpgsql security definer set search_path = public as $$
declare nm text; who uuid; a text;
begin
  begin
    if new.league_id is distinct from '048' then return null; end if;
    select log_tname(t.name, t.date) into nm from public.tournaments t where t.league_id = new.league_id and t.id = new.tournament_id;
    if nm is null then nm := '«' || coalesce(new.tournament_id, '—') || '»'; end if;
    select p.user_id into who from public.players p where p.league_id = new.league_id and p.id = new.actor;
    a := case
      when new.kind = 'announce' or (new.kind = 'created' and coalesce((new.payload->>'announce')::boolean, false)) then 'Опублікував анонс у групі: ' || nm
      when new.kind = 'joined' then 'Записався: ' || nm || case when new.payload->>'status' = 'reserve' then ' (резерв)' else '' end
      when new.kind = 'left' then 'Виписався: ' || nm
      when new.kind = 'cancelled' then 'Скасував: ' || nm
      when new.kind = 'scored' then 'Вніс рахунок: ' || nm
      when new.kind = 'disputed' then 'Оскаржив рахунок: ' || nm
      when new.kind = 'resolved' then 'Вирішив спір: ' || nm
      else null end;
    if a is not null then
      insert into public.logs (league_id, user_id, action) values (new.league_id, coalesce(who, auth.uid()), a);
    end if;
  exception when others then null;
  end;
  return null;
end $$;

drop trigger if exists game_events_activity_log on public.game_events;
create trigger game_events_activity_log after insert on public.game_events
  for each row execute function public.trg_game_event_log();

-- триггерные функции не вызываются напрямую через API
revoke all on function public.trg_tournament_log() from public, anon, authenticated;
revoke all on function public.trg_game_event_log() from public, anon, authenticated;
