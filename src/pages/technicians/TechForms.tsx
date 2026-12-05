import { EntryCard, EntryDetails, EntryLayout, EntryCard as Section } from '@/components/EntryWorkspace'
import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { SidePanel, confirmDiscard } from '@/components/SidePanel'
import { TreasuryPicker } from '@/components/TreasuryPicker'
import { TradeTakeoffEditor, blankTradeRow, itemTradeForWorker, tradeOfSpecialty, tradeLabels, tradeToWorkTakeoff, tradeUnits, workTakeoffTotal, type StoredTrade, type TradeKind, type TradeRow } from '@/pages/billing/TradeTakeoff'
import { TakeoffEditor, blankLine, fromStored, storedDims, takeoffModes, takeoffTotal, toStored, type TakeoffLine } from '@/components/TakeoffEditor'
import { ClientProjectPicker, PartyPicker, ProjectPaymentSplit, ProjectRefPicker, financeKeys, useTechnicians } from '@/components/pickers'
import { Button, Checkbox, Field, FilterChips, Input, KeyValue, Money, Select, Textarea } from '@/components/ui'
import { formatMoney, todayISO } from '@/lib/format'
import { options, paymentMethodLabels, rateUnitLabels } from '@/lib/labels'
import { newKey, projectLabel, useProjectsFinancials } from '@/lib/queries'
import { errorMessage, supabase, type Enums } from '@/lib/supabase'
import { PrintOptions } from '../receipts/ReceiptForm'
import { useTechnicianProjects } from '../payments/settlementData'
import { useTechnicianBalance } from './techData'

const refresh = (qc: ReturnType<typeof useQueryClient>) => {
  for (const k of financeKeys) qc.invalidateQueries({ queryKey: [k] })
}

