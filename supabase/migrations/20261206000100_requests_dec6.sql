-- ركاز v2 — طلبات 6 ديسمبر 2026
-- 1) المشروع: نسبة توفير المواد (تشطيبات) وخيار الإشراف على الأعمال الخرسانية (مقاولات)
-- 4) ترحيل مقدم المورد أو الفني من مشروع إلى مشروع آخر (ولو لزبون آخر) دون حركة خزينة
-- 7) التحويل بين خزينتي قطاعين مختلفين (مقاولات/تشطيبات) يُسجل سلفة دائماً
begin;

-- ---------------------------------------------------------------------------
-- 1) حقول المشروع
-- ---------------------------------------------------------------------------
alter table public.projects
  add column materials_percentage numeric(5, 2) check (materials_percentage between 0 and 100),
  add column concrete_supervision boolean not null default false,
  add constraint project_materials_pct check (project_type = 'finishing' or materials_percentage is null);

comment on column public.projects.materials_percentage is 'تشطيبات: نسبة إضافية على المواد عندما توفرها الشركة. تُضاف إلى التزام الزبون وأتعاب الشركة.';
comment on column public.projects.concrete_supervision is 'مقاولات: الشركة تشرف على الأعمال الخرسانية (أتعابها في supervision_mode/supervision_value).';

-- التزام الزبون في التشطيبات = التكلفة المباشرة × (1 + نسبة الإشراف) + المواد × نسبة توفير المواد
create or replace view public.project_financials
with (security_invoker = true)
as
with contract_totals as (
  select project_id, sum(amount) as contracts_total
  from public.contracts
  where status in ('active', 'completed') and project_id is not null
  group by project_id
),
invoice_totals as (
  select project_id, sum(amount) as invoiced, sum(fee_amount) as fee
  from public.customer_invoices
  where status = 'posted' and document_type not in ('summary', 'company_expense')
  group by project_id
),
item_totals as (
  select project_id,
    sum(total_price) as items_total,
    sum(total_price * progress / 100) as earned_value
  from public.project_items
  group by project_id
),
finishing_fee as (
  select p.id as project_id,
    round(pc.direct_cost * coalesce(p.finishing_percentage, 0) / 100
      + pc.materials * coalesce(p.materials_percentage, 0) / 100, 3) as fee
  from public.projects p
  join public.project_costs pc on pc.project_id = p.id
  where p.project_type = 'finishing'
)
select
  p.id as project_id,
  p.name,
  p.project_type,
  p.client_id,
  p.status,
  pc.direct_cost,
  pc.materials, pc.services, pc.returns, pc.labor, pc.expenses,
  coalesce(ct.contracts_total, 0)::numeric(16, 3) as contracts_total,
  coalesce(it.items_total, 0)::numeric(16, 3) as items_total,
  coalesce(it.earned_value, 0)::numeric(16, 3) as earned_value,
  case
    when inv.project_id is not null then inv.fee
    when p.project_type = 'finishing' then ff.fee
  end::numeric(16, 3) as company_fee,
  case
    when inv.project_id is not null then inv.invoiced
    when p.project_type = 'finishing' then pc.direct_cost + ff.fee
    else coalesce(ct.contracts_total, it.items_total, 0)
  end::numeric(16, 3) as client_obligation,
  col.collected,
  (case
    when inv.project_id is not null then inv.invoiced
    when p.project_type = 'finishing' then pc.direct_cost + ff.fee
    else coalesce(ct.contracts_total, it.items_total, 0)
  end - col.collected)::numeric(16, 3) as client_remaining,
  (case
    when inv.project_id is not null then inv.fee
    when p.project_type = 'finishing' then ff.fee
    else coalesce(it.earned_value, 0) - pc.direct_cost
  end)::numeric(16, 3) as gross_profit_to_date
from public.projects p
join public.project_costs pc on pc.project_id = p.id
join public.project_collections col on col.project_id = p.id
left join invoice_totals inv on inv.project_id = p.id
left join contract_totals ct on ct.project_id = p.id
left join item_totals it on it.project_id = p.id
left join finishing_fee ff on ff.project_id = p.id;

