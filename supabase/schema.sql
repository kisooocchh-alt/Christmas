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
  name        text not null references public.recipients(name) on delete cascade on update cascade,
  ip          text,
  user_agent  text,
  viewed_at   timestamptz not null default now()
);

create table if not exists public.confirmations (
  name          text primary key references public.recipients(name) on delete cascade on update cascade,
  ip            text,
  confirmed_at  timestamptz not null default now()
);

create table if not exists public.login_failures (
  id    bigserial primary key,
  name  text,
  ip    text,
  at    timestamptz not null default now()
);

create table if not exists public.invitation_settings (
  id              int primary key default 1 check (id = 1),
  enabled         boolean not null default true,
  title           text not null default 'You''re Invited! 🎄',
  body            text not null default 'Hope you can join us to celebrate Christmas together!',
  event_date      text not null default '',
  event_location  text not null default '',
  accept_label    text not null default 'I''ll be there! 🎄',
  decline_label   text not null default 'Sorry, can''t make it',
  updated_at      timestamptz not null default now()
);

insert into public.invitation_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.invitation_rsvps (
  name          text primary key references public.recipients(name) on delete cascade on update cascade,
  status        text not null check (status in ('accepted', 'declined')),
  note          text,
  ip            text,
  responded_at  timestamptz not null default now()
);

-- Lock every table: the website can only use the functions below.
alter table public.recipients          enable row level security;
alter table public.letter_views        enable row level security;
alter table public.confirmations       enable row level security;
alter table public.login_failures      enable row level security;
alter table public.invitation_settings enable row level security;
alter table public.invitation_rsvps    enable row level security;
revoke all on public.recipients, public.letter_views, public.confirmations,
              public.login_failures, public.invitation_settings, public.invitation_rsvps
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
declare
  r    public.recipients;
  inv  public.invitation_settings;
  rsvp public.invitation_rsvps;
begin
  r := public._auth(p_name, p_pass);
  if r.name is null then return json_build_object('ok', false); end if;
  if r.is_admin then return json_build_object('ok', true, 'admin', true, 'name', r.name); end if;
  insert into letter_views(name, ip, user_agent)
  values (r.name, public._client_ip(),
          left(current_setting('request.headers', true)::json->>'user-agent', 300));
  select * into inv from invitation_settings where id = 1;
  select * into rsvp from invitation_rsvps where name = r.name;
  return json_build_object(
    'ok', true, 'admin', false, 'name', r.name, 'tarot', r.tarot, 'letter', r.letter,
    'confirmed', exists(select 1 from confirmations c where c.name = r.name),
    'invitation', case when inv.id is not null then json_build_object(
      'enabled', inv.enabled,
      'title', inv.title,
      'body', inv.body,
      'event_date', inv.event_date,
      'event_location', inv.event_location,
      'accept_label', inv.accept_label,
      'decline_label', inv.decline_label
    ) else null end,
    'rsvp', case when rsvp.name is not null then json_build_object(
      'status', rsvp.status,
      'note', rsvp.note,
      'responded_at', rsvp.responded_at
    ) else null end
  );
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

-- RSVP to the invitation popup (accepted / declined + optional note).
create or replace function public.respond_invitation(
  p_name   text,
  p_pass   text,
  p_status text,
  p_note   text default null
)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  r      public.recipients;
  v_note text := nullif(left(trim(coalesce(p_note, '')), 300), '');
  v_ts   timestamptz;
begin
  r := public._auth(p_name, p_pass);
  if r.name is null or r.is_admin then return json_build_object('ok', false); end if;
  if p_status not in ('accepted', 'declined') then
    raise exception 'Invalid RSVP status';
  end if;
  insert into invitation_rsvps(name, status, note, ip, responded_at)
  values (r.name, p_status, v_note, public._client_ip(), now())
  on conflict (name) do update
    set status = excluded.status,
        note = excluded.note,
        ip = excluded.ip,
        responded_at = now()
  returning responded_at into v_ts;
  return json_build_object('ok', true, 'status', p_status, 'note', v_note, 'responded_at', v_ts);
end $$;

