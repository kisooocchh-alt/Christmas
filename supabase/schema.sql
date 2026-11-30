-- =====================================================================
--  Christmas mailbox — database schema (safe to keep in the public repo)
--  Run this ONCE in Supabase: Dashboard → SQL Editor → New query → Run.
--  Then run the private seed.sql (letters + passwords) that is NOT in git.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

create table if not exists public.recipients (
  name        text primary key,
  pass_hash   text not null,
  tarot       text,
  letter      text,
  is_admin    boolean not null default false,
  sort_order  int
);

create table if not exists public.letter_views (
  id          bigserial primary key,
  name        text not null references public.recipients(name) on delete cascade,
  ip          text,
  user_agent  text,
  viewed_at   timestamptz not null default now()
);

create table if not exists public.confirmations (
  name          text primary key references public.recipients(name) on delete cascade,
  ip            text,
  confirmed_at  timestamptz not null default now()
);

create table if not exists public.login_failures (
  id    bigserial primary key,
  name  text,
  ip    text,
  at    timestamptz not null default now()
);

-- Lock every table: the website can only use the functions below.
alter table public.recipients     enable row level security;
alter table public.letter_views   enable row level security;
alter table public.confirmations  enable row level security;
alter table public.login_failures enable row level security;
revoke all on public.recipients, public.letter_views, public.confirmations, public.login_failures
  from anon, authenticated;

-- Visitor IP, read from the request headers Supabase receives.
create or replace function public._client_ip()
returns text language sql stable as $$
  select coalesce(
    nullif(current_setting('request.headers', true)::json->>'cf-connecting-ip', ''),
    nullif(trim(split_part(current_setting('request.headers', true)::json->>'x-forwarded-for', ',', 1)), ''),
    'unknown');
$$;

-- Checks a username + password. 10 wrong tries from one IP = 15 min lockout.
create or replace function public._auth(p_name text, p_pass text)
returns public.recipients
language plpgsql security definer set search_path = public, extensions as $$
declare
  r    public.recipients;
  v_ip text := public._client_ip();
begin
  if (select count(*) from login_failures
      where ip = v_ip and at > now() - interval '15 minutes') >= 10 then
    raise exception 'Too many wrong tries. Please wait 15 minutes and try again.';
  end if;
  select * into r from recipients where lower(name) = lower(trim(coalesce(p_name, '')));
  if r.name is null or r.pass_hash <> crypt(coalesce(p_pass, ''), r.pass_hash) then
    insert into login_failures(name, ip) values (left(trim(coalesce(p_name, '')), 60), v_ip);
    return null;
  end if;
  return r;
end $$;

-- Open a letter (records the view + IP). Admin gets {admin:true} instead.
create or replace function public.open_letter(p_name text, p_pass text)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare r public.recipients;
begin
  r := public._auth(p_name, p_pass);
  if r.name is null then return json_build_object('ok', false); end if;
  if r.is_admin then return json_build_object('ok', true, 'admin', true, 'name', r.name); end if;
  insert into letter_views(name, ip, user_agent)
  values (r.name, public._client_ip(),
          left(current_setting('request.headers', true)::json->>'user-agent', 300));
  return json_build_object(
    'ok', true, 'admin', false, 'name', r.name, 'tarot', r.tarot, 'letter', r.letter,
    'confirmed', exists(select 1 from confirmations c where c.name = r.name));
end $$;

-- "I've read it" → their snowman joins the scene for everyone.
create or replace function public.confirm_letter(p_name text, p_pass text)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare r public.recipients;
begin
  r := public._auth(p_name, p_pass);
  if r.name is null or r.is_admin then return json_build_object('ok', false); end if;
  insert into confirmations(name, ip) values (r.name, public._client_ip())
  on conflict (name) do nothing;
  return json_build_object('ok', true, 'tarot', r.tarot);
end $$;

-- Public: which snowmen are standing in the snow (tarot names only, no people).
create or replace function public.confirmed_snowmen()
returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(r.tarot order by c.confirmed_at), '[]'::json)
  from confirmations c join recipients r using (name);
$$;

-- Admin dashboard data (Kinson only).
create or replace function public.admin_report(p_name text, p_pass text)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare r public.recipients;
begin
  r := public._auth(p_name, p_pass);
  if r.name is null or not r.is_admin then return json_build_object('ok', false); end if;
  return json_build_object(
    'ok', true,
    'people', (
      select coalesce(json_agg(x order by x.sort_order), '[]'::json) from (
        select p.name, p.tarot, p.sort_order,
               count(v.id)                                   as views,
               min(v.viewed_at)                              as first_viewed,
               max(v.viewed_at)                              as last_viewed,
               (select v2.ip from letter_views v2 where v2.name = p.name
                 order by v2.viewed_at desc limit 1)         as last_ip,
               coalesce(array_agg(distinct v.ip) filter (where v.ip is not null), '{}') as ips,
               c.confirmed_at
        from recipients p
        left join letter_views v  on v.name = p.name
        left join confirmations c on c.name = p.name
        where not p.is_admin
        group by p.name, p.tarot, p.sort_order, c.confirmed_at
      ) x),
    'log', (
      select coalesce(json_agg(l), '[]'::json) from (
        select name, ip, user_agent, viewed_at from letter_views
        order by viewed_at desc limit 300
      ) l),
    'failed_logins_7d', (select count(*) from login_failures where at > now() - interval '7 days')
  );
end $$;

-- Permissions: only the four public functions are callable from the website.
revoke all on function public._client_ip()        from public, anon, authenticated;
revoke all on function public._auth(text, text)   from public, anon, authenticated;
grant execute on function public.open_letter(text, text)    to anon, authenticated;
grant execute on function public.confirm_letter(text, text) to anon, authenticated;
grant execute on function public.confirmed_snowmen()        to anon, authenticated;
grant execute on function public.admin_report(text, text)   to anon, authenticated;
