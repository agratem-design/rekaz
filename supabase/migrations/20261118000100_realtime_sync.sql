-- التحديث الفوري بين الأجهزة: نشر تغييرات الجداول التشغيلية عبر Supabase Realtime.
-- Realtime يطبق سياسات RLS على كل مشترك، فلا يرى المستخدم إلا ما يحق له قراءته.
-- جداول المستخدمين والصلاحيات وسجل الرقابة غير منشورة عمداً.
do $$
declare t text;
begin
  foreach t in array array[
    'projects', 'project_phases', 'project_items', 'project_item_assignments', 'project_item_requirements',
    'clients', 'client_receipts', 'client_credit_entries', 'contracts', 'contract_items', 'customer_invoices',
    'suppliers', 'purchases', 'supplier_payments', 'supplier_payment_allocations', 'supplier_refunds',
    'technicians', 'technician_work', 'technician_payments', 'technician_receipts',
    'treasuries', 'treasury_entries', 'transfers', 'expenses', 'custodies', 'custody_returns',
    'employees', 'employee_advances', 'payroll_runs', 'payroll_slips', 'payroll_payments',
    'equipment', 'equipment_rentals', 'stock_products', 'stock_movements', 'stock_counts', 'warehouses',
    'engineers', 'catalog_items', 'measurement_units', 'business_requests'
  ] loop
    if to_regclass('public.' || t) is not null and not exists (
      select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
