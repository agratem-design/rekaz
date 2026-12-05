import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Building2, FileText, Plus, Printer, Trash2, UserRound } from 'lucide-react'
import { toast } from 'sonner'
import { DataTable } from '@/components/DataTable'
import { SidePanel, confirmDiscard } from '@/components/SidePanel'
import { ReverseButton, useRpc } from '@/components/pickers'
import { Badge, Button, EmptyState, Field, FilterChips, Input, Money, Select, Textarea } from '@/components/ui'
import { newKey } from '@/lib/queries'
import { formatDate, todayISO } from '@/lib/format'
import { errorMessage, supabase } from '@/lib/supabase'
import type { Json } from '@/lib/database.types'
import { openPrint } from '@/print/open'
import { TradeTakeoffEditor, blankTradeRow, fromStoredTrade, toStoredTrade, tradeLabels, tradeTotal, tradeUnits, type StoredTrade, type TradeKind, type TradeRow } from './TradeTakeoff'

export type InvoiceLine = { label: string; amount: number; party?: string; reference?: string; quantity?: number; unit?: string; rate?: number; detail?: string; method?: string; section?: string; takeoff?: StoredTrade }
export const invoiceTypeLabels: Record<string, string> = { contracting: 'مقاولات', reimbursement: 'مشتريات', company_expense: 'مصاريف تتحملها الشركة', finishing: 'تشطيبات', opening_balance: 'رصيد سابق', service: 'خدمات وأتعاب', summary: 'ملخص مرجعي' }
// الأنواع المتاحة للإصدار (القديمة تبقى للعرض فقط)
type FormKind = 'contracting' | 'reimbursement' | 'company_expense'
const formKinds: { value: FormKind; label: string }[] = [
  { value: 'contracting', label: 'فاتورة مقاولات' },
  { value: 'reimbursement', label: 'فاتورة مشتريات' },
  { value: 'company_expense', label: 'مصاريف تتحملها الشركة' },
]
const kindHints: Record<FormKind, string> = {
  contracting: 'أعمال المقاولات بالكمية والسعر، مع حصر الحداد والنجار عند الحاجة. تُضاف إلى استحقاق الزبون.',
  reimbursement: 'مشتريات المشروع التي يتحملها الزبون، مع أتعاب الشركة إن وُجدت. تُضاف إلى استحقاق الزبون.',
  company_expense: 'بيان بمصاريف صرفتها الشركة على المشروع وتتحملها هي. لا يُضاف إلى استحقاق الزبون.',
}
const noEffect = (type: string) => type === 'summary' || type === 'company_expense'
export function useCustomerInvoices(filter: { projectId?: string; clientId?: string }) {
  return useQuery({
    queryKey: ['customer_invoices', filter.projectId ?? null, filter.clientId ?? null],
    queryFn: async () => {
      let q = supabase.from('customer_invoices').select('*, projects(name)').order('project_id').order('created_at')
      if (filter.projectId) q = q.eq('project_id', filter.projectId)
      if (filter.clientId) q = q.eq('client_id', filter.clientId)
      const { data, error } = await q
      if (error) throw error
      return data
    },
  })
}
export function CustomerInvoices({ projectId, clientId }: { projectId?: string; clientId: string }) {
  const invoices = useCustomerInvoices({ projectId, clientId })
  const [adding, setAdding] = useState(false)
  const reverse = useRpc((a: { id: string; reason: string }) => supabase.rpc('reverse_customer_invoice', { p_invoice_id: a.id, p_reason: a.reason }), { success: 'تم إلغاء الفاتورة', invalidate: ['customer_invoices', 'project', 'project_financials', 'client', 'dashboard'] })
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-lg font-semibold">فواتير الزبون والمطالبات</h2><p className="mt-1 text-sm leading-7 text-muted">فاتورة مقاولات، فاتورة مشتريات، مصاريف تتحملها الشركة، وملخص المعاملة. فواتير المقاولات والمشتريات تحدد استحقاق الزبون.</p></div>{projectId && <div className="flex flex-wrap gap-2"><Button variant="secondary" title="ملخص دخل المشروع للشركة: الاستحقاق والتكاليف والأتعاب والربح" onClick={() => openPrint('project-summary', projectId, false, { view: 'company' })}><Building2 className="size-4" />ملخص المعاملة · الشركة</Button><Button variant="secondary" title="ملخص للعميل: ما صدر له وما دفعه والمتبقي" onClick={() => openPrint('project-summary', projectId, false, { view: 'client' })}><UserRound className="size-4" />ملخص المعاملة · العميل</Button><Button onClick={() => setAdding(true)}><Plus className="size-4" />إصدار فاتورة</Button></div>}</div>
    <DataTable rows={invoices.data} getKey={(r) => r.id} loading={invoices.isLoading} error={invoices.error ? errorMessage(invoices.error) : null} onRetry={() => invoices.refetch()}
      empty={<EmptyState icon={FileText} title="لا توجد فواتير مصدرة بعد">حتى إصدار فاتورة، يبقى الاستحقاق التقديري من البنود أو العقود أو تكلفة التشطيبات.</EmptyState>}
      columns={[
        ...(!projectId ? [{ key: 'project', label: 'المشروع', render: (r: NonNullable<typeof invoices.data>[number]) => (r.project_id ? <Link to={`/projects/${r.project_id}/invoices`} className="font-medium hover:underline">{r.projects?.name}</Link> : <span className="text-muted">ملخص عام</span>) }] : []),
        { key: 'number', label: 'الرقم والتاريخ', render: (r) => <div><span className="num font-medium">{r.invoice_number ?? (r.source_filename ? 'بلا رقم في المصدر' : 'بدون رقم')}</span><p className="num mt-1 text-xs text-muted">{formatDate(r.invoice_date)}</p></div> },
        { key: 'title', label: 'المستند', render: (r) => <div><p className="font-medium">{r.title}</p><p className="mt-1 text-xs text-muted">{r.source_filename?.replace(/^\uFFFD+/, '')}</p></div> },
        { key: 'type', label: 'النوع', render: (r) => <Badge tone={noEffect(r.document_type) ? 'neutral' : 'brand'}>{invoiceTypeLabels[r.document_type]}</Badge> },
        { key: 'amount', label: 'القيمة', align: 'end', render: (r) => <Money value={r.amount} className={r.status === 'reversed' ? 'line-through' : 'font-semibold'} /> },
        { key: 'status', label: 'الحالة', render: (r) => <Badge tone={r.status === 'reversed' ? 'red' : 'green'}>{r.status === 'reversed' ? 'ملغى' : r.document_type === 'summary' ? 'مرجعي · بلا أثر مالي' : r.document_type === 'company_expense' ? 'بيان · على الشركة' : 'مُصدرة'}</Badge> },
      ]}
      rowActions={(r) => <><Button variant="ghost" size="icon" title="عرض وطباعة المستند" aria-label="عرض وطباعة المستند" onClick={() => openPrint('customer-invoice', r.id)}><Printer className="size-4" /></Button>{r.status === 'posted' && <ReverseButton title="إلغاء الفاتورة المصدرة؟" message="تُزال قيمتها من استحقاق الزبون. تبقى حركات السداد والتكاليف مستقلة وتحتاج تصحيحاً منفصلاً عند اللزوم." onReverse={(reason) => reverse.mutate({ id: r.id, reason })} />}</>}
    />
    {projectId && <InvoiceForm open={adding} onClose={() => setAdding(false)} projectId={projectId} clientId={clientId} />}
  </div>
}
type Line = { id: string; label: string; quantity: string; rate: string; unit: string; party: string; reference: string; trade: TradeKind | ''; rows: TradeRow[] }
const blankForm = () => ({ title: '', number: '', date: todayISO(), kind: 'contracting' as FormKind, fee: '0', notes: '' })
function InvoiceForm({ open, onClose, projectId, clientId }: { open: boolean; onClose: () => void; projectId: string; clientId: string }) {
  const qc = useQueryClient()
  const [form, setForm] = useState(blankForm)
  const blankLine = (): Line => ({ id: newKey(), label: '', quantity: '1', rate: '', unit: 'مقطوعية', party: '', reference: '', trade: '', rows: [] })
  const [lines, setLines] = useState(() => [blankLine()])
  const [key, setKey] = useState(newKey)
  useEffect(() => { if (open) { setLines([blankLine()]); setForm(blankForm()); setKey(newKey()); setError('') } }, [open])
  // حصر مراحل بنود المشروع (حداد/نجار): يُنقل إلى بند الفاتورة، وهو نفس الحصر الذي يُحسب منه مستحق فنيي البند
  const items = useQuery({
    queryKey: ['project_items', 'trades', projectId],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.from('project_items').select('id, name, trade_takeoffs').eq('project_id', projectId).order('order_index')
      if (error) throw error
      return data
    },
  })
  const itemsWith = (k: TradeKind) => (items.data ?? []).flatMap((it) => { const t = ((it.trade_takeoffs ?? {}) as Partial<Record<TradeKind, StoredTrade>>)[k]; return t?.rows?.length ? [{ id: it.id, name: it.name, t }] : [] })
  const updateLine = (id: string, patch: Partial<Line>) => setLines((all) => all.map((l) => l.id === id ? { ...l, ...patch } : l))
  const contracting = form.kind === 'contracting'
  const lineQty = (l: Line) => (contracting && l.trade ? tradeTotal(l.trade, l.rows) ?? NaN : Number(l.quantity))
  const invoiceLines: InvoiceLine[] = lines.map((l) => {
    const quantity = lineQty(l)
    const trade = contracting && l.trade ? toStoredTrade(l.trade, l.rows) : undefined
    return {
      label: l.label.trim(), quantity, rate: Number(l.rate), unit: contracting && l.trade ? tradeUnits[l.trade] : l.unit.trim(),
      party: l.party.trim() || undefined, reference: l.reference.trim() || undefined,
      amount: Math.round(quantity * Number(l.rate) * 1000) / 1000,
      ...(trade ? { takeoff: trade, detail: `${tradeLabels[trade.kind]}: ${trade.rows.length} سطر${trade.total_kg !== undefined ? ` · ${trade.total_kg} كجم` : ''}` } : {}),
    }
  })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dirty = Boolean(form.title || form.number || form.notes || form.fee !== '0' || form.date !== todayISO() || form.kind !== 'contracting' || lines.some((l) => l.label || l.rate || l.party || l.reference || l.quantity !== '1' || l.unit !== 'مقطوعية' || l.rows.length))
  const amount = Math.round(invoiceLines.reduce((a,l) => a + (Number.isFinite(l.amount) ? l.amount : 0), 0) * 1000) / 1000
  const fee = form.kind === 'company_expense' ? 0 : Number(form.fee)
  const save = async () => {
    if (!form.title.trim() || !Number.isFinite(amount) || amount <= 0 || !Number.isFinite(fee) || fee < 0 || fee > 100) { setError('أدخل البيان والمبلغ الصحيح ونسبة بين 0 و100'); return }
    if (invoiceLines.some((l,i) => !l.label || !lines[i].rate.trim() || !Number.isFinite(l.quantity) || l.quantity! <= 0 || !Number.isFinite(l.rate) || l.rate! < 0 || !Number.isFinite(l.amount))) { setError('أكمل بيان وكمية وسعر كل بند؛ الكمية موجبة والسعر صفر أو أكثر. في الحصر أكمل العدد والطول والعرض لكل سطر'); return }
    setBusy(true)
    try {
      const { error: e } = await supabase.rpc('record_customer_invoice', { p_key: key, p_document: { client_id: clientId, project_id: projectId, source_key: `manual-${key}`, document_type: form.kind, title: form.title.trim(), invoice_number: form.number.trim() || null, invoice_date: form.date || null, fee_percentage: fee, lines: invoiceLines, notes: form.notes } as Json })
      if (e) throw e
      for (const k of ['customer_invoices', 'project', 'project_financials', 'client', 'dashboard']) qc.invalidateQueries({ queryKey: [k] })
      toast.success(form.kind === 'company_expense' ? 'تم حفظ بيان المصاريف على الشركة' : 'تم إصدار الفاتورة وتحديث استحقاق الزبون')
      setKey(newKey()); setForm(blankForm()); setError(''); onClose()
    } catch (e) { setError(errorMessage(e)) } finally { setBusy(false) }
  }
  return <SidePanel open={open} title="إصدار فاتورة للزبون" description="كل فاتورة تُضاف إلى مطالبات المشروع؛ لا تُعد إصدار بنود سبق إصدارها." size="xl" dirty={dirty} onClose={() => { if (!busy) onClose() }} footer={<><Button loading={busy} onClick={save}>{form.kind === 'company_expense' ? 'حفظ البيان' : 'إصدار الفاتورة'}</Button><Button variant="secondary" disabled={busy} onClick={async () => { if (await confirmDiscard(dirty)) onClose() }}>إلغاء</Button></>}>
    <Field label="نوع الفاتورة" hint={kindHints[form.kind]}><FilterChips value={form.kind} onChange={(kind) => setForm({ ...form, kind, fee: kind === 'company_expense' ? '0' : form.fee })} options={formKinds} /></Field>
    <Field label="بيان الفاتورة" required><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={form.kind === 'contracting' ? 'مثال: أعمال الهيكل الخرساني — الدور الأرضي' : form.kind === 'reimbursement' ? 'مثال: مشتريات مواد شهر نوفمبر' : 'مثال: مصاريف نقل وضيافة على الشركة'} /></Field>
    <div className="grid grid-cols-2 gap-4"><Field label="رقم الفاتورة"><Input value={form.number} onChange={(e) => setForm({ ...form, number: e.target.value })} /></Field><Field label="التاريخ"><Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field></div>
    <section className="space-y-3"><div className="flex items-center justify-between gap-2"><h3 className="font-semibold">بنود الفاتورة</h3><Button variant="secondary" size="sm" onClick={() => setLines((all) => [...all, blankLine()])}><Plus className="size-4" />إضافة بند</Button></div>
      {lines.map((line,i) => {
        const measured = contracting && line.trade
        return <fieldset key={line.id} className="min-w-0 space-y-3 rounded-xl border border-line bg-surface-2 p-4"><legend className="px-2 text-sm font-semibold">البند {i+1}</legend>
        <div className="flex items-end gap-2"><Field label="بيان البند" required className="flex-1"><Input value={line.label} onChange={(e) => updateLine(line.id,{label:e.target.value})} /></Field><Button variant="ghost" size="icon" disabled={lines.length === 1} aria-label={`حذف البند ${i+1}`} onClick={() => setLines((all) => all.filter((l) => l.id !== line.id))}><Trash2 className="size-4" /></Button></div>
        {contracting && <Field label="طريقة الكمية"><FilterChips value={line.trade || 'none'} onChange={(v) => updateLine(line.id, v === 'none' ? { trade: '', rows: [] } : { trade: v, rows: line.rows.length && line.trade === v ? line.rows : [blankTradeRow()] })} options={[{ value: 'none', label: 'كمية مباشرة' }, { value: 'rebar', label: tradeLabels.rebar }, { value: 'formwork', label: tradeLabels.formwork }]} /></Field>}
        {measured && itemsWith(line.trade as TradeKind).length > 0 && <Field label="من بند المشروع"><Select value="" onChange={(e) => { const src = itemsWith(line.trade as TradeKind).find((x) => x.id === e.target.value); if (src) updateLine(line.id, { rows: fromStoredTrade(src.t), label: line.label || src.name }) }}><option value="">— تحميل {tradeLabels[line.trade as TradeKind]} من بند —</option>{itemsWith(line.trade as TradeKind).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></Field>}
        {measured && <TradeTakeoffEditor kind={line.trade as TradeKind} rows={line.rows} onChange={(rows) => updateLine(line.id, { rows })} />}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Field label="الكمية" required hint={measured ? 'من الحصر' : undefined}><Input type="number" min="0.001" step="0.001" disabled={Boolean(measured)} value={measured ? (Number.isFinite(invoiceLines[i].quantity) ? invoiceLines[i].quantity : '') : line.quantity} onChange={(e) => updateLine(line.id,{quantity:e.target.value})} /></Field><Field label="الوحدة"><Input value={measured ? tradeUnits[line.trade as TradeKind] : line.unit} disabled={Boolean(measured)} onChange={(e) => updateLine(line.id,{unit:e.target.value})} /></Field><Field label={measured ? `سعر ${tradeUnits[line.trade as TradeKind]}` : 'سعر الوحدة'} required><Input type="number" min="0" step="0.001" value={line.rate} onChange={(e) => updateLine(line.id,{rate:e.target.value})} /></Field><div className="self-end rounded-lg bg-surface p-3"><div className="text-xs text-muted">إجمالي البند</div><Money value={Number.isFinite(invoiceLines[i].amount) ? invoiceLines[i].amount : 0} /></div></div>
        {!contracting && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2"><Field label="المورد أو العامل (اختياري)"><Input value={line.party} onChange={(e) => updateLine(line.id,{party:e.target.value})} /></Field><Field label="مرجع البند (اختياري)"><Input value={line.reference} onChange={(e) => updateLine(line.id,{reference:e.target.value})} /></Field></div>}
      </fieldset>})}
    </section>
    {form.kind === 'company_expense'
      ? <div className="flex justify-between rounded-lg bg-surface-2 p-4"><span>إجمالي المصاريف على الشركة · لا يُضاف للزبون</span><Money value={amount} /></div>
      : <><div className="grid grid-cols-2 gap-4"><div className="self-end rounded-lg bg-surface-2 p-3"><div className="text-xs text-muted">مجموع البنود قبل الأتعاب</div><Money value={amount} /></div><Field label="أتعاب الشركة %"><Input type="number" min="0" max="100" step="0.001" value={form.fee} onChange={(e) => setForm({ ...form, fee: e.target.value })} /></Field></div>
        <div className="flex justify-between rounded-lg bg-accent-soft p-4"><span>إجمالي الفاتورة</span><Money value={Number.isFinite(amount + fee) ? Math.round(amount * (1 + fee / 100) * 1000) / 1000 : 0} /></div></>}
    <Field label="ملاحظات"><Textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>{error && <p role="alert" className="text-sm text-red-600">{error}</p>}
  </SidePanel>
}
