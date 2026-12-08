-- Wochenbild: komplette Datenbank. Einmal im SQL-Editor eines EIGENEN Supabase-Projekts ausführen.
-- Danach den Gruppencode setzen (nicht ins Repo schreiben):
--   select wb.set_group_code('euer-code-hier');
--
-- Sicherheitsmodell: Alle Tabellen liegen im Schema "wb", das die API nicht ausliefert.
-- Zugriff nur über die Funktionen public.wb_*, die Gruppencode bzw. Sitzungs-Token prüfen.
-- Fehler werden als {"error": "..."} zurückgegeben, damit Fehlversuch-Zähler nicht zurückgerollt werden.

create extension if not exists pgcrypto with schema extensions;

create schema if not exists wb;
revoke all on schema wb from public, anon, authenticated;

create table wb.config (
  id int primary key default 1 check (id = 1),
  code_hash text,
  first_week date not null default date '2026-11-23',
  fail_count int not null default 0,
  fail_since timestamptz not null default now()
);
insert into wb.config (id) values (1) on conflict do nothing;

create table wb.members (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pin_hash text not null,
  fail_count int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);
create unique index members_name_key on wb.members (lower(name));

create table wb.sessions (
  token_hash text primary key,
  member_id uuid not null references wb.members(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table wb.photos (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references wb.members(id) on delete cascade,
  week int not null,
  caption text not null default '',
  image text not null,
  thumb text not null,
  small boolean not null default false,
  created_at timestamptz not null default now(),
  unique (member_id, week)
);

create table wb.hearts (
  photo_id uuid not null references wb.photos(id) on delete cascade,
  member_id uuid not null references wb.members(id) on delete cascade,
  primary key (photo_id, member_id)
);

alter table wb.config enable row level security;
alter table wb.members enable row level security;
alter table wb.sessions enable row level security;
alter table wb.photos enable row level security;
alter table wb.hearts enable row level security;

create function wb.set_group_code(p_code text) returns void
language sql set search_path = '' as $$
  update wb.config
     set code_hash = extensions.crypt(lower(btrim(p_code)), extensions.gen_salt('bf')), fail_count = 0
   where id = 1;
$$;

-- Woche 0 beginnt am ersten Montag; neue Woche Montag 00:00 deutscher Zeit.
create function wb.current_week() returns int
language sql stable set search_path = '' as $$
  select greatest(0, floor(((now() at time zone 'Europe/Berlin')::date - first_week) / 7.0)::int)
    from wb.config where id = 1;
$$;

-- null = Code richtig, sonst Fehlerschlüssel. Höchstens 30 Fehlversuche je 15 Minuten.
create function wb.check_code(p_code text) returns text
language plpgsql set search_path = '' as $$
declare c wb.config;
begin
  select * into c from wb.config where id = 1 for update;
  if c.fail_since < now() - interval '15 minutes' then
    update wb.config set fail_count = 0, fail_since = now() where id = 1;
    c.fail_count := 0;
  end if;
  if c.fail_count >= 30 then return 'locked'; end if;
  if c.code_hash is null
     or extensions.crypt(lower(btrim(coalesce(p_code, ''))), c.code_hash) <> c.code_hash then
    update wb.config set fail_count = fail_count + 1 where id = 1;
    return 'code';
  end if;
  return null;
end $$;

create function wb.new_session(p_member uuid) returns jsonb
language plpgsql set search_path = '' as $$
declare t text := encode(extensions.gen_random_bytes(32), 'hex'); n text;
begin
  insert into wb.sessions (token_hash, member_id)
  values (encode(extensions.digest(t, 'sha256'), 'hex'), p_member);
  select name into n from wb.members where id = p_member;
  return jsonb_build_object('token', t, 'id', p_member, 'name', n);
end $$;

create function wb.member_of(p_token text) returns uuid
language sql stable set search_path = '' as $$
  select member_id from wb.sessions
   where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
$$;

-- Platz sparen: Die neuesten 300 Fotos bleiben in voller Qualität, ältere dürfen verkleinert werden
-- (älteste zuerst). Das Verkleinern selbst macht die App, weil die Datenbank keine Bilder umrechnen kann.
create function wb.shrinkable() returns setof uuid
language sql stable set search_path = '' as $$
  select id from (
    select id, small, week, created_at, row_number() over (order by week desc, created_at desc, id) as rn
      from wb.photos) p
   where rn > 300 and not small
   order by week, created_at;
$$;

create function public.wb_join(p_code text, p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e text; n text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g')); m uuid;
begin
  e := wb.check_code(p_code);
  if e is not null then return jsonb_build_object('error', e); end if;
  if char_length(n) < 2 or char_length(n) > 20 then return jsonb_build_object('error', 'name'); end if;
  if coalesce(p_pin, '') !~ '^[0-9]{4}$' then return jsonb_build_object('error', 'pin_format'); end if;
  if (select count(*) from wb.members) >= 50 then return jsonb_build_object('error', 'full'); end if;
  begin
    insert into wb.members (name, pin_hash)
    values (n, extensions.crypt(p_pin, extensions.gen_salt('bf'))) returning id into m;
  exception when unique_violation then
    return jsonb_build_object('error', 'name_taken');
  end;
  return wb.new_session(m);
end $$;

create function public.wb_login(p_code text, p_name text, p_pin text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e text; m wb.members;
begin
  e := wb.check_code(p_code);
  if e is not null then return jsonb_build_object('error', e); end if;
  select * into m from wb.members where lower(name) = lower(btrim(coalesce(p_name, ''))) for update;
  if not found then return jsonb_build_object('error', 'login'); end if;
  if m.locked_until > now() then return jsonb_build_object('error', 'locked'); end if;
  if extensions.crypt(coalesce(p_pin, ''), m.pin_hash) <> m.pin_hash then
    update wb.members
       set fail_count = case when fail_count >= 4 then 0 else fail_count + 1 end,
           locked_until = case when fail_count >= 4 then now() + interval '15 minutes' else null end
     where id = m.id;
    return jsonb_build_object('error', 'login');
  end if;
  update wb.members set fail_count = 0, locked_until = null where id = m.id;
  return wb.new_session(m.id);
end $$;

create function public.wb_logout(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  delete from wb.sessions where token_hash = encode(extensions.digest(coalesce(p_token, ''), 'sha256'), 'hex');
  return jsonb_build_object('ok', true);
end $$;

create function public.wb_state(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token); w int := wb.current_week(); f date;
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  select first_week into f from wb.config where id = 1;
  return jsonb_build_object(
    'me', me,
    'week', w,
    'first_week', f,
    'now', now(),
    'shrink', (select coalesce(jsonb_agg(s.id), '[]'::jsonb) from (select wb.shrinkable() as id limit 2) s),
    'full', (select coalesce(sum(octet_length(image) + octet_length(thumb)), 0) > 380 * 1024 * 1024 from wb.photos),
    'deadline', ((f + (w + 1) * 7)::timestamp at time zone 'Europe/Berlin'),
    'members', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name) order by created_at), '[]'::jsonb)
                  from wb.members),
    'photos', (select coalesce(jsonb_agg(jsonb_build_object(
                  'id', p.id, 'member', p.member_id, 'week', p.week, 'caption', p.caption, 'at', p.created_at,
                  'hearts', (select count(*) from wb.hearts h where h.photo_id = p.id),
                  'hearted', exists (select 1 from wb.hearts h where h.photo_id = p.id and h.member_id = me)
                ) order by p.week desc, p.created_at desc), '[]'::jsonb) from wb.photos p)
  );
end $$;

create function public.wb_images(p_token text, p_ids uuid[], p_full boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if wb.member_of(p_token) is null then return jsonb_build_object('error', 'session'); end if;
  if coalesce(array_length(p_ids, 1), 0) > (case when p_full then 1 else 40 end) then
    return jsonb_build_object('error', 'too_many');
  end if;
  return jsonb_build_object('images', (
    select coalesce(jsonb_object_agg(id, case when p_full then image else thumb end), '{}'::jsonb)
      from wb.photos where id = any (p_ids)));
end $$;

-- Ein Foto je Person und Woche; erneutes Hochladen ersetzt es. Die Woche bestimmt der Server.
create function public.wb_upload(p_token text, p_week int, p_image text, p_thumb text, p_caption text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token); w int := wb.current_week(); new_id uuid;
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  if p_week is distinct from w then return jsonb_build_object('error', 'week_over'); end if;
  if p_image is null or p_thumb is null
     or length(p_image) > 1500000 or length(p_thumb) > 200000
     or p_image !~ '^/9j/[A-Za-z0-9+/]+={0,2}$' or p_thumb !~ '^/9j/[A-Za-z0-9+/]+={0,2}$' then
    return jsonb_build_object('error', 'image');
  end if;
  delete from wb.photos where member_id = me and week = w;
  insert into wb.photos (member_id, week, caption, image, thumb)
  values (me, w, left(btrim(coalesce(p_caption, '')), 140), p_image, p_thumb)
  returning id into new_id;
  return jsonb_build_object('id', new_id);
end $$;

create function public.wb_delete(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token);
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  delete from wb.photos where id = p_id and member_id = me;
  if not found then return jsonb_build_object('error', 'not_yours'); end if;
  return jsonb_build_object('ok', true);
end $$;

create function public.wb_heart(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token);
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  delete from wb.hearts where photo_id = p_id and member_id = me;
  if not found then
    insert into wb.hearts (photo_id, member_id)
    select id, me from wb.photos where id = p_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Ersetzt ein altes Foto durch eine kleinere Fassung. Nur für freigegebene Fotos, nur kleiner, nur einmal.
-- p_image = null: lohnt sich nicht, nur als erledigt markieren.
create function public.wb_shrink(p_token text, p_id uuid, p_image text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if wb.member_of(p_token) is null then return jsonb_build_object('error', 'session'); end if;
  if not exists (select 1 from wb.shrinkable() s where s = p_id) then return jsonb_build_object('error', 'image'); end if;
  if p_image is null then
    update wb.photos set small = true where id = p_id;
  elsif length(p_image) between 3000 and 400000 and p_image ~ '^/9j/[A-Za-z0-9+/]+={0,2}$' then
    update wb.photos set image = p_image, small = true where id = p_id and length(p_image) < length(image);
  else
    return jsonb_build_object('error', 'image');
  end if;
  return jsonb_build_object('ok', true);
end $$;

-- Kommentare zu Fotos (Nachtrag 08.12.2026, siehe supabase/2026-12-08-kommentare.sql)
create table if not exists wb.comments (
  id uuid primary key default gen_random_uuid(),
  photo_id uuid not null references wb.photos(id) on delete cascade,
  member_id uuid not null references wb.members(id) on delete cascade,
  body text not null check (length(body) between 1 and 140),
  created_at timestamptz not null default now()
);
create index if not exists comments_photo_idx on wb.comments (photo_id, created_at);
alter table wb.comments enable row level security;

create or replace function public.wb_comments(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if wb.member_of(p_token) is null then return jsonb_build_object('error', 'session'); end if;
  return jsonb_build_object('comments', (
    select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'member', c.member_id, 'body', c.body, 'at', c.created_at)
                              order by c.created_at, c.id), '[]'::jsonb)
      from wb.comments c where c.photo_id = p_id));
end $$;

create or replace function public.wb_comment(p_token text, p_id uuid, p_text text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token); body text := left(btrim(coalesce(p_text, '')), 140); new_id uuid;
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  if body = '' then return jsonb_build_object('error', 'empty'); end if;
  if not exists (select 1 from wb.photos where id = p_id) then return jsonb_build_object('error', 'image'); end if;
  insert into wb.comments (photo_id, member_id, body) values (p_id, me, body) returning id into new_id;
  return jsonb_build_object('id', new_id);
end $$;

-- Nur eigene Kommentare löschen.
create or replace function public.wb_comment_delete(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token);
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  delete from wb.comments where id = p_id and member_id = me;
  if not found then return jsonb_build_object('error', 'not_yours'); end if;
  return jsonb_build_object('ok', true);
end $$;

revoke execute on all functions in schema wb from public, anon, authenticated;
revoke execute on function
  public.wb_join(text, text, text), public.wb_login(text, text, text), public.wb_logout(text),
  public.wb_state(text), public.wb_images(text, uuid[], boolean),
  public.wb_upload(text, int, text, text, text), public.wb_delete(text, uuid), public.wb_heart(text, uuid), public.wb_shrink(text, uuid, text),
  public.wb_comments(text, uuid), public.wb_comment(text, uuid, text), public.wb_comment_delete(text, uuid)
  from public;
grant execute on function
  public.wb_join(text, text, text), public.wb_login(text, text, text), public.wb_logout(text),
  public.wb_state(text), public.wb_images(text, uuid[], boolean),
  public.wb_upload(text, int, text, text, text), public.wb_delete(text, uuid), public.wb_heart(text, uuid), public.wb_shrink(text, uuid, text),
  public.wb_comments(text, uuid), public.wb_comment(text, uuid, text), public.wb_comment_delete(text, uuid)
  to anon;
