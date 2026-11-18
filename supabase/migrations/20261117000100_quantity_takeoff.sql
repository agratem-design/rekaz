-- حصر الكميات: أسطر قياس تفصيلية داخل البند الواحد (مثل قواعد F1 ×4 بأبعاد 2×2×0.5)
-- السطر: {label, count, length?, width?, height?, factor?, deduct?}
-- كمية السطر = العدد × حاصل ضرب الأبعاد الموجودة × معامل السطر (التكعيب: رقم يختصر معادلة العنصر)،
-- وسطر الخصم (فتحات مثلاً) يُطرح. معامل السطر يختلف من عنصر لآخر، وافتراضه 1.
-- مجموع الأسطر × معامل الوحدة = الكمية الأصلية، ثم × معامل التكعيب = الكمية النهائية.
begin;

create or replace function public.takeoff_total(p jsonb)
returns numeric language plpgsql immutable set search_path = '' as $$
declare l jsonb; total numeric := 0; v numeric; k text;
begin
  if p is null or jsonb_typeof(p) <> 'array' then
    raise exception 'الحصر يجب أن يكون قائمة أسطر' using errcode = '23514';
  end if;
  for l in select * from jsonb_array_elements(p) loop
    if jsonb_typeof(l) <> 'object' then
      raise exception 'سطر حصر غير صالح' using errcode = '23514';
    end if;
    if jsonb_typeof(l->'count') is distinct from 'number' or (l->>'count')::numeric <= 0 then
      raise exception 'عدد كل سطر حصر يجب أن يكون رقماً موجباً' using errcode = '23514';
    end if;
    v := (l->>'count')::numeric;
    foreach k in array array['length', 'width', 'height', 'factor'] loop
      if l ? k and jsonb_typeof(l->k) <> 'null' then
        if jsonb_typeof(l->k) <> 'number' or (l->>k)::numeric <= 0 then
          raise exception 'أبعاد ومعامل سطر الحصر يجب أن تكون أرقاماً موجبة' using errcode = '23514';
        end if;
        v := v * (l->>k)::numeric;
      end if;
    end loop;
    if coalesce((l->>'deduct')::boolean, false) then v := -v; end if;
    total := total + v;
  end loop;
  return total;
end $$;

-- ───────── بنود المشروع ─────────
alter table public.project_items
  add column if not exists takeoff jsonb not null default '[]'::jsonb;
alter table public.project_items drop constraint if exists project_item_takeoff_array;
alter table public.project_items add constraint project_item_takeoff_array check (jsonb_typeof(takeoff) = 'array');

create or replace function public.calculate_item_cubic_quantity()
returns trigger language plpgsql set search_path = public as $$
declare v_factor numeric;
begin
  if jsonb_array_length(new.takeoff) > 0 then
    select factor into v_factor from public.measurement_units where id = new.unit_id;
    new.base_quantity := round(public.takeoff_total(new.takeoff) * coalesce(v_factor, 1), 3);
    if new.base_quantity <= 0 then
      raise exception 'مجموع الحصر بعد الخصومات يجب أن يكون موجباً';
    end if;
  end if;
  if new.base_quantity is null and new.cubic_factor <> 1 then
    new.base_quantity := new.quantity;
  end if;
  if new.base_quantity is not null then
    new.quantity := round(new.base_quantity * new.cubic_factor, 3);
  end if;
  if new.quantity <= 0 or new.quantity::text in ('NaN','Infinity','-Infinity') then
    raise exception 'الكمية الناتجة من معامل التكعيب يجب أن تكون موجبة وصالحة';
  end if;
  return new;
end $$;

-- ───────── أعمال الفنيين ─────────
alter table public.technician_work
  add column if not exists takeoff jsonb not null default '[]'::jsonb;
alter table public.technician_work drop constraint if exists technician_work_takeoff_array;
alter table public.technician_work add constraint technician_work_takeoff_array check (jsonb_typeof(takeoff) = 'array');

drop function if exists public.record_technician_work(uuid, uuid, uuid, date, public.rate_unit, numeric, numeric, uuid, uuid, text);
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
  p_takeoff jsonb default '[]'::jsonb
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
begin
  if not public.has_any_role(array['admin', 'accountant', 'engineer', 'supervisor']::public.app_role[]) then
    raise exception 'غير مصرح' using errcode = '42501';
  end if;
  select id into v_id from public.technician_work where idempotency_key = p_key;
  if found then return v_id; end if;
  perform public.assert_project_refs(p_project_id, p_phase_id, p_item_id);
  -- عند وجود حصر تكون الكمية مجموعه دائماً (لا تُقبل كمية مخالفة)
  if jsonb_array_length(v_takeoff) > 0 then
    v_quantity := round(public.takeoff_total(v_takeoff), 3);
    if v_quantity <= 0 then
      raise exception 'مجموع حصر الفني بعد الخصومات يجب أن يكون موجباً' using errcode = '23514';
    end if;
  end if;
  insert into public.technician_work
    (technician_id, project_id, phase_id, project_item_id, work_date, description, rate_unit, quantity, rate, takeoff, idempotency_key)
  values
    (p_technician_id, p_project_id, p_phase_id, p_item_id, p_date, p_description, p_rate_unit, v_quantity, p_rate, v_takeoff, p_key)
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.record_technician_work(uuid, uuid, uuid, date, public.rate_unit, numeric, numeric, uuid, uuid, text, jsonb) from public, anon;
grant execute on function public.record_technician_work(uuid, uuid, uuid, date, public.rate_unit, numeric, numeric, uuid, uuid, text, jsonb) to authenticated, service_role;
grant execute on function public.takeoff_total(jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
