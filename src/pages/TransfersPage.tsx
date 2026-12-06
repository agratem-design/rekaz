import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowLeftRight, HandCoins, Plus, Printer } from 'lucide-react'
import { toast } from 'sonner'
import { DataTable } from '@/components/DataTable'
import { SidePanel, confirmDiscard } from '@/components/SidePanel'
import { TreasuryPicker } from '@/components/TreasuryPicker'
import { AmountCell, ReverseButton, financeKeys, useRpc } from '@/components/pickers'
import { TreasuryLoansCard, useTreasuryLoans } from '@/components/TreasuryLoans'
import { Badge, Button, EmptyState, Field, FilterChips, Input, Money, PageHeader, Section, StatCard, Textarea } from '@/components/ui'
import { formatDate, formatMoney, todayISO } from '@/lib/format'
import { newKey, useTreasuriesWithBalance } from '@/lib/queries'
import { errorMessage, supabase } from '@/lib/supabase'
import { openPrint } from '@/print/open'
import { PrintOptions } from './receipts/ReceiptForm'

type Kind = 'transfer' | 'loan' | 'repayment'
const kindLabels: Record<Kind, string> = { transfer: 'تحويل عادي', loan: 'سلفة لخزينة أخرى', repayment: 'سداد سلفة' }
export const kindBadges: Record<Kind, { label: string; tone: 'neutral' | 'amber' | 'green' }> = { transfer: { label: 'تحويل', tone: 'neutral' }, loan: { label: 'سلفة', tone: 'amber' }, repayment: { label: 'سداد سلفة', tone: 'green' } }