-- Public: which snowmen are standing in the snow (tarot names only, no people).
create or replace function public.confirmed_snowmen()
returns json
language sql stable security definer set search_path = public as $$
  select coalesce(json_agg(r.tarot order by c.confirmed_at), '[]'::json)
  from confirmations c join recipients r using (name);
$$;

-- Public: confirmed snowmen + total non-admin recipient count.
create or replace function public.scene_snowmen()
returns json
language sql stable security definer set search_path = public as $$
  select json_build_object(
    'confirmed', coalesce((
      select json_agg(r.tarot order by c.confirmed_at)
      from confirmations c join recipients r using (name)
    ), '[]'::json),
    'total', (select count(*) from recipients where not is_admin)
  );
$$;

-- Admin dashboard data (Kinson only).
create or replace function public.admin_report(p_name text, p_pass text)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  r   public.recipients;
  inv public.invitation_settings;
begin
  r := public._auth(p_name, p_pass);
  if r.name is null or not r.is_admin then return json_build_object('ok', false); end if;
  select * into inv from invitation_settings where id = 1;
  return json_build_object(
    'ok', true,
    'people', (
      select coalesce(json_agg(x order by x.sort_order nulls last, x.name), '[]'::json) from (
        select p.name, p.tarot, p.letter, p.sort_order,
               count(v.id)                                   as views,
               min(v.viewed_at)                              as first_viewed,
               max(v.viewed_at)                              as last_viewed,
               (select v2.ip from letter_views v2 where v2.name = p.name
                 order by v2.viewed_at desc limit 1)         as last_ip,
               coalesce(array_agg(distinct v.ip) filter (where v.ip is not null), '{}') as ips,
               c.confirmed_at,
               iv.status                                     as rsvp_status,
               iv.note                                       as rsvp_note,
               iv.responded_at                               as rsvp_at
        from recipients p
        left join letter_views v     on v.name = p.name
        left join confirmations c    on c.name = p.name
        left join invitation_rsvps iv on iv.name = p.name
        where not p.is_admin
        group by p.name, p.tarot, p.letter, p.sort_order, c.confirmed_at, iv.status, iv.note, iv.responded_at
      ) x),
    'log', (
      select coalesce(json_agg(l), '[]'::json) from (
        select name, ip, user_agent, viewed_at from letter_views
        order by viewed_at desc limit 300
      ) l),
    'invitation', case when inv.id is not null then json_build_object(
      'enabled', inv.enabled,
      'title', inv.title,
      'body', inv.body,
      'event_date', inv.event_date,
      'event_location', inv.event_location,
      'accept_label', inv.accept_label,
      'decline_label', inv.decline_label,
      'updated_at', inv.updated_at
    ) else null end,
    'failed_logins_7d', (select count(*) from login_failures where at > now() - interval '7 days')
  );
end $$;

-- Admin: update shared invitation popup settings.
create or replace function public.admin_save_invitation(
  p_name           text,
  p_pass           text,
  p_enabled        boolean,
  p_title          text,
  p_body           text,
  p_event_date     text default '',
  p_event_location text default '',
  p_accept_label   text default 'I''ll be there! 🎄',
  p_decline_label  text default 'Sorry, can''t make it'
)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  r   public.recipients;
  inv public.invitation_settings;
begin
  r := public._auth(p_name, p_pass);
  if r.name is null or not r.is_admin then return json_build_object('ok', false); end if;
  insert into invitation_settings (id, enabled, title, body, event_date, event_location, accept_label, decline_label, updated_at)
  values (
    1,
    coalesce(p_enabled, true),
    coalesce(nullif(trim(p_title), ''), 'You''re Invited! 🎄'),
    coalesce(p_body, ''),
    coalesce(trim(p_event_date), ''),
    coalesce(trim(p_event_location), ''),
    coalesce(nullif(trim(p_accept_label), ''), 'I''ll be there! 🎄'),
    coalesce(nullif(trim(p_decline_label), ''), 'Sorry, can''t make it'),
    now()
  )
  on conflict (id) do update
    set enabled        = excluded.enabled,
        title          = excluded.title,
        body           = excluded.body,
        event_date     = excluded.event_date,
        event_location = excluded.event_location,
        accept_label   = excluded.accept_label,
        decline_label  = excluded.decline_label,
        updated_at     = now()
  returning * into inv;
  return json_build_object('ok', true, 'invitation', json_build_object(
    'enabled', inv.enabled,
    'title', inv.title,
    'body', inv.body,
    'event_date', inv.event_date,
    'event_location', inv.event_location,
    'accept_label', inv.accept_label,
    'decline_label', inv.decline_label,
    'updated_at', inv.updated_at
  ));
