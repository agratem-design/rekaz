-- عمل فني مرتبط بكمية البند: عندما تكون كمية الفني هي كمية الزبون نفسها.
-- الكمية تؤخذ من البند (الكمية النهائية بعد التكعيب)، والحصر يُنسخ مع دمج معامل التكعيب ومعامل الوحدة في معامل كل سطر.
-- عند تغير كمية البند: يُلغى سجل الفني القديم بسبب مكتوب ويُنشأ سجل جديد بالكمية الجديدة (السجل المالي لا يُعدَّل).
-- تعديل العمل يدوياً (rework) يفك الربط.
begin;

alter table public.technician_work
  add column if not exists follows_item boolean not null default false;
alter table public.technician_work drop constraint if exists technician_work_follows_item_has_item;
alter table public.technician_work add constraint technician_work_follows_item_has_item
  check (not follows_item or project_item_id is not null);
create index if not exists technician_work_follow_idx on public.technician_work (project_item_id) where follows_item and status = 'posted';

-- حصر البند بصيغة حصر الفني: معامل السطر × معامل التكعيب × معامل الوحدة (فيطابق المجموع كمية البند)
create or replace function public.item_takeoff_for_work(p_item public.project_items)
returns jsonb language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(
    l || jsonb_build_object('factor', round(coalesce((l->>'factor')::numeric, 1) * p_item.cubic_factor *
      coalesce((select factor from public.measurement_units where id = p_item.unit_id), 1), 6))
    order by n), '[]'::jsonb)
  from jsonb_array_elements(p_item.takeoff) with ordinality as x(l, n)
$$;

drop function if exists public.record_technician_work(uuid, uuid, uuid, date, public.rate_unit, numeric, numeric, uuid, uuid, text, jsonb);
create function public.record_technician_work(
  p_key uuid,
  p_technician_id uuid,
  p_project_id uuid,
  p_date date,
  p_rate_unit public.rate_unit,
  p_quantity numeric,
  p_rate numeric,
  p_phase_id uuid default null,
  p_item_id uuid default null,
  p_description text default null,
  p_takeoff jsonb default '[]'::jsonb,
  p_follow_item boolean default false
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_quantity numeric := p_quantity;
  v_takeoff jsonb := coalesce(p_takeoff, '[]'::jsonb);
  v_item public.project_items;
begin
  if not public.has_any_role(array['admin', 'accountant', 'engineer', 'supervisor']::public.app_role[]) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;
  select id into v_id from public.technician_work where idempotency_key = p_key;
  if found then return v_id; end if;
  perform public.assert_project_refs(p_project_id, p_phase_id, p_item_id);
  if coalesce(p_follow_item, false) then
    if p_item_id is null then
      raise exception 'اختر البند لربط كمية الفني بكميته' using errcode = '23514';
    end if;
    select * into v_item from public.project_items where id = p_item_id;
    v_quantity := v_item.quantity;
    v_takeoff := public.item_takeoff_for_work(v_item);
  elsif jsonb_array_length(v_takeoff) > 0 then
    v_quantity := round(public.takeoff_total(v_takeoff), 3);
    if v_quantity <= 0 then
      raise exception 'مجموع حصر الفني بعد الخصومات يجب أن يكون موجباً' using errcode = '23514';
    end if;
  end if;
  insert into public.technician_work
    (technician_id, project_id, phase_id, project_item_id, work_date, description, rate_unit, quantity, rate, takeoff, follows_item, idempotency_key)
  values
    (p_technician_id, p_project_id, p_phase_id, p_item_id, p_date, p_description, p_rate_unit, v_quantity, p_rate, v_takeoff, coalesce(p_follow_item, false), p_key)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.record_technician_work(uuid, uuid, uuid, date, public.rate_unit, numeric, numeric, uuid, uuid, text, jsonb, boolean) from public, anon;
grant execute on function public.record_technician_work(uuid, uuid, uuid, date, public.rate_unit, numeric, numeric, uuid, uuid, text, jsonb, boolean) to authenticated, service_role;

-- تغير كمية البند ← تحديث أعمال الفنيين المرتبطة به (إلغاء + سجل جديد)
create or replace function public.sync_item_technician_work()
returns trigger language plpgsql security definer set search_path = '' as $$
declare w public.technician_work; v_takeoff jsonb;
begin
  if new.quantity = old.quantity and new.takeoff = old.takeoff and new.cubic_factor = old.cubic_factor then
    return null;
  end if;
  v_takeoff := public.item_takeoff_for_work(new);
  for w in select * from public.technician_work
    where project_item_id = new.id and follows_item and status = 'posted' for update
  loop
    if w.quantity = new.quantity and w.takeoff = v_takeoff then continue; end if;
    update public.technician_work
      set status = 'reversed', reversed_at = now(), reversed_by = auth.uid(),
          reversal_reason = format('تحديث تلقائي: تغيرت كمية البند «%s» من %s إلى %s', new.name, old.quantity, new.quantity)
      where id = w.id;
    insert into public.technician_work
      (technician_id, project_id, phase_id, project_item_id, work_date, description, rate_unit, quantity, rate, takeoff, follows_item, idempotency_key)
    values
      (w.technician_id, w.project_id, w.phase_id, w.project_item_id, w.work_date, w.description, w.rate_unit, new.quantity, w.rate, v_takeoff, true, gen_random_uuid());
  end loop;
  return null;
end $$;
revoke all on function public.sync_item_technician_work() from public, anon, authenticated;

drop trigger if exists project_items_sync_technician_work on public.project_items;
create trigger project_items_sync_technician_work
  after update of quantity, takeoff, cubic_factor on public.project_items
  for each row execute function public.sync_item_technician_work();

notify pgrst, 'reload schema';
commit;
