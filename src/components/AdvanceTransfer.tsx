import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeftRight } from 'lucide-react'
import { toast } from 'sonner'
import { DataTable } from '@/components/DataTable'
import { SidePanel, confirmDiscard } from '@/components/SidePanel'
import { AmountCell, ReverseButton, financeKeys, useRpc } from '@/components/pickers'
import { Badge, Button, EmptyState, Field, Input, Money, Select, Textarea } from '@/components/ui'
import { formatDate, formatMoney, todayISO } from '@/lib/format'
import { byProjectLabel, newKey, projectLabel, useProjectsFinancials } from '@/lib/queries'
import { errorMessage, supabase } from '@/lib/supabase'
import { useSupplierProjects, useTechnicianProjects } from '@/pages/payments/settlementData'

export type PartyKind = 'supplier' | 'technician'

/** المقدم المتاح للطرف في كل مشروع (ما دفعناه له زيادة على مستحقه فيه) */
export function usePartyAdvances(kind: PartyKind, partyId: string, enabled = true) {
  const sup = useSupplierProjects({ supplierId: partyId }, enabled && kind === 'supplier')
  const tech = useTechnicianProjects({ technicianId: partyId }, enabled && kind === 'technician')
  const rows =
    kind === 'supplier'
      ? (sup.data ?? []).map((r) => ({ projectId: r.project_id, available: Math.min(Number(r.unallocated_advance ?? 0), -Number(r.balance_due ?? 0)) }))
      : (tech.data ?? []).map((r) => ({ projectId: r.project_id, available: -Number(r.balance_due ?? 0) }))
  return { rows: rows.filter((r): r is { projectId: string; available: number } => Boolean(r.projectId) && r.available > 0.0005), isLoading: kind === 'supplier' ? sup.isLoading : tech.isLoading }
}

// ترحيل مقدم مورد أو فني من مشروع إلى مشروع آخر (ولو لعميل آخر). لا تتحرك أي خزينة.
export function AdvanceTransferForm({ open, onClose, kind, partyId, partyName, fromProjectId }: { open: boolean; onClose: () => void; kind: PartyKind; partyId: string; partyName?: string; fromProjectId?: string }) {
  const qc = useQueryClient()
  const projects = useProjectsFinancials()
  const advances = usePartyAdvances(kind, partyId, open)
  const [from, setFrom] = useState(fromProjectId ?? '')
  const [to, setTo] = useState('')
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayISO())
  const [notes, setNotes] = useState('')
  const [key, setKey] = useState(newKey)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [prevOpen, setPrevOpen] = useState(open)
  if (open !== prevOpen) {
    setPrevOpen(open)
    if (open) {
      setFrom(fromProjectId ?? '')
      setTo('')
      setAmount('')
      setDate(todayISO())
      setNotes('')
      setKey(newKey())
      setErrors({})
    }
  }
  const all = projects.data ?? []
  const source = all.find((p) => p.id === from)
  const available = advances.rows.find((r) => r.projectId === from)?.available ?? 0
  const targets = byProjectLabel(all.filter((p) => p.id !== from && (!source || p.project_type === source.project_type)))
  const dirty = Boolean(to || amount || notes || (from && from !== fromProjectId))

  const submit = async () => {
    const e: Record<string, string> = {}
    if (!from) e.from = 'اختر المشروع الذي فيه المقدم'
    if (!to) e.to = 'اختر المشروع المرحَّل إليه'
    const a = Number(amount)
    if (!(a > 0)) e.amount = 'أدخل المبلغ'
    else if (a > available + 0.0005) e.amount = `المتاح ${formatMoney(available)} د.ل فقط`
    setErrors(e)
    if (Object.keys(e).length) return
    setBusy(true)
    const { error } = await supabase.rpc('transfer_party_advance', { p_key: key, p_party_kind: kind, p_party_id: partyId, p_from_project_id: from, p_to_project_id: to, p_amount: a, p_date: date, p_notes: (notes.trim() || null) as string })
    setBusy(false)
    if (error) return toast.error(errorMessage(error))
    toast.success(`تم ترحيل ${formatMoney(a)} د.ل إلى المشروع الجديد`)
    for (const k of [...financeKeys, 'advance_transfers']) qc.invalidateQueries({ queryKey: [k] })
    onClose()
  }

  return (
    <SidePanel
      open={open}
      title={kind === 'supplier' ? 'ترحيل مقدم مورد بين العملاء' : 'ترحيل مقدم فني بين العملاء'}
      description={`${partyName ? `${partyName} · ` : ''}ينقل ما دُفع مقدماً على مشروع إلى مشروع آخر من نفس القطاع، ولو لعميل آخر. لا تتحرك أي خزينة.`}
      dirty={dirty}
      onClose={onClose}
      footer={
        <>
          <Button loading={busy} onClick={submit}>ترحيل المقدم</Button>
          <Button variant="secondary" onClick={async () => (await confirmDiscard(dirty)) && onClose()}>إلغاء</Button>
        </>
      }
    >
      <Field label="من مشروع (فيه المقدم)" required error={errors.from} hint={advances.isLoading ? 'جارٍ التحميل…' : !advances.rows.length ? 'لا يوجد مقدم لهذا الطرف في أي مشروع' : undefined}>
        <Select value={from} onChange={(e) => { setFrom(e.target.value); setTo(''); setErrors({}) }}>
          <option value="">— اختر —</option>
          {advances.rows.map((r) => {
            const p = all.find((x) => x.id === r.projectId)
            return <option key={r.projectId} value={r.projectId}>{p ? projectLabel(p) : r.projectId} — مقدم {formatMoney(r.available)} د.ل</option>
          })}
        </Select>
      </Field>
      {from && <div className="rounded-lg bg-surface-2 px-4 py-2 text-sm">المقدم المتاح للترحيل: <Money value={available} className="font-semibold" /></div>}
      <Field label="إلى مشروع" required error={errors.to} hint={source ? `مشاريع ${source.project_type === 'finishing' ? 'التشطيبات' : 'المقاولات'} فقط؛ المقدم يغطي فواتير المشروع الجديد من الأقدم والباقي يبقى مقدماً فيه` : undefined}>
        <Select value={to} disabled={!from} onChange={(e) => setTo(e.target.value)}>
          <option value="">— اختر —</option>
          {targets.map((p) => <option key={p.id} value={p.id}>{projectLabel(p)}</option>)}
        </Select>
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="المبلغ (د.ل)" required error={errors.amount}>
          <div className="flex gap-2">
            <Input type="number" dir="ltr" step="0.001" min={0} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            {available > 0 && <Button variant="secondary" size="sm" className="h-10 shrink-0" onClick={() => setAmount(String(Math.round(available * 1000) / 1000))}>الكل</Button>}
          </div>
        </Field>
        <Field label="التاريخ" required>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <Field label="ملاحظات">
        <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="سبب الترحيل" />
      </Field>
    </SidePanel>
  )
}