-- ---------------------------------------------------------------------------
-- 5) أنواع مستندات الزبون: مقاولات، مشتريات (مصاريف مستردة)، مصاريف تتحملها الشركة.
-- القديمة تبقى للعرض. «مصاريف تتحملها الشركة» بيان للزبون بلا أثر على التزامه.
-- ---------------------------------------------------------------------------
alter table public.customer_invoices drop constraint customer_invoices_document_type_check;
alter table public.customer_invoices add constraint customer_invoices_document_type_check
  check (document_type in ('contracting', 'reimbursement', 'finishing', 'opening_balance', 'service', 'summary', 'company_expense'));

-- ---------------------------------------------------------------------------
-- 4) ترحيل المقدم بين المشاريع
-- المورد: يُستهلك المقدم من دفعات المشروع المصدر بتوزيع بلا فاتورة، وتُنشأ في المشروع الهدف
--         دفعة مرحّلة (بلا حركة خزينة) تُوزَّع على فواتيره من الأقدم، والباقي مقدم فيه.
-- الفني:  يُنقل المدفوع من حساب المشروع المصدر إلى الهدف في technician_project_balances.
-- ---------------------------------------------------------------------------
create table public.advance_transfers (
  id uuid primary key default gen_random_uuid(),
  party_kind text not null check (party_kind in ('supplier', 'technician')),
  supplier_id uuid references public.suppliers (id),
  technician_id uuid references public.technicians (id),
  from_project_id uuid not null references public.projects (id),
  to_project_id uuid not null references public.projects (id),
  amount public.positive_money not null,
  transfer_date date not null,
  notes text,
  status public.record_status not null default 'posted',
  reversed_at timestamptz,
  reversed_by uuid,
  reversal_reason text,
  idempotency_key uuid not null unique,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  check ((party_kind = 'supplier' and supplier_id is not null and technician_id is null)
      or (party_kind = 'technician' and technician_id is not null and supplier_id is null)),
  check (from_project_id <> to_project_id)
);
create index advance_transfers_supplier_idx on public.advance_transfers (supplier_id);
create index advance_transfers_technician_idx on public.advance_transfers (technician_id);
create trigger advance_transfers_guard before update or delete on public.advance_transfers
  for each row execute function public.guard_financial_record();
create trigger advance_transfers_audit after insert or update on public.advance_transfers
  for each row execute function public.write_audit_log();
alter table public.advance_transfers enable row level security;
create policy advance_transfers_read on public.advance_transfers for select to authenticated using (public.is_finance());
grant select on public.advance_transfers to authenticated;
grant all on public.advance_transfers to service_role;

alter table public.supplier_payment_allocations
  alter column purchase_id drop not null,
  add column advance_transfer_id uuid references public.advance_transfers (id),
  add constraint allocation_target check ((purchase_id is null) <> (advance_transfer_id is null));
create index supplier_payment_allocations_transfer_idx on public.supplier_payment_allocations (advance_transfer_id);
alter table public.supplier_payments add column advance_transfer_id uuid references public.advance_transfers (id);

-- الإجماليات العامة للمورد لا تتغير بالترحيل: الدفعة المرحّلة لا تُعد مدفوعاً جديداً.
-- التوزيع على فواتير من دفعة مرحّلة يُخصم من مقدمها فيعود الإجمالي صحيحاً:
-- (دفعات حقيقية − توزيعاتها) + (مرحّلة − توزيعاتها) = المقدم الفعلي. نعيد الحساب صراحة:
create or replace view public.supplier_balances
with (security_invoker = true)
as
select
  s.id as supplier_id,
  s.name,
  coalesce(pu.invoiced, 0)::numeric(16, 3) as invoiced,
  coalesce(pu.returned, 0)::numeric(16, 3) as returned,
  coalesce(pa.paid, 0)::numeric(16, 3) as paid,
  coalesce(pa.paid, 0) - coalesce(al.allocated, 0) as unallocated_advance,
  (coalesce(pu.invoiced, 0) - coalesce(pu.returned, 0) - coalesce(pa.paid, 0) + coalesce(rf.refunded, 0))::numeric(16, 3) as balance_due,
  coalesce(rf.refunded, 0)::numeric(16, 3) as refunded
