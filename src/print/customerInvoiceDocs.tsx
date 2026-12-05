import { supabase } from '@/lib/supabase'
import { formatDate, formatMoney } from '@/lib/format'
import { AmountBox, InfoGrid, PrintDocument, PrintSection, PrintTable, Signatures } from './PrintDocument'
import type { Loader } from './financeDocs'
import { invoiceTypeLabels, type InvoiceLine } from '@/pages/billing/CustomerInvoices'
import { tradeLabels } from '@/pages/billing/TradeTakeoff'

export const customerInvoiceLoaders: Record<string, Loader> = {
  async 'customer-invoice'(id) {
    const { data: invoice, error } = await supabase.from('customer_invoices').select('*').eq('id', id).single()
    if (error) throw error
    const [c,p] = await Promise.all([
      supabase.from('clients').select('name').eq('id', invoice.client_id).single(),
      invoice.project_id ? supabase.from('projects').select('name, description').eq('id',invoice.project_id).single() : Promise.resolve({ data: null, error: null }),
    ])
    if(c.error || p.error) throw c.error ?? p.error
    const lines = invoice.lines as unknown as InvoiceLine[]
    const measured = lines.some((l) => l.quantity !== undefined)
    const parties = lines.some((l) => l.party || l.reference)
    const sections = [...new Set(lines.map((l) => l.section || 'بنود المستند'))]
    const summary = invoice.document_type === 'summary'
    return { title: invoice.title, number: invoice.invoice_number ?? undefined, render: (company,s) => (
      <PrintDocument dense company={company} settings={s} title={invoice.title} number={invoice.invoice_number ?? undefined} date={invoice.invoice_date ? formatDate(invoice.invoice_date) : undefined} cancelled={invoice.status === 'reversed' ? { reason: invoice.reversal_reason, at: formatDate(invoice.reversed_at) } : null}>
        <InfoGrid items={[{label:'الزبون',value:c.data?.name,wide:true},{label:'المشروع',value:p.data?.name ?? 'ملخص حساب الزبون',wide:true},{label:'المصدر',value:invoice.source_filename?.replace(/^\uFFFD+/, ''),wide:true}]} />
        {sections.map((section) => <PrintSection key={section} title={section}><PrintTable<InvoiceLine>
          columns={[
            { label:'م',width:'9mm',align:'center',render:(_l,i)=><span className="num">{i+1}</span> },
            { label:'البيان',render:(l)=><><div>{l.label}</div>{l.detail && <div className="pd-small">{l.detail}</div>}</> },
            ...(parties ? [ {label:'المورد / العامل',width:'27mm',render:(l:InvoiceLine)=>l.party || '—'}, {label:'رقم الفاتورة',width:'21mm',render:(l:InvoiceLine)=><span className="num">{l.reference || '—'}</span>} ] : []),
            ...(measured ? [{label:'الوحدة',width:'15mm',render:(l:InvoiceLine)=>l.unit || '—'},{label:'الكمية',width:'18mm',align:'end' as const,render:(l:InvoiceLine)=><span className="num">{l.quantity === undefined ? '—' : formatMoney(l.quantity)}</span>},{label:'السعر',width:'19mm',align:'end' as const,render:(l:InvoiceLine)=><span className="num">{l.rate === undefined ? '—' : formatMoney(l.rate)}</span>}] : []),
            {label:'القيمة (د.ل)',width:'27mm',align:'end',render:(l)=><span className="num">{formatMoney(l.amount)}</span>},
          ]} rows={lines.filter((l)=>(l.section || 'بنود المستند')===section)}
          totals={!summary ? [{label:'مجموع القسم',value:formatMoney(lines.filter((l)=>(l.section || 'بنود المستند')===section).reduce((a,l)=>a+l.amount,0))}] : undefined}
        /></PrintSection>)}
        {lines.filter((l) => l.takeoff?.rows.length).map((l, li) => <PrintSection key={`t${li}`} title={`${tradeLabels[l.takeoff!.kind]} — ${l.label}`}><PrintTable<NonNullable<InvoiceLine['takeoff']>['rows'][number]>
          columns={[
            { label:'م',width:'9mm',align:'center',render:(_r,i)=><span className="num">{i+1}</span> },
            { label:'العنصر',render:(r)=>r.label || '—' },
            ...(l.takeoff!.kind === 'rebar' ? [{ label:'القطر',width:'16mm',align:'center' as const,render:(r: { diameter?: number })=><span className="num">Ø{r.diameter}</span> }] : []),
            { label:'العدد',width:'16mm',align:'end',render:(r)=><span className="num">{formatMoney(r.count)}</span> },
            { label:'الطول (م)',width:'18mm',align:'end',render:(r)=><span className="num">{formatMoney(r.length)}</span> },
            ...(l.takeoff!.kind === 'formwork' ? [{ label:'العرض (م)',width:'18mm',align:'end' as const,render:(r: { width?: number })=><span className="num">{formatMoney(r.width ?? 0)}</span> }] : []),
            ...(l.takeoff!.rows.some((r) => (r.factor ?? 1) !== 1) ? [{ label:'المعامل',width:'16mm',align:'center' as const,render:(r: { factor?: number })=><span className="num">{r.factor ?? 1}</span> }] : []),
            { label:l.takeoff!.kind === 'rebar' ? 'الوزن (كجم)' : 'المسطح (م²)',width:'24mm',align:'end',render:(r)=><span className="num">{formatMoney(r.quantity)}</span> },
          ]} rows={l.takeoff!.rows}
          totals={[{ label: l.takeoff!.kind === 'rebar' ? `الإجمالي ${formatMoney(l.takeoff!.total_kg ?? 0)} كجم = ${formatMoney(l.quantity ?? 0)} طن` : `الإجمالي ${formatMoney(l.quantity ?? 0)} م²`, value: '' }]}
        /></PrintSection>)}
        <div className="pd-closing">
        {!summary && invoice.fee_percentage > 0 && <PrintSection title="ملخص الفاتورة"><PrintTable columns={[{label:'البيان',render:(l:[string,number])=>l[0]},{label:'القيمة (د.ل)',align:'end',render:(l)=><span className="num">{formatMoney(l[1])}</span>}]} rows={[["الإجمالي قبل أتعاب الشركة",invoice.subtotal],[`أتعاب الشركة ${invoice.fee_percentage}%`,invoice.fee_amount]]} /></PrintSection>}
        <AmountBox amount={invoice.amount} label={summary ? 'الإجمالي كما ورد في الملخص الأصلي' : 'إجمالي المستند'} />
        {invoice.notes && <PrintSection title="ملاحظات المطابقة"><p style={{whiteSpace:'pre-wrap',lineHeight:1.8,margin:0}}>{invoice.notes}</p></PrintSection>}
        {invoice.document_type === 'company_expense' && <p className="pd-small">مصاريف صرفتها الشركة على المشروع وتتحملها هي، ولا تُضاف إلى المستحق على الزبون.</p>}
        {summary && <p className="pd-small">ملخص مرجعي للمصدر، لا ينشئ مطالبة أو حركة خزينة إضافية. راجع كشف حساب الزبون للحصول على الرصيد الحالي.</p>}
        <Signatures items={[{label:'المفوض',name:company.signee_name ?? undefined}]} />
        </div>
      </PrintDocument>
    ) }
  },

  // ملخص المعاملة لمشروع: view=company (ملخص الدخل للشركة) أو view=client (للعميل)
  async 'project-summary'(id, params) {
    const view = params.get('view') === 'client' ? 'client' : 'company'
    const get = async <T,>(p: PromiseLike<{ data: T; error: unknown }>) => { const { data, error } = await p; if (error) throw error; return data as NonNullable<T> }
    const [project, fin, cash, invoices, receipts] = await Promise.all([
      get(supabase.from('projects').select('name, location, project_type, finishing_percentage, materials_percentage, clients(name, phone)').eq('id', id).single()),
      get(supabase.from('project_financials').select('*').eq('project_id', id).single()),
      get(supabase.from('project_cash_position').select('*').eq('project_id', id).maybeSingle()),
      get(supabase.from('customer_invoices').select('*').eq('project_id', id).eq('status', 'posted').order('invoice_date').order('created_at')),
      get(supabase.from('client_receipts').select('receipt_no, receipt_date, amount, method').eq('project_id', id).eq('status', 'posted').order('receipt_date')),
    ])
    const n = (v: unknown) => Number(v ?? 0)
    const billed = invoices.filter((i) => i.document_type !== 'summary' && i.document_type !== 'company_expense')
    const onCompany = invoices.filter((i) => i.document_type === 'company_expense')
    const onCompanyTotal = onCompany.reduce((a, i) => a + n(i.amount), 0)
    const title = view === 'company' ? 'ملخص المعاملة — نسخة الشركة' : 'ملخص المعاملة'
    type Row = [string, number]
    const money = (r: Row) => <span className="num">{formatMoney(r[1])}</span>
    const kv = (rows: Row[]) => <PrintTable<Row> columns={[{ label: 'البيان', render: (r) => r[0] }, { label: 'القيمة (د.ل)', width: '36mm', align: 'end', render: money }]} rows={rows} />
    const finishing = project.project_type === 'finishing'
    return { title, render: (company, st) => (
      <PrintDocument company={company} settings={st} title={title} date={formatDate(new Date().toISOString())}>
        <InfoGrid items={[
          { label: 'الزبون', value: `${project.clients?.name ?? ''}${project.clients?.phone ? ` · ${project.clients.phone}` : ''}`, wide: true },
          { label: 'المشروع', value: project.name, wide: true },
          { label: 'المكان', value: project.location ?? '—' },
          { label: 'النوع', value: finishing ? `تشطيبات · إشراف ${project.finishing_percentage ?? 0}%${n(project.materials_percentage) > 0 ? ` · توفير مواد ${project.materials_percentage}%` : ''}` : 'مقاولات' },
        ]} />
        <PrintSection title={view === 'company' ? 'الفواتير الصادرة للزبون' : 'الفواتير'}>
          <PrintTable<(typeof billed)[number]>
            columns={[
              { label: 'م', width: '9mm', align: 'center', render: (_r, i) => <span className="num">{i + 1}</span> },
              { label: 'التاريخ', width: '24mm', render: (r) => <span className="num">{r.invoice_date ? formatDate(r.invoice_date) : '—'}</span> },
              { label: 'البيان', render: (r) => <>{r.title}{r.invoice_number && <span className="pd-small"> · رقم {r.invoice_number}</span>}</> },
              { label: 'النوع', width: '24mm', render: (r) => invoiceTypeLabels[r.document_type] ?? r.document_type },
              { label: 'القيمة (د.ل)', width: '30mm', align: 'end', render: (r) => <span className="num">{formatMoney(r.amount)}</span> },
            ]}
            rows={billed}
            totals={[{ label: billed.length ? 'مجموع الفواتير' : 'لا فواتير صادرة؛ الاستحقاق تقديري من العقود أو البنود أو التكلفة', value: formatMoney(billed.reduce((a, i) => a + n(i.amount), 0)) }]}
          />
        </PrintSection>
        <PrintSection title="المقبوضات">
          <PrintTable<(typeof receipts)[number]>
            columns={[
              { label: 'رقم الإيصال', width: '26mm', render: (r) => <span className="num">{r.receipt_no}</span> },
              { label: 'التاريخ', render: (r) => <span className="num">{formatDate(r.receipt_date)}</span> },
              { label: 'المبلغ (د.ل)', width: '30mm', align: 'end', render: (r) => <span className="num">{formatMoney(r.amount)}</span> },
            ]}
            rows={receipts}
            totals={[{ label: 'مجموع المقبوض بإيصالات', value: formatMoney(receipts.reduce((a, r) => a + n(r.amount), 0)) }]}
          />
        </PrintSection>
        {view === 'company' ? <>
          <PrintSection title="ملخص الدخل">{kv([
            ['إجمالي المستحق على الزبون', n(fin.client_obligation)],
            ['المقبوض من الزبون (يشمل الرصيد الدائن المطبق)', n(fin.collected)],
            ['المتبقي على الزبون', n(fin.client_remaining)],
            [finishing ? 'أتعاب الشركة (إشراف وتوفير مواد)' : 'أتعاب الشركة من الفواتير', n(fin.company_fee)],
            ['الربح حتى تاريخه', n(fin.gross_profit_to_date)],
          ])}</PrintSection>
          <PrintSection title="التكاليف المباشرة">{kv([
            ['مواد', n(fin.materials)], ['خدمات موردين', n(fin.services)], ['مرتجعات (تُخصم)', -n(fin.returns)],
            ['أعمال الفنيين', n(fin.labor)], ['مصروفات المشروع', n(fin.expenses)], ['إجمالي التكلفة المباشرة', n(fin.direct_cost)],
            ...(onCompany.length ? [['منها مصاريف تتحملها الشركة (بيانات)', onCompanyTotal] as Row] : []),
          ])}</PrintSection>
          {cash && <PrintSection title="الموقف النقدي">{kv([
            ['ما دخل من الزبون', n(cash.received)], ['ما خرج فعلاً على المشروع', n(cash.total_paid)],
            ['الموقف النقدي (سالب = الشركة تموّل)', n(cash.cash_position)], ['مستحقات غير مسددة للموردين والفنيين', n(cash.unpaid_dues)],
          ])}</PrintSection>}
          <p className="pd-small">نسخة داخلية للشركة: تتضمن التكاليف والأتعاب والربح، ولا تُسلَّم للعميل.</p>
        </> : <>
          <PrintSection title="ملخص الحساب">{kv([
            ['إجمالي المستحق', n(fin.client_obligation)],
            ['المدفوع', n(fin.collected)],
            [n(fin.client_remaining) >= 0 ? 'المتبقي للسداد' : 'رصيد لصالح العميل', Math.abs(n(fin.client_remaining))],
          ])}</PrintSection>
          {onCompany.length > 0 && <p className="pd-small">مصاريف بقيمة {formatMoney(onCompanyTotal)} د.ل تحملتها الشركة على المشروع ولم تُضف إلى المستحق.</p>}
        </>}
        <AmountBox amount={Math.abs(n(fin.client_remaining))} label={n(fin.client_remaining) >= 0 ? 'المتبقي على العميل' : 'رصيد لصالح العميل'} />
        <Signatures items={view === 'company' ? [{ label: 'المحاسب' }, { label: 'المدير', name: company.signee_name ?? undefined }] : [{ label: 'العميل' }, { label: 'المفوض', name: company.signee_name ?? undefined }]} />
      </PrintDocument>
    ) }
  },
}