export function AdvanceTransfersTable({ kind, partyId }: { kind: PartyKind; partyId: string }) {
  const list = useQuery({
    queryKey: ['advance_transfers', kind, partyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('advance_transfers')
        .select('*')
        .eq(kind === 'supplier' ? 'supplier_id' : 'technician_id', partyId)
        .order('transfer_date', { ascending: false })
        .order('created_at', { ascending: false })
      if (error) throw error
      return data
    },
  })
  const projects = useProjectsFinancials()
  const name = (id: string) => {
    const p = (projects.data ?? []).find((x) => x.id === id)
    return p ? projectLabel(p) : '—'
  }
  const reverse = useRpc((a: { id: string; reason: string }) => supabase.rpc('reverse_advance_transfer', { p_transfer_id: a.id, p_reason: a.reason }), { success: 'تم إلغاء الترحيل', invalidate: [...financeKeys, 'advance_transfers'] })
  return (
    <DataTable
      rows={list.data}
      getKey={(r) => r.id}
      loading={list.isLoading}
      error={list.error ? errorMessage(list.error) : null}
      onRetry={() => list.refetch()}
      rowClassName={(r) => r.status === 'reversed' && 'text-faint line-through decoration-faint/50'}
      empty={<EmptyState icon={ArrowLeftRight} title="لا ترحيلات مقدم" />}
      columns={[
        { key: 'date', label: 'التاريخ', render: (r) => <span className="num text-muted">{formatDate(r.transfer_date)}</span> },
        { key: 'route', label: 'من ← إلى', render: (r) => <span className="flex flex-wrap items-center gap-1.5"><span>{name(r.from_project_id)}</span><ArrowLeftRight className="size-3.5 text-faint" /><span className="font-medium">{name(r.to_project_id)}</span></span> },
        { key: 'notes', label: 'ملاحظات', hideBelow: 'md', render: (r) => (r.status === 'reversed' ? <Badge tone="red">ملغى: {r.reversal_reason}</Badge> : <span className="text-muted">{r.notes ?? '—'}</span>) },
        { key: 'amount', label: 'المبلغ', align: 'end', render: (r) => <AmountCell value={r.amount} reversed={r.status === 'reversed'} /> },
      ]}
      rowActions={(r) => r.status === 'posted' && <ReverseButton title="إلغاء ترحيل المقدم؟" message={kind === 'supplier' ? 'يعود المقدم إلى المشروع الأصلي، وتعود فواتير المشروع الجديد التي غطاها غير مسددة بقدره.' : 'يعود المقدم إلى المشروع الأصلي.'} onReverse={(reason) => reverse.mutate({ id: r.id, reason })} />}
    />
  )
}