from public.suppliers s
left join (
  select supplier_id,
    sum(total_amount) filter (where kind <> 'return') as invoiced,
    sum(total_amount) filter (where kind = 'return') as returned
  from public.purchases where status = 'posted' group by 1
) pu on pu.supplier_id = s.id
left join (
  select supplier_id, sum(amount) as paid from public.supplier_payments
  where status = 'posted' and advance_transfer_id is null group by 1
) pa on pa.supplier_id = s.id
left join (
  -- كل توزيع على فاتورة فعلية، من أي دفعة (حقيقية أو مرحّلة)
  select sp.supplier_id, sum(a.amount) as allocated
  from public.supplier_payment_allocations a
  join public.supplier_payments sp on sp.id = a.payment_id
  where a.status = 'posted' and a.purchase_id is not null group by 1
) al on al.supplier_id = s.id
left join (
  select supplier_id, sum(amount) as refunded from public.supplier_refunds where status = 'posted' group by 1
) rf on rf.supplier_id = s.id;

-- حساب الفني لكل مشروع: الترحيل ينقل المدفوع من المصدر إلى الهدف
create or replace view public.technician_project_balances
with (security_invoker = true)
as
select
  technician_id,
  project_id,
  sum(earned)::numeric(16, 3) as earned,
  sum(paid)::numeric(16, 3) as paid,
  sum(received)::numeric(16, 3) as received_back,
  sum(earned - paid + received)::numeric(16, 3) as balance_due
from (
  select technician_id, project_id, amount as earned, 0::numeric as paid, 0::numeric as received
  from public.technician_work where status = 'posted'
  union all
  select technician_id, context_project_id, 0, amount, 0
  from public.technician_payments where status = 'posted'
  union all
  select technician_id, null::uuid, 0, 0, amount
  from public.technician_receipts where status = 'posted'
  union all
  select technician_id, from_project_id, 0, -amount, 0
  from public.advance_transfers where status = 'posted' and party_kind = 'technician'
  union all
  select technician_id, to_project_id, 0, amount, 0
  from public.advance_transfers where status = 'posted' and party_kind = 'technician'
) m
group by technician_id, project_id;

