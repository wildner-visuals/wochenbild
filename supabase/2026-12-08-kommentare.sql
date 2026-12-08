-- 08.12.2026: Kommentare zu Fotos. Nachtrag für eine bestehende Datenbank (neu aufgesetzte enthalten das schon aus setup.sql).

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

revoke execute on function
  public.wb_comments(text, uuid), public.wb_comment(text, uuid, text), public.wb_comment_delete(text, uuid)
  from public;
grant execute on function
  public.wb_comments(text, uuid), public.wb_comment(text, uuid, text), public.wb_comment_delete(text, uuid)
  to anon;