// ───────────── تسجيل عمل ومستحق (مستحق، بلا حركة خزينة) ─────────────
// direct: قيمة العمل تُكتب مباشرة (مقطوعية) كما في فاتورة المشتريات، ويمكن التبديل إلى كمية × سعر
export function WorkForm({ phaseId, open, onClose, technicianId, projectId, itemId, direct }: { phaseId?: string; open: boolean; onClose: () => void; technicianId?: string; projectId?: string; itemId?: string; direct?: boolean }) {
  const qc = useQueryClient()
  const techs = useTechnicians()
  const blank = () => ({
    technician_id: technicianId ?? '',
    project_id: projectId ?? '',
    phase_id: phaseId === 'unassigned' ? '' : phaseId ?? '',
    item_id: itemId ?? '',
    date: todayISO(),
    rate_unit: '' as Enums<'rate_unit'> | '',
    quantity: '',
    rate: '',
    description: '',
    takeoff: [] as TakeoffLine[],
    takeoff_mode: 'area',
    trade: '' as TradeKind | '',
    trade_rows: [] as TradeRow[],
    follow_item: false,
    pricing: (direct ? 'direct' : 'rate') as 'direct' | 'rate',
    value: '',
  })
  const [f, setF] = useState(blank)
  const [key, setKey] = useState(newKey)
  const [dirty, setDirty] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [rateHint, setRateHint] = useState('')

  useEffect(() => {
    if (!open) return
    setF(blank())
    setKey(newKey())
    setDirty(false)
    setErrors({})
    setRateHint('')
  }, [open, technicianId, projectId, itemId]) // eslint-disable-line react-hooks/exhaustive-deps

  // السعر الافتراضي: من تعيين الفني على البند، وإلا من السعر الافتراضي للفني
  const assignment = useQuery({
    queryKey: ['assignment', f.item_id, f.technician_id],
    enabled: Boolean(f.item_id && f.technician_id),
    queryFn: async () => {
      const { data, error } = await supabase.from('project_item_assignments').select('*').eq('project_item_id', f.item_id).eq('technician_id', f.technician_id).maybeSingle()
      if (error) throw error
      return data
    },
  })
  useEffect(() => {
    if (!open || !f.technician_id) return
    const a = assignment.data
    const t = (techs.data ?? []).find((x) => x.id === f.technician_id)
    if (a && a.agreed_rate !== null) {
      setF((p) => ({ ...p, rate: String(a.agreed_rate), rate_unit: a.rate_unit ?? p.rate_unit }))
      setRateHint('السعر من تعيين الفني على هذا البند')
    } else if (t?.default_rate) {
      setF((p) => ({ ...p, rate: p.rate || String(t.default_rate), rate_unit: p.rate_unit || (t.default_rate_unit ?? '') }))
      setRateHint('السعر الافتراضي للفني')
    }
  }, [assignment.data, f.technician_id, techs.data, open])

  const set = (patch: Partial<typeof f>) => {
    setF((p) => ({ ...p, ...patch }))
    setDirty(true)
    setErrors({})
  }
  // حصر البند المختار: يُنسخ للفني ثم تُعدَّل الأعداد أو المعاملات حسب ما أنجزه وحسب اتفاقه
  const itemTakeoff = useQuery({
    queryKey: ['project_items', 'takeoff', f.item_id],
    enabled: Boolean(open && f.item_id),
    queryFn: async () => {
      const { data, error } = await supabase.from('project_items').select('takeoff, trade_takeoffs, cubic_factor, name, quantity').eq('id', f.item_id).single()
      if (error) throw error
      return data
    },
  })
  const itemLines = Array.isArray(itemTakeoff.data?.takeoff) ? itemTakeoff.data.takeoff : []
  // نوع الحصر يحدده تخصص الفني: الحداد ← حصر الحداد، النجار ← حصر النجار، وغيرهما ← الحصر العام
  const techTypes = useQuery({
    queryKey: ['technician_types'],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.from('technician_types').select('id, name')
      if (error) throw error
      return data
    },
  })
  const techTypeId = (techs.data ?? []).find((t) => t.id === f.technician_id)?.technician_type_id
  const techTypeName = (techTypes.data ?? []).find((t) => t.id === techTypeId)?.name ?? ''
  const techTrade = tradeOfSpecialty(techTypeName)
  // حصر الفني جزء من البند: حصر مرحلته في البند × معامل هذا العامل على البند (من تعيينه)
  const itemTrade = techTrade ? ((itemTakeoff.data?.trade_takeoffs ?? {}) as Partial<Record<TradeKind, StoredTrade>>)[techTrade] : undefined
  const workerFactor = assignment.data?.worker_factor ?? null
  const loadItemTrade = () => itemTradeForWorker(itemTrade, workerFactor)
  const tradeSourceKey = `${techTrade}:${f.item_id}:${itemTrade ? itemTrade.rows.length : 0}:${workerFactor ?? 1}`
  useEffect(() => {
    if (!open) return
    const fromItem = itemTradeForWorker(itemTrade, workerFactor)
    setF((p) => ({ ...p, trade: techTrade, trade_rows: techTrade ? (fromItem.length ? fromItem : [blankTradeRow()]) : [], takeoff: techTrade ? [] : p.takeoff }))
  }, [tradeSourceKey, open]) // eslint-disable-line react-hooks/exhaustive-deps
  const copyItemTakeoff = () => {
    const dims = storedDims(itemTakeoff.data?.takeoff)
    const cubic = Number(itemTakeoff.data?.cubic_factor ?? 1)
    const mode = takeoffModes.find((m) => m.dims.length === dims.length)?.key ?? 'area'
    // معامل التكعيب العام للبند يُدمج في معامل كل سطر حتى يطابق المجموع كمية البند
    const lines = fromStored(itemTakeoff.data?.takeoff).map((l) => ({ ...l, factor: String(Math.round(Number(l.factor || 1) * cubic * 1e6) / 1e6) }))
    set({ takeoff: lines, takeoff_mode: mode })
  }
  // حصر الفني: الكمية المنجزة = مجموع أسطر الحصر (يتحقق الخادم من نفس المعادلة)
  const takeoffDims = takeoffModes.find((m) => m.key === f.takeoff_mode)?.dims ?? []
  // مرتبط بكمية البند: كمية الفني = كمية البند النهائية، وتتحدث تلقائياً عند تغيّر البند
  const follow = f.follow_item && Boolean(f.item_id)
  const itemQty = Number(itemTakeoff.data?.quantity ?? 0)
  // حصر الحداد/النجار: نفس حسبة الزبون، ومعامل كل سطر يخص هذا العامل
  const tradeLines = !follow && f.trade ? tradeToWorkTakeoff(f.trade, f.trade_rows) : null
  const hasTakeoff = !follow && (f.trade ? f.trade_rows.length > 0 : f.takeoff.length > 0)
  const takeoffQty = !hasTakeoff ? null : tradeLines ? workTakeoffTotal(tradeLines) : takeoffTotal(f.takeoff, takeoffDims)
  const isDirect = f.pricing === 'direct'
  const quantity = isDirect ? 1 : follow ? itemQty : hasTakeoff ? (takeoffQty ?? 0) : Number(f.quantity) || 0
  const amount = isDirect ? Math.round((Number(f.value) || 0) * 1000) / 1000 : Math.round(quantity * (Number(f.rate) || 0) * 1000) / 1000

  const submit = async () => {
    const e: Record<string, string> = {}
    if (!f.technician_id) e.technician = 'اختر الفني'
    if (!f.project_id) e.project = 'المشروع مطلوب'
    if (isDirect) {
      if (!(Number(f.value) > 0)) e.value = 'أدخل قيمة العمل'
    } else {
    if (!f.rate_unit) e.rate_unit = 'اختر طريقة الحساب'
    if (hasTakeoff && takeoffQty === null) e.takeoff = 'أكمل العدد والأبعاد في كل سطر حصر'
    else if (!(quantity > 0)) e[hasTakeoff ? 'takeoff' : 'quantity'] = hasTakeoff ? 'مجموع الحصر بعد الخصومات يجب أن يكون موجباً' : 'أدخل الكمية المنجزة'
    if (f.rate === '' || Number(f.rate) < 0) e.rate = 'أدخل السعر'
    }
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    const { error } = await supabase.rpc('record_technician_work', {
      p_key: key,
      p_technician_id: f.technician_id,
      p_project_id: f.project_id,
      p_date: f.date,
      p_rate_unit: isDirect ? 'lump_sum' : (f.rate_unit as Enums<'rate_unit'>),
      p_quantity: quantity,
      p_takeoff: hasTakeoff && !isDirect ? (tradeLines ?? toStored(f.takeoff, takeoffDims)) : [],
      p_rate: isDirect ? amount : Number(f.rate),
      p_phase_id: (f.phase_id || null) as string,
      p_item_id: (f.item_id || null) as string,
      p_description: (f.description.trim() || null) as string,
      // يُرسل فقط عند الربط، فيبقى التسجيل العادي متوافقاً
      ...(follow && !isDirect ? { p_follow_item: true } : {}),
    })
    setBusy(false)
    if (error) return toast.error(errorMessage(error))
    toast.success(`تم تسجيل المستحق: ${formatMoney(amount)} د.ل مستحقة للفني`)
    refresh(qc)
    onClose()
  }

  return (
    <SidePanel
        workspace
      open={open}
      size="lg"
      title="تسجيل عمل ومستحق"
      description="سجل الأعمال والمستحقات هو مصدر مستحق الفني ويدخل تكلفة المشروع. لا تتحرك أي خزينة."
      dirty={dirty}
      onClose={onClose}
      footer={
        <>
          <Button loading={busy} onClick={submit}>
            حفظ العمل والمستحق
          </Button>
          <Button variant="secondary" onClick={async () => (await confirmDiscard(dirty)) && onClose()}>
            إلغاء
          </Button>
        </>
      }
    >
      <EntryLayout summary={<div className="space-y-3">
        <p className="font-semibold">{(techs.data ?? []).find((t) => t.id === f.technician_id)?.name ?? 'اختر الفني'}</p>
        {isDirect ? <KeyValue label="طريقة الحساب">قيمة مباشرة (مقطوعية)</KeyValue> : <>
        <KeyValue label="الكمية المنجزة">{quantity}</KeyValue>
        <KeyValue label="السعر"><Money value={Number(f.rate) || 0} /></KeyValue></>}
        <div className="border-t border-line pt-4"><span className="text-sm text-muted">المستحق للفني</span><Money value={amount} className="mt-2 block text-2xl font-semibold" /></div>
        <p className="text-xs leading-6 text-muted">تسجيل المستحق لا يصرف مبلغًا من الخزينة. السداد له عملية مستقلة.</p>
      </div>}>
      <Section title="الفني والعمل">
        <PartyPicker table="technicians" value={f.technician_id} onChange={(id) => set({ technician_id: id, rate: '', rate_unit: '' })} error={errors.technician} disabled={Boolean(technicianId)} />
        <ProjectRefPicker projectId={f.project_id} phaseId={f.phase_id} itemId={f.item_id} optionalProject={false} fixedProject={Boolean(projectId)} error={errors.project} onChange={(v) => set({ project_id: v.projectId, phase_id: v.phaseId, item_id: v.itemId })} />
        <Field label="وصف العمل">
          <Textarea value={f.description} onChange={(e) => set({ description: e.target.value })} placeholder="مثال: تركيب بلاط الدور الأول" />
        </Field>
      </Section>
      <Section title="قيمة العمل">
        <FilterChips value={f.pricing} onChange={(v) => set({ pricing: v })} options={[{ value: 'direct', label: 'قيمة مباشرة' }, { value: 'rate', label: 'كمية × سعر' }]} />
        {isDirect ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="تاريخ العمل" required>
              <Input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
            </Field>
            <Field label="قيمة العمل (د.ل)" required error={errors.value} hint="تُسجل مقطوعية: المبلغ كما اتُّفق عليه مع الفني">
              <Input type="number" dir="ltr" step="0.001" min={0} inputMode="decimal" className="h-11 text-lg font-semibold" value={f.value} onChange={(e) => set({ value: e.target.value })} />
            </Field>
          </div>
        ) : <>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="تاريخ العمل" required>
            <Input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
          <Field label="طريقة الحساب" required error={errors.rate_unit}>
            <Select value={f.rate_unit} onChange={(e) => set({ rate_unit: e.target.value as Enums<'rate_unit'> })}>
              <option value="">— اختر —</option>
              {options(rateUnitLabels).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="الكمية المنجزة" required error={errors.quantity} hint={follow ? 'من كمية البند وتتحدث معها' : hasTakeoff ? 'محسوبة من حصر الفني أدناه' : 'أيام، ساعات، أمتار، قطع…'}>
            <Input type="number" dir="ltr" step="0.001" min={0} value={follow ? itemQty : hasTakeoff ? (takeoffQty ?? '') : f.quantity} disabled={follow || hasTakeoff} onChange={(e) => set({ quantity: e.target.value })} />
          </Field>
          <Field label="السعر (د.ل)" required error={errors.rate} hint={rateHint}>
            <Input type="number" dir="ltr" step="0.001" min={0} value={f.rate} onChange={(e) => set({ rate: e.target.value })} />
          </Field>
        </div>
        {f.item_id && (
          <div className="rounded-lg border border-line px-4 py-3">
            <Checkbox label="كمية الفني = كمية البند (تتحدث تلقائياً إذا تغيّر البند)" checked={f.follow_item} onChange={(v) => set({ follow_item: v })} />
            {follow && <p className="mt-2 text-xs leading-6 text-muted">عند تعديل كمية البند أو حصره أو معامل تكعيبه، يُلغى سجل الفني بسبب مكتوب ويُسجَّل بالكمية الجديدة بنفس السعر، فيتغير مستحقه فوراً. تعديل العمل يدوياً لاحقاً يفك الربط.</p>}
          </div>
        )}
        <div className="rounded-lg bg-surface-2 px-4 py-2">
          <KeyValue label="المستحق للفني">
            <Money value={amount} className="text-base font-semibold" />
          </KeyValue>
        </div>
        </>}
      </Section>
      {!isDirect && <Section title="حصر الفني (اختياري)" description="قِس ما أنجزه الفني فعلاً سطراً سطراً (غرفة، حائط، سقف…). كل سطر = العدد × الأبعاد × معامل الفني لهذا العنصر، وعلّم «خصم» للفتحات. المجموع يصبح الكمية المنجزة ويُطبع في فاتورة الفني.">
        {follow ? <p className="text-sm text-muted">مرتبط بكمية البند: يُطبع حصر البند نفسه في فاتورة الفني.</p> : <>
        {itemLines.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
            <span>للبند «{itemTakeoff.data?.name}» حصر من {itemLines.length} أسطر. انسخه ثم عدّل العدد أو معامل الفني إن اختلف.</span>
            <Button variant="secondary" size="sm" onClick={copyItemTakeoff}>{hasTakeoff ? 'استبدال بحصر البند' : 'نسخ حصر البند'}</Button>
          </div>
        )}
        {f.trade ? (
          <>
            <p className="text-sm font-medium">{tradeLabels[f.trade]} <span className="font-normal text-muted">· حسب تخصص الفني ({techTypeName})</span></p>
            {!f.item_id ? (
              <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">حصر الفني جزء من البند: اختر البند أعلاه ليُحمَّل {tradeLabels[f.trade]} الخاص به.</p>
            ) : itemTrade?.rows.length ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                <span>من {tradeLabels[f.trade]} في البند «{itemTakeoff.data?.name}»{workerFactor != null && Number(workerFactor) !== 1 ? ` × معامل العامل ${workerFactor}` : ''}. عدّل العدد إن أنجز جزءاً فقط.</span>
                <Button variant="secondary" size="sm" onClick={() => set({ trade_rows: loadItemTrade() })}>إعادة تحميل حصر البند</Button>
              </div>
            ) : (
              <p className="text-sm text-muted">لا يوجد {tradeLabels[f.trade]} في البند «{itemTakeoff.data?.name ?? ''}». أضفه من تعديل البند، أو اكتبه هنا لهذا العامل.</p>
            )}
            <TradeTakeoffEditor kind={f.trade} rows={f.trade_rows} onChange={(trade_rows) => set({ trade_rows })} />
            <p className="text-xs leading-6 text-muted">الكمية المنجزة = {f.trade === 'rebar' ? 'الوزن بالطن' : 'المسطح بالمتر المربع'} ({tradeUnits[f.trade]})، والسعر لكل {tradeUnits[f.trade]}. المعامل يخص هذا العامل وقد يختلف عن معامل الزبون.</p>
            {errors.takeoff && <p role="alert" className="text-xs text-red-600">{errors.takeoff}</p>}
          </>
        ) : hasTakeoff ? (
          <>
            <Field label="نوع الحصر">
              <Select value={f.takeoff_mode} onChange={(e) => set({ takeoff_mode: e.target.value })}>
                {takeoffModes.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
              </Select>
            </Field>
            <TakeoffEditor lines={f.takeoff} dims={takeoffDims} error={errors.takeoff} onChange={(takeoff) => set({ takeoff })} />
          </>
        ) : (
          <Button variant="secondary" size="sm" onClick={() => set({ takeoff: [blankLine()], takeoff_mode: f.rate_unit === 'piece' || f.rate_unit === 'day' || f.rate_unit === 'hour' ? 'count' : 'area' })}>بدء حصر الفني بدل الكمية المباشرة</Button>
        )}
        </>}
      </Section>}
      </EntryLayout>
    </SidePanel>
  )
}