// التحويل بين الخزائن: حركتان مرتبطتان (صادر ووارد) بعملية واحدة. السلفة تبقى ديناً حتى تُسدد.
export function TransfersPage() {
  const [open, setOpen] = useState(false)
  const [repaying, setRepaying] = useState<{ from: string; to: string; amount: number } | null>(null)
  const treasuries = useTreasuriesWithBalance()
  const loans = useTreasuryLoans()
  const [filter, setFilter] = useState<'all' | Kind>('all')
  const treasuryName = (id: string | null) => (treasuries.data ?? []).find((t) => t.id === id)?.name ?? ''
  const list = useQuery({
    queryKey: ['transfers'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('transfers')
        .select('*, from:treasuries!transfers_from_treasury_id_fkey(name), to:treasuries!transfers_to_treasury_id_fkey(name)')
        .order('transfer_date', { ascending: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
  const reverse = useRpc((a: { id: string; reason: string }) => supabase.rpc('reverse_transfer', { p_transfer_id: a.id, p_reason: a.reason, p_date: todayISO() }), { success: 'تم إلغاء التحويل' })
  const posted = (list.data ?? []).filter((t) => t.status === 'posted')
  const shown = (list.data ?? []).filter((t) => filter === 'all' || t.kind === filter)
  const outstanding = (loans.data ?? []).reduce((a, l) => a + l.outstanding, 0)
  return (
    <div>
      <PageHeader
        title="التحويلات"
        description="نقل مبلغ من خزينة إلى أخرى (داخل الفرع أو بين الفروع والقطاعات). لا يغيّر مجموع الأرصدة. التحويل بين المقاولات والتشطيبات يُسجَّل سلفة."
        actions={
          <Button onClick={() => setOpen(true)}>
            <Plus className="size-4" />
            تحويل جديد
          </Button>
        }
      />
      <div className="mb-5 grid grid-cols-3 gap-2 sm:gap-3">
        <StatCard icon={ArrowLeftRight} label="عدد التحويلات" value={<span className="num">{posted.length}</span>} />
        <StatCard icon={ArrowLeftRight} label="إجمالي المحوَّل" value={<Money value={posted.reduce((a, t) => a + Number(t.amount), 0)} />} tone="blue" />
        <StatCard icon={HandCoins} label="سلف غير مسددة" value={<Money value={outstanding} />} tone="sand" />
      </div>
      <TreasuryLoansCard className="mb-5" loans={loans.data ?? []} name={treasuryName} onRepay={(l) => setRepaying({ from: l.borrower_id, to: l.lender_id, amount: l.outstanding })} />
      <div className="mb-3">
        <FilterChips value={filter} onChange={setFilter} options={[{ value: 'all', label: 'الكل' }, { value: 'transfer', label: 'تحويلات' }, { value: 'loan', label: 'سلف' }, { value: 'repayment', label: 'سداد سلف' }]} />
      </div>
      <DataTable
        rows={shown}
        getKey={(t) => t.id}
        loading={list.isLoading}
        error={list.error ? errorMessage(list.error) : null}
        onRetry={() => list.refetch()}
        rowClassName={(t) => t.status === 'reversed' && 'text-faint line-through decoration-faint/50'}
        empty={<EmptyState icon={ArrowLeftRight} title="لا توجد تحويلات" action={<Button onClick={() => setOpen(true)}>تحويل جديد</Button>} />}
        columns={[
          { key: 'date', label: 'التاريخ', render: (t) => <span className="num text-muted">{formatDate(t.transfer_date)}</span> },
          {
            key: 'route',
            label: 'من ← إلى',
            render: (t) => (
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs text-muted">من</span>
                <span className="font-medium">{treasuryName(t.from_treasury_id) || t.from?.name}</span>
                <ArrowLeft className="size-3.5 text-faint" />
                <span className="text-xs text-muted">إلى</span>
                <span className="font-medium">{treasuryName(t.to_treasury_id) || t.to?.name}</span>
              </span>
            ),
          },
          { key: 'kind', label: 'النوع', hideBelow: 'sm', render: (t) => <Badge tone={kindBadges[t.kind as Kind]?.tone ?? 'neutral'}>{kindBadges[t.kind as Kind]?.label ?? t.kind}</Badge> },
          { key: 'notes', label: 'ملاحظات', hideBelow: 'md', render: (t) => <span className="text-muted">{t.notes ?? '—'}</span> },
          { key: 'amount', label: 'المبلغ', align: 'end', render: (t) => <AmountCell value={t.amount} reversed={t.status === 'reversed'} /> },
        ]}
        rowActions={(t) => (
          <>
            <Button variant="ghost" size="icon" className="size-8" aria-label="طباعة الإشعار" title="طباعة إشعار التحويل" onClick={() => openPrint('transfer', t.id)}>
              <Printer className="size-4" />
            </Button>
            {t.status === 'posted' && <ReverseButton title="إلغاء التحويل؟" message="تُعكس الحركتان (الصادر والوارد) بتاريخ اليوم." onReverse={(reason) => reverse.mutate({ id: t.id, reason })} />}
          </>
        )}
      />
      <TransferForm open={open} onClose={() => setOpen(false)} />
      <TransferForm open={repaying !== null} onClose={() => setRepaying(null)} fromId={repaying?.from} toId={repaying?.to} defaultKind="repayment" defaultAmount={repaying?.amount} />
    </div>
  )
}

export function TransferForm({ open, onClose, fromId, toId, defaultKind, defaultAmount }: { open: boolean; onClose: () => void; fromId?: string; toId?: string; defaultKind?: Kind; defaultAmount?: number }) {
  const qc = useQueryClient()
  const treasuries = useTreasuriesWithBalance()
  const [from, setFrom] = useState(fromId ?? '')
  const [to, setTo] = useState(toId ?? '')
  const [kind, setKind] = useState<Kind>(defaultKind ?? 'transfer')
  const [scope, setScope] = useState<'branch' | 'any'>('branch')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const [key, setKey] = useState(newKey)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [printId, setPrintId] = useState<string | null>(null)
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setFrom(fromId ?? '')
      setTo(toId ?? '')
      setKind(defaultKind ?? 'transfer')
      setScope(defaultKind === 'repayment' ? 'any' : 'branch')
      setAmount(defaultAmount ? String(defaultAmount) : '')
      setDate(todayISO())
      setNotes('')
      setKey(newKey())
      setErrors({})
    }
  }
  const dirty = Boolean(from || to || amount || notes)
  const list = treasuries.data ?? []
  const fromT = list.find((t) => t.id === from)
  const toT = list.find((t) => t.id === to)
  const fromBal = fromT?.balance
  // نفس الفرع: الخزينة الرئيسية وكل فروعها (مجموعة واحدة)
  const root = fromT ? (fromT.parent_id ?? fromT.id) : null
  const sameBranch = root ? list.filter((t) => t.id !== from && (t.id === root || t.parent_id === root)).map((t) => t.id!) : []
  // بين قطاعين مختلفين (مقاولات ↔ تشطيبات): سلفة دائماً، والقاعدة تفرض ذلك أيضاً
  const crossSector = Boolean(fromT && toT && fromT.domain !== 'general' && toT.domain !== 'general' && fromT.domain !== toT.domain)
  const effectiveKind: Kind = crossSector && kind === 'transfer' ? 'loan' : kind
  // السلف القائمة بين الخزينتين المختارتين (في الاتجاهين)
  const loans = useTreasuryLoans()
  const owedByTo = (loans.data ?? []).find((l) => l.borrower_id === to && l.lender_id === from)?.outstanding ?? 0
  const owedByFrom = (loans.data ?? []).find((l) => l.borrower_id === from && l.lender_id === to)?.outstanding ?? 0
  const amt = Number(amount) || 0

  const submit = async () => {
    const e: Record<string, string> = {}
    if (!from) e.from = 'اختر الخزينة المحوَّل منها'
    if (!to) e.to = 'اختر الخزينة المحوَّل إليها'
    if (from && from === to) e.to = 'لا يمكن التحويل إلى نفس الخزينة'
    if (scope === 'branch' && to && !sameBranch.includes(to)) e.to = 'الخزينة ليست من نفس الفرع'
    if (!(Number(amount) > 0)) e.amount = 'أدخل المبلغ'
    else if (effectiveKind === 'repayment' && from && to && Number(amount) > owedByFrom + 0.0005) e.amount = owedByFrom > 0 ? `باقي السلفة ${formatMoney(owedByFrom)} د.ل فقط` : 'لا توجد سلفة على الخزينة المحوَّل منها لصالح المحوَّل إليها'
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    const { data, error } = await supabase.rpc('transfer_between_treasuries', { p_key: key, p_from: from, p_to: to, p_amount: Number(amount), p_date: date, p_notes: (notes.trim() || null) as string, p_kind: effectiveKind })
    setBusy(false)
    if (error) return toast.error(errorMessage(error))
    toast.success(effectiveKind === 'loan' ? 'تم التحويل وسُجل سلفة على الخزينة المستلمة' : 'تم التحويل')
    for (const k of financeKeys) qc.invalidateQueries({ queryKey: [k] })
    setPrintId(data as string)
    onClose()
  }

  return (
    <>
      <SidePanel
        open={open}
        title={effectiveKind === 'loan' ? 'سلفة لخزينة أخرى' : effectiveKind === 'repayment' ? 'سداد سلفة بين الخزائن' : 'تحويل بين الخزائن'}
        dirty={dirty}
        onClose={onClose}
        footer={
          <>
            <Button loading={busy} onClick={submit}>
              {effectiveKind === 'loan' ? 'تحويل وتسجيل السلفة' : effectiveKind === 'repayment' ? 'سداد السلفة' : 'تحويل المبلغ'}
            </Button>
            <Button variant="secondary" onClick={async () => (await confirmDiscard(dirty)) && onClose()}>
              إلغاء
            </Button>
          </>
        }
      >
        <Section title="نوع التحويل">
          <FilterChips value={effectiveKind} onChange={setKind} options={Object.entries(kindLabels).filter(([value]) => !(crossSector && value === 'transfer')).map(([value, label]) => ({ value: value as Kind, label }))} />
          <p className="text-xs leading-6 text-muted">
            {effectiveKind === 'loan' ? 'تبقى ديناً على الخزينة المستلمة حتى تُسدَّد.' : effectiveKind === 'repayment' ? 'من الخزينة المدينة إلى الخزينة الدائنة، ولا يتجاوز الدين القائم.' : 'نقل نهائي بلا دين بين الخزينتين.'}
          </p>
          {crossSector && (
            <p role="status" className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs leading-6 text-amber-800 dark:text-amber-300">
              التحويل بين خزينة {fromT?.domain === 'contracting' ? 'مقاولات' : 'تشطيبات'} وخزينة {toT?.domain === 'contracting' ? 'مقاولات' : 'تشطيبات'} يُعتبر سلفة، ويبقى ديناً على الخزينة المستلمة حتى يُسدَّد.
            </p>
          )}
        </Section>
        {effectiveKind !== 'repayment' && (
          <Section title="نطاق التحويل">
            <FilterChips value={scope} onChange={(v) => { setScope(v); setTo('') }} options={[{ value: 'branch', label: 'داخل نفس الفرع' }, { value: 'any', label: 'إلى خزينة أخرى' }]} />
          </Section>
        )}
        <Section title="من">
          <TreasuryPicker label="الخزينة المحوَّل منها" value={from} onChange={(id) => { setFrom(id); if (scope === 'branch') setTo('') }} required error={errors.from} need={Number(amount) || undefined} />
          {fromBal !== undefined && fromBal !== null && (
            <p className="text-xs text-muted">
              الرصيد الحالي <Money value={fromBal} />
            </p>
          )}
        </Section>
        <Section title="إلى">
          <TreasuryPicker label="الخزينة المحوَّل إليها" value={to} onChange={setTo} required error={errors.to} only={scope === 'branch' && effectiveKind !== 'repayment' ? sameBranch : undefined} hint={scope === 'branch' && effectiveKind !== 'repayment' ? (from ? (sameBranch.length ? 'الخزينة الرئيسية وفروعها فقط' : 'لا توجد خزائن أخرى في هذا الفرع؛ اختر «إلى خزينة أخرى»') : 'اختر الخزينة المحوَّل منها أولاً') : undefined} />
        </Section>
        {from && to && from !== to && (owedByTo > 0 || owedByFrom > 0) && (
          <div role="status" className="rounded-lg border border-amber-300/60 bg-amber-500/10 px-4 py-3 text-sm leading-7">
            {owedByFrom > 0 && <p><b>{fromT?.name}</b> مدينة لـ <b>{toT?.name}</b> بسلفة باقيها <Money value={owedByFrom} className="font-semibold" />. {effectiveKind !== 'repayment' && <button type="button" className="font-medium text-brand-700 underline dark:text-brand-300" onClick={() => { setKind('repayment'); setAmount(String(owedByFrom)) }}>سجّله سداد سلفة</button>}</p>}
            {owedByTo > 0 && <p><b>{toT?.name}</b> مدينة لـ <b>{fromT?.name}</b> بسلفة باقيها <Money value={owedByTo} className="font-semibold" />.{effectiveKind === 'loan' ? ' هذا المبلغ يُضاف إليها.' : ''}</p>}
          </div>
        )}
        <Section title="المبلغ">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="المبلغ (د.ل)" required error={errors.amount}>
              <Input type="number" dir="ltr" step="0.001" min={0} className="h-11 text-lg font-semibold" value={amount} onChange={(e) => setAmount(e.target.value)} />
            </Field>
            <Field label="التاريخ" required>
              <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </Field>
          </div>
          <Field label="ملاحظات">
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="سبب التحويل" />
          </Field>
        </Section>
        {fromT && toT && amt > 0 && (
          <div className="rounded-lg bg-surface-2 px-4 py-3 text-sm">
            <p className="mb-2 font-semibold">بعد التحويل</p>
            <div className="grid gap-1.5">
              <div className="flex justify-between gap-3"><span>{fromT.name}</span><span className="flex items-center gap-2"><Money value={fromT.balance ?? 0} className="text-muted" /><ArrowLeft className="size-3 text-faint" /><Money value={(fromT.balance ?? 0) - amt} className="font-semibold" /></span></div>
              <div className="flex justify-between gap-3"><span>{toT.name}</span><span className="flex items-center gap-2"><Money value={toT.balance ?? 0} className="text-muted" /><ArrowLeft className="size-3 text-faint" /><Money value={(toT.balance ?? 0) + amt} className="font-semibold" /></span></div>
              {effectiveKind === 'loan' && <div className="flex justify-between gap-3 border-t border-line pt-1.5 text-amber-800 dark:text-amber-300"><span>سلفة على {toT.name} لصالح {fromT.name}</span><Money value={owedByTo + amt} className="font-semibold" /></div>}
              {effectiveKind === 'repayment' && <div className="flex justify-between gap-3 border-t border-line pt-1.5"><span>باقي السلفة بعد السداد</span><Money value={Math.max(owedByFrom - amt, 0)} className="font-semibold" /></div>}
            </div>
          </div>
        )}
      </SidePanel>
      {printId && <PrintOptions kind="transfer" id={printId} title="تم التحويل" message="هل تريد طباعة إشعار التحويل؟" onClose={() => setPrintId(null)} />}
    </>
  )
}