end $$;

-- Admin: add a new recipient or update an existing recipient (name, password, tarot, letter).
create or replace function public.admin_upsert_recipient(
  p_name           text,
  p_pass           text,
  p_original_name  text,
  p_recipient_name text,
  p_recipient_pass text,
  p_tarot          text,
  p_letter         text
)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  r       public.recipients;
  v_orig  text := nullif(trim(coalesce(p_original_name, '')), '');
  v_name  text := trim(coalesce(p_recipient_name, ''));
  v_pass  text := coalesce(p_recipient_pass, '');
  v_tarot text := trim(coalesce(p_tarot, ''));
  v_next  int;
begin
  r := public._auth(p_name, p_pass);
  if r.name is null or not r.is_admin then return json_build_object('ok', false); end if;
  if v_name = '' then raise exception 'Recipient name is required.'; end if;
  if v_tarot = '' then raise exception 'Snowman / Tarot name is required.'; end if;

  if v_orig is null then
    if v_pass = '' then raise exception 'Password is required for a new recipient.'; end if;
    if exists (select 1 from recipients where lower(name) = lower(v_name)) then
      raise exception 'A recipient named "%" already exists.', v_name;
    end if;
    select coalesce(max(sort_order), 0) + 1 into v_next from recipients where not is_admin;
    insert into recipients (name, pass_hash, tarot, letter, is_admin, sort_order)
    values (v_name, crypt(v_pass, gen_salt('bf', 10)), v_tarot, coalesce(p_letter, ''), false, v_next);
  else
    if not exists (select 1 from recipients where name = v_orig and not is_admin) then
      raise exception 'Recipient "%" not found.', v_orig;
    end if;
    if lower(v_orig) <> lower(v_name) and exists (select 1 from recipients where lower(name) = lower(v_name)) then
      raise exception 'A recipient named "%" already exists.', v_name;
    end if;
    update recipients
       set name      = v_name,
           tarot     = v_tarot,
           letter    = coalesce(p_letter, ''),
           pass_hash = case when v_pass <> '' then crypt(v_pass, gen_salt('bf', 10)) else pass_hash end
     where name = v_orig and not is_admin;
  end if;

  return json_build_object('ok', true, 'name', v_name);
end $$;

-- Admin: delete a non-admin recipient.
create or replace function public.admin_delete_recipient(
  p_name           text,
  p_pass           text,
  p_recipient_name text
)
returns json
language plpgsql security definer set search_path = public, extensions as $$
declare
  r public.recipients;
begin
  r := public._auth(p_name, p_pass);
  if r.name is null or not r.is_admin then return json_build_object('ok', false); end if;
  delete from recipients where name = p_recipient_name and not is_admin;
  return json_build_object('ok', true);
end $$;

-- Permissions: only the public functions are callable from the website.
revoke all on function public._client_ip()        from public, anon, authenticated;
revoke all on function public._auth(text, text)   from public, anon, authenticated;
grant execute on function public.open_letter(text, text)    to anon, authenticated;
grant execute on function public.confirm_letter(text, text) to anon, authenticated;
grant execute on function public.respond_invitation(text, text, text, text) to anon, authenticated;
grant execute on function public.confirmed_snowmen()        to anon, authenticated;
grant execute on function public.scene_snowmen()            to anon, authenticated;
grant execute on function public.admin_report(text, text)   to anon, authenticated;
grant execute on function public.admin_save_invitation(text, text, boolean, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.admin_upsert_recipient(text, text, text, text, text, text, text) to anon, authenticated;
grant execute on function public.admin_delete_recipient(text, text, text) to anon, authenticated;
