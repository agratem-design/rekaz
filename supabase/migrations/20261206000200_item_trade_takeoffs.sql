-- حصر الحداد والنجار جزء من البند: كل بند له مراحل (نجارة، حدادة…) وفنيوه المعيّنون.
-- trade_takeoffs: {"rebar": {kind, rows, total_kg}, "formwork": {kind, rows}} بنفس صيغة حصر فاتورة الزبون.
-- worker_factor: معامل حساب هذا العامل على هذا البند؛ كمية العامل = حصر البند × معامله (فارغ = 1).
begin;

alter table public.project_items
  add column if not exists trade_takeoffs jsonb not null default '{}'::jsonb;
alter table public.project_items drop constraint if exists project_items_trade_takeoffs_object;
alter table public.project_items
  add constraint project_items_trade_takeoffs_object check (jsonb_typeof(trade_takeoffs) = 'object');

alter table public.project_item_assignments
  add column if not exists worker_factor numeric(12,6);
alter table public.project_item_assignments drop constraint if exists project_item_assignments_worker_factor_positive;
alter table public.project_item_assignments
  add constraint project_item_assignments_worker_factor_positive check (worker_factor is null or worker_factor > 0);

notify pgrst, 'reload schema';
commit;