create function public.transfer_party_advance(
  p_key uuid,
  p_party_kind text,
  p_party_id uuid,
  p_from_project_id uuid,
  p_to_project_id uuid,
  p_amount numeric,
  p_date date,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_from public.projects;
  v_to public.projects;
  v_available numeric;
  v_left numeric := p_amount;
  v_part numeric;
  v_unallocated numeric;
  v_treasury uuid;
  v_payment_id uuid;
  sp public.supplier_payments;
  v_purchase public.purchases;
  v_remaining numeric;
begin
  perform public.require_finance();
  select id into v_id from public.advance_transfers where idempotency_key = p_key;
  if found then return v_id; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'المبلغ يجب أن يكون موجباً' using errcode = '23514'; end if;
  if p_from_project_id is null or p_to_project_id is null or p_from_project_id = p_to_project_id then
    raise exception 'اختر مشروعاً مصدراً ومشروعاً هدفاً مختلفين' using errcode = '23514';
  end if;
  select * into v_from from public.projects where id = p_from_project_id;
  if not found then raise exception 'المشروع المصدر غير موجود'; end if;
  select * into v_to from public.projects where id = p_to_project_id;
  if not found then raise exception 'المشروع الهدف غير موجود'; end if;
  if v_from.project_type <> v_to.project_type then
    raise exception 'لا يُرحَّل المقدم بين قطاعين مختلفين (مقاولات/تشطيبات)؛ ما دُفع من خزائن قطاع يبقى في مشاريعه' using errcode = '23514';
  end if;

  if p_party_kind = 'supplier' then
    perform 1 from public.suppliers where id = p_party_id for update;
    if not found then raise exception 'المورد غير موجود'; end if;
    select least(coalesce(unallocated_advance, 0), -coalesce(balance_due, 0)) into v_available
      from public.supplier_project_balances where supplier_id = p_party_id and project_id = p_from_project_id;
    if coalesce(v_available, 0) < p_amount then
      raise exception 'المقدم المتاح للمورد في المشروع المصدر % فقط', greatest(coalesce(v_available, 0), 0) using errcode = '23514';
    end if;
    insert into public.advance_transfers (party_kind, supplier_id, from_project_id, to_project_id, amount, transfer_date, notes, idempotency_key)
    values ('supplier', p_party_id, p_from_project_id, p_to_project_id, p_amount, p_date, p_notes, p_key)
    returning id into v_id;
    -- استهلاك المقدم من دفعات المصدر، الأقدم أولاً
    for sp in
      select * from public.supplier_payments
      where supplier_id = p_party_id and project_id = p_from_project_id and status = 'posted'
      order by payment_date, created_at
      for update
    loop
      exit when v_left <= 0;
      select sp.amount - coalesce(sum(amount), 0) into v_unallocated
        from public.supplier_payment_allocations where payment_id = sp.id and status = 'posted';
      continue when v_unallocated <= 0;
      v_part := least(v_left, v_unallocated);
      insert into public.supplier_payment_allocations (payment_id, advance_transfer_id, amount)
      values (sp.id, v_id, v_part);
      v_treasury := coalesce(v_treasury, sp.treasury_id);
      v_left := v_left - v_part;
    end loop;
    if v_left > 0 then raise exception 'تعذر استهلاك المقدم من دفعات المشروع المصدر' using errcode = '23514'; end if;
    -- الدفعة المرحّلة في المشروع الهدف: لا حركة خزينة
    insert into public.supplier_payments
      (supplier_id, project_id, treasury_id, amount, payment_date, method, notes, idempotency_key, advance_transfer_id)
    values
      (p_party_id, p_to_project_id, v_treasury, p_amount, p_date, 'cash',
       coalesce(nullif(trim(p_notes), ''), 'مقدم مرحّل من مشروع ' || v_from.name), gen_random_uuid(), v_id)
    returning id into v_payment_id;
    v_left := p_amount;
    for v_purchase in
      select * from public.purchases
      where supplier_id = p_party_id and project_id = p_to_project_id and status = 'posted' and kind <> 'return'
      order by invoice_date, created_at
      for update
    loop
      exit when v_left <= 0;
      select remaining into v_remaining from public.purchase_balances where purchase_id = v_purchase.id;
      continue when coalesce(v_remaining, 0) <= 0;
      v_part := least(v_left, v_remaining);
      insert into public.supplier_payment_allocations (payment_id, purchase_id, amount) values (v_payment_id, v_purchase.id, v_part);
      v_left := v_left - v_part;
    end loop;
  elsif p_party_kind = 'technician' then
    perform 1 from public.technicians where id = p_party_id for update;
    if not found then raise exception 'الفني غير موجود'; end if;
    select -balance_due into v_available
      from public.technician_project_balances where technician_id = p_party_id and project_id = p_from_project_id;
    if coalesce(v_available, 0) < p_amount then
      raise exception 'المقدم المتاح للفني في المشروع المصدر % فقط', greatest(coalesce(v_available, 0), 0) using errcode = '23514';
    end if;
    insert into public.advance_transfers (party_kind, technician_id, from_project_id, to_project_id, amount, transfer_date, notes, idempotency_key)
    values ('technician', p_party_id, p_from_project_id, p_to_project_id, p_amount, p_date, p_notes, p_key)
    returning id into v_id;
  else
    raise exception 'نوع الطرف غير معروف';
  end if;
  return v_id;
end;
$$;

create function public.reverse_advance_transfer(p_transfer_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  t public.advance_transfers;
  v_payment uuid;
begin
  perform public.require_finance();
  select * into t from public.advance_transfers where id = p_transfer_id for update;
  if not found then raise exception 'الترحيل غير موجود'; end if;
  perform public.assert_reversible(t.status, p_reason);
  if t.party_kind = 'supplier' then
    select id into v_payment from public.supplier_payments where advance_transfer_id = t.id and status = 'posted' for update;
    if exists (
      select 1 from public.supplier_payment_allocations
      where payment_id = v_payment and status = 'posted' and advance_transfer_id is not null
    ) then
      raise exception 'رُحّل جزء من هذا المقدم مرة أخرى؛ ألغِ الترحيل اللاحق أولاً' using errcode = '23514';
    end if;
    -- فواتير الهدف التي غطاها المقدم تعود غير مسددة بقدره
    update public.supplier_payment_allocations
      set status = 'reversed', reversed_at = now(), reversed_by = auth.uid(), reversal_reason = p_reason
      where status = 'posted' and (payment_id = v_payment or advance_transfer_id = t.id);
    update public.supplier_payments
      set status = 'reversed', reversed_at = now(), reversed_by = auth.uid(), reversal_reason = p_reason
      where id = v_payment;
  end if;
  update public.advance_transfers
    set status = 'reversed', reversed_at = now(), reversed_by = auth.uid(), reversal_reason = p_reason
    where id = t.id;
end;
$$;

-- لا تُلغى الدفعة المرحّلة مباشرة، ولا دفعة رُحّل منها مقدم قبل إلغاء الترحيل
create or replace function public.reverse_supplier_payment(p_payment_id uuid, p_reason text, p_date date default current_date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  sp public.supplier_payments;
begin
  perform public.require_finance();
  select * into sp from public.supplier_payments where id = p_payment_id for update;
  if not found then raise exception 'الدفعة غير موجودة'; end if;
  perform public.assert_reversible(sp.status, p_reason);
  if sp.advance_transfer_id is not null then
    raise exception 'هذه دفعة مرحّلة من مشروع آخر؛ ألغِ الترحيل نفسه' using errcode = '23514';
  end if;
  if exists (select 1 from public.supplier_payment_allocations where payment_id = sp.id and status = 'posted' and advance_transfer_id is not null) then
    raise exception 'رُحّل جزء من هذه الدفعة إلى مشروع آخر؛ ألغِ الترحيل أولاً' using errcode = '23514';
  end if;
  update public.supplier_payment_allocations
    set status = 'reversed', reversed_at = now(), reversed_by = auth.uid(), reversal_reason = p_reason
    where payment_id = sp.id and status = 'posted';
  update public.supplier_payments
    set status = 'reversed', reversed_at = now(), reversed_by = auth.uid(), reversal_reason = p_reason
    where id = sp.id;
  perform public.reverse_treasury_entries('supplier_payment', sp.id, p_date, 'إلغاء: ' || p_reason);
end;
$$;

-- ---------------------------------------------------------------------------
-- 7) التحويل بين قطاعين مختلفين (مقاولات ↔ تشطيبات) يُسجل سلفة تلقائياً
-- ---------------------------------------------------------------------------
create or replace function public.transfer_between_treasuries(
  p_key uuid, p_from uuid, p_to uuid, p_amount numeric, p_date date, p_notes text default null, p_kind text default 'transfer'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_outstanding numeric;
  v_kind text := coalesce(p_kind, 'transfer');
  v_from_domain public.treasury_domain;
  v_to_domain public.treasury_domain;
begin
  perform public.require_finance();
  select id into v_id from public.transfers where idempotency_key = p_key;
  if found then return v_id; end if;
  if p_from = p_to then raise exception 'لا يمكن التحويل إلى نفس الخزينة' using errcode = '23514'; end if;
  -- ترتيب ثابت للأقفال يمنع الجمود بين تحويلين متعاكسين
  perform 1 from public.treasuries where id in (p_from, p_to) order by id for update;
  select domain into v_from_domain from public.treasuries where id = p_from;
  select domain into v_to_domain from public.treasuries where id = p_to;
  if v_kind = 'transfer' and v_from_domain <> 'general' and v_to_domain <> 'general' and v_from_domain <> v_to_domain then
    v_kind := 'loan';
  end if;
  if v_kind = 'repayment' then
    select outstanding into v_outstanding from public.treasury_loans where lender_id = p_to and borrower_id = p_from;
    if coalesce(v_outstanding, 0) < p_amount then
      raise exception 'الدين القائم على هذه الخزينة % فقط', greatest(coalesce(v_outstanding, 0), 0) using errcode = '23514';
    end if;
  end if;
  insert into public.transfers (from_treasury_id, to_treasury_id, amount, transfer_date, notes, idempotency_key, kind)
  values (p_from, p_to, p_amount, p_date, p_notes, p_key, v_kind)
  returning id into v_id;
  perform public.post_treasury_entry(p_from, 'out', p_amount, p_date, 'transfer', v_id,
    case v_kind when 'loan' then 'سلفة صادرة لخزينة' when 'repayment' then 'سداد سلفة' else 'تحويل صادر' end);
  perform public.post_treasury_entry(p_to, 'in', p_amount, p_date, 'transfer', v_id,
    case v_kind when 'loan' then 'سلفة واردة من خزينة' when 'repayment' then 'سداد سلفة مستلم' else 'تحويل وارد' end);
  return v_id;
end;
$$;

revoke all on function
  public.transfer_party_advance(uuid, text, uuid, uuid, uuid, numeric, date, text),
  public.reverse_advance_transfer(uuid, text)
  from public, anon;
grant execute on function
  public.transfer_party_advance(uuid, text, uuid, uuid, uuid, numeric, date, text),
  public.reverse_advance_transfer(uuid, text)
  to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
