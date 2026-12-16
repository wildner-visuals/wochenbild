-- 17.12.2026: Eigene Aufgaben vorschlagen und abstimmen. Nachtrag für die bestehende Datenbank, einmal im SQL-Editor ausführen.
-- Regel: Zu Wochenbeginn gewinnt der Vorschlag mit den meisten Stimmen (mindestens 2), bei Gleichstand der ältere.
-- Gibt es keinen, kommt die normale Aufgabe aus challenges.js. Einmal festgelegt, ändert sich eine Woche nie mehr.
begin;

create table if not exists wb.ideas (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references wb.members(id) on delete cascade,
  title text not null check (char_length(title) between 3 and 40),
  hint text not null default '' check (char_length(hint) <= 100),
  created_at timestamptz not null default now()
);
create table if not exists wb.idea_votes (
  idea_id uuid not null references wb.ideas(id) on delete cascade,
  member_id uuid not null references wb.members(id) on delete cascade,
  primary key (idea_id, member_id)
);
-- title = null: In dieser Woche gilt die normale Aufgabe.
create table if not exists wb.picks (
  week int primary key,
  title text,
  hint text,
  name text
);
alter table wb.ideas enable row level security;
alter table wb.idea_votes enable row level security;
alter table wb.picks enable row level security;

-- Alle Wochen bis heute bleiben, wie sie sind.
insert into wb.picks (week) select generate_series(0, wb.current_week()) on conflict do nothing;

create or replace function wb.pick_week(p_week int) returns void
language plpgsql set search_path = '' as $$
declare best record;
begin
  insert into wb.picks (week) values (p_week) on conflict do nothing;
  if not found then return; end if;   -- schon festgelegt
  select i.id, i.title, i.hint, m.name into best
    from wb.ideas i join wb.members m on m.id = i.member_id
   where (select count(*) from wb.idea_votes v where v.idea_id = i.id) >= 2
   order by (select count(*) from wb.idea_votes v where v.idea_id = i.id) desc, i.created_at, i.id
   limit 1;
  if not found then return; end if;
  update wb.picks set title = best.title, hint = best.hint, name = best.name where week = p_week;
  delete from wb.ideas where id = best.id;
end $$;

create or replace function public.wb_ideas(p_token text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token);
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  perform wb.pick_week(wb.current_week());
  return jsonb_build_object(
    'ideas', (select coalesce(jsonb_agg(jsonb_build_object(
                'id', i.id, 'member', i.member_id, 'title', i.title, 'hint', i.hint,
                'votes', (select count(*) from wb.idea_votes v where v.idea_id = i.id),
                'voted', exists (select 1 from wb.idea_votes v where v.idea_id = i.id and v.member_id = me)
              ) order by (select count(*) from wb.idea_votes v where v.idea_id = i.id) desc, i.created_at, i.id), '[]'::jsonb)
              from wb.ideas i),
    'picks', (select coalesce(jsonb_object_agg(week::text, jsonb_build_object('title', title, 'hint', hint, 'name', name)), '{}'::jsonb)
                from wb.picks where title is not null));
end $$;

create or replace function public.wb_idea_add(p_token text, p_title text, p_hint text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token); new_id uuid;
  t text := btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'));
  s text := left(btrim(regexp_replace(coalesce(p_hint, ''), '\s+', ' ', 'g')), 100);
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  if char_length(t) < 3 or char_length(t) > 40 then return jsonb_build_object('error', 'idea_title'); end if;
  if (select count(*) from wb.ideas where member_id = me) >= 3 then return jsonb_build_object('error', 'idea_limit'); end if;
  insert into wb.ideas (member_id, title, hint) values (me, t, s) returning id into new_id;
  insert into wb.idea_votes (idea_id, member_id) values (new_id, me);
  return jsonb_build_object('id', new_id);
end $$;

create or replace function public.wb_idea_vote(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token);
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  delete from wb.idea_votes where idea_id = p_id and member_id = me;
  if not found then
    insert into wb.idea_votes (idea_id, member_id) select id, me from wb.ideas where id = p_id;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.wb_idea_delete(p_token text, p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare me uuid := wb.member_of(p_token);
begin
  if me is null then return jsonb_build_object('error', 'session'); end if;
  delete from wb.ideas where id = p_id and member_id = me;
  if not found then return jsonb_build_object('error', 'not_yours'); end if;
  return jsonb_build_object('ok', true);
end $$;

revoke execute on function wb.pick_week(int) from public, anon, authenticated;
revoke execute on function public.wb_ideas(text), public.wb_idea_add(text, text, text),
  public.wb_idea_vote(text, uuid), public.wb_idea_delete(text, uuid) from public;
grant execute on function public.wb_ideas(text), public.wb_idea_add(text, text, text),
  public.wb_idea_vote(text, uuid), public.wb_idea_delete(text, uuid) to anon;

commit;
