create schema jazz_listening;
revoke all on schema jazz_listening from public;

create table jazz_listening.starts (
  listener_day date not null,
  browser_id uuid not null,
  primary key (listener_day, browser_id)
);
alter table jazz_listening.starts enable row level security;

create table jazz_listening.installation (
  singleton boolean primary key default true check (singleton),
  started_on date not null default ((current_timestamp at time zone 'America/New_York')::date)
);
alter table jazz_listening.installation enable row level security;
insert into jazz_listening.installation default values;

grant usage on schema jazz_listening to anon;
grant insert (listener_day, browser_id) on jazz_listening.starts to anon;
create policy "write a listening start for today"
  on jazz_listening.starts for insert to anon
  with check (listener_day = (current_timestamp at time zone 'America/New_York')::date);

create function public.record_jazz_listener(p_day date, p_browser uuid)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if p_day is distinct from (current_timestamp at time zone 'America/New_York')::date
    or p_browser is null
    or (nullif(current_setting('request.headers', true), '')::jsonb ->> 'origin')
      is distinct from 'https://moswald14.github.io'
  then
    return false;
  end if;
  insert into jazz_listening.starts (listener_day, browser_id)
  values (p_day, p_browser)
  on conflict do nothing;
  return true;
end;
$$;
revoke all on function public.record_jazz_listener(date, uuid) from public, anon, authenticated;
grant execute on function public.record_jazz_listener(date, uuid) to anon;

create view public.jazz_daily_listeners with (security_invoker = true) as
with bounds as (
  select started_on, (current_timestamp at time zone 'America/New_York')::date as today
  from jazz_listening.installation
)
select bounds.started_on + dates.offset_from_start as day,
       count(starts.browser_id) as unique_listeners
from bounds
cross join lateral generate_series(0, bounds.today - bounds.started_on) as dates(offset_from_start)
left join jazz_listening.starts as starts
  on starts.listener_day = bounds.started_on + dates.offset_from_start
group by day;
revoke all on public.jazz_daily_listeners from public, anon, authenticated;
