-- 27.11.2026: Nachtrag für eine bestehende Datenbank (neu aufgesetzte enthalten das schon aus setup.sql).
alter table wb.photos add column if not exists small boolean not null default false;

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

create or replace function public.wb_state(p_token text) returns jsonb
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

revoke execute on function wb.shrinkable() from public, anon, authenticated;
revoke execute on function public.wb_shrink(text, uuid, text) from public;
grant execute on function public.wb_shrink(text, uuid, text) to anon;