// ───────────── صرف دفعة لفني / استلام مبلغ من فني ─────────────
export function TechCashForm({ open, onClose, technicianId, projectId, direction, treasuryId, defaultAmount }: { open: boolean; onClose: () => void; technicianId?: string; projectId?: string; direction: 'pay' | 'receive'; treasuryId?: string; defaultAmount?: number }) {
  const qc = useQueryClient()
  const projects = useProjectsFinancials()
  const blank = () => ({ technician_id: technicianId ?? '', project_id: projectId ?? '', amount: defaultAmount ? String(defaultAmount) : '', date: todayISO(), method: 'cash' as Enums<'payment_method'>, treasury_id: treasuryId ?? '', notes: '' })
  const [f, setF] = useState(blank)
  const [key, setKey] = useState(newKey)
  const [dirty, setDirty] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [printId, setPrintId] = useState<string | null>(null)
  const bal = useTechnicianBalance(f.technician_id || undefined)
  const due = Number(bal.data?.[0]?.balance_due ?? 0)
  const project = (projects.data ?? []).find((p) => p.id === f.project_id)
  const onProject = useTechnicianProjects({ technicianId: f.technician_id || undefined, projectId: f.project_id || undefined }, Boolean(f.technician_id && f.project_id))
  const projectDue = Number(onProject.data?.[0]?.balance_due ?? 0)
  const pay = direction === 'pay'

  useEffect(() => {
    if (!open) return
    setF(blank())
    setKey(newKey())
    setDirty(false)
    setErrors({})
  }, [open, technicianId, projectId, treasuryId, defaultAmount]) // eslint-disable-line react-hooks/exhaustive-deps

  const set = (patch: Partial<typeof f>) => {
    setF((p) => ({ ...p, ...patch }))
    setDirty(true)
    setErrors({})
  }

  const submit = async () => {
    const e: Record<string, string> = {}
    if (!f.technician_id) e.technician = 'اختر الفني'
    if (!(Number(f.amount) > 0)) e.amount = 'أدخل المبلغ'
    if (!f.treasury_id) e.treasury = 'اختر الخزينة'
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    const res = pay
      ? await supabase.rpc('pay_technician', {
          p_key: key,
          p_technician_id: f.technician_id,
          p_treasury_id: f.treasury_id,
          p_amount: Number(f.amount),
          p_date: f.date,
          p_context_project_id: (f.project_id || null) as string,
          p_method: f.method,
          p_notes: (f.notes.trim() || null) as string,
        })
      : await supabase.rpc('receive_from_technician', {
          p_key: key,
          p_technician_id: f.technician_id,
          p_treasury_id: f.treasury_id,
          p_amount: Number(f.amount),
          p_date: f.date,
          p_method: f.method,
          p_notes: (f.notes.trim() || null) as string,
        })
    setBusy(false)
    if (res.error) return toast.error(errorMessage(res.error))
    toast.success(pay ? 'تم صرف الدفعة للفني' : 'تم استلام المبلغ من الفني')
    refresh(qc)
    setPrintId(res.data as string)
    onClose()
  }

  return (
    <>
      <SidePanel
        workspace
        open={open}
        title={pay ? 'صرف دفعة لفني' : 'استلام مبلغ من فني'}
        description={pay ? `اختر العميل ثم المشروع الذي تُصرف له الدفعة: تُسدد مستحقات الفني فيه أولاً والزيادة دفعة على الحساب لنفس المشروع.${project ? ` (${projectLabel(project)})` : ''}` : 'إرجاع زائد أو وديعة من الفني: تُضاف للخزينة وتزيد مستحقه'}
        dirty={dirty}
        onClose={onClose}
        footer={
          <>
            <Button loading={busy} onClick={submit}>
              {pay ? 'صرف' : 'استلام'}
            </Button>
            <Button variant="secondary" onClick={async () => (await confirmDiscard(dirty)) && onClose()}>
              إلغاء
            </Button>
          </>
        }
      >
        <EntryLayout summary={<div className="space-y-3">
          <KeyValue label={due >= 0 ? 'المستحق للفني حالياً' : 'مقدم عند الفني'}><Money value={Math.abs(due)} /></KeyValue>
          <KeyValue label="قيمة الحركة"><Money value={Number(f.amount) || 0} /></KeyValue>
          <KeyValue label="الرصيد بعد الحركة"><Money value={pay ? due - (Number(f.amount) || 0) : due + (Number(f.amount) || 0)} /></KeyValue>
          <p className="text-xs leading-6 text-muted">الرصيد الموجب مستحق للفني، والسالب مبلغ مقدم عنده.</p>
        </div>}>
        <EntryCard title="الفني وبيانات الدفعة">
        <PartyPicker table="technicians" value={f.technician_id} onChange={(id) => set({ technician_id: id })} error={errors.technician} disabled={Boolean(technicianId)} />
        {f.technician_id && (
          <div className="rounded-lg bg-surface-2 px-4 py-2 text-sm">
            <KeyValue label={due >= 0 ? 'المستحق للفني حالياً' : 'مقدم عند الفني'}>
              <Money value={Math.abs(due)} className="font-semibold" />
            </KeyValue>
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="المبلغ (د.ل)" required error={errors.amount}>
            <Input type="number" dir="ltr" step="0.001" min={0} className="h-11 text-lg font-semibold" value={f.amount} onChange={(e) => set({ amount: e.target.value })} />
          </Field>
          <Field label="التاريخ" required>
            <Input type="date" value={f.date} onChange={(e) => set({ date: e.target.value })} />
          </Field>
          <Field label="طريقة الدفع">
            <Select value={f.method} onChange={(e) => set({ method: e.target.value as Enums<'payment_method'> })}>
              {options(paymentMethodLabels).map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {pay && (
          <>
            <ClientProjectPicker projectId={f.project_id} disabled={Boolean(projectId)} generalLabel="بدون مشروع: على حساب الفني العام" onChange={(id) => set({ project_id: id, treasury_id: '' })} />
            {f.technician_id && f.project_id && <ProjectPaymentSplit due={projectDue} amount={Number(f.amount) || 0} party="الفني" />}
          </>
        )}
        <TreasuryPicker label={pay ? 'الخزينة المخصوم منها' : 'الخزينة المستلمة'} value={f.treasury_id} onChange={(id) => set({ treasury_id: id })} domain={pay ? (project?.project_type ?? null) : null} required error={errors.treasury} need={pay ? Number(f.amount) || undefined : undefined} />
        </EntryCard>
        <EntryDetails title="ملاحظات إضافية (اختياري)">
        <Field label="ملاحظات">
          <Textarea value={f.notes} onChange={(e) => set({ notes: e.target.value })} />
        </Field>
        </EntryDetails>
        </EntryLayout>
      </SidePanel>
      {printId && <PrintOptions kind={pay ? 'technician-payment' : 'technician-receipt'} id={printId} title={pay ? 'تم صرف الدفعة' : 'تم الاستلام'} message="هل تريد طباعة السند الآن؟" onClose={() => setPrintId(null)} />}
    </>
  )
}
