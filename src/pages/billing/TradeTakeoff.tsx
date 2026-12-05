import { Plus, Trash2 } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { formatMoney } from '@/lib/format'
import { newKey } from '@/lib/queries'

// حصر الحداد والنجار لبند فاتورة المقاولات.
// الحداد: وزن الحديد = العدد × الطول (م) × القطر² ÷ 162 × المعامل (كجم)، والكمية بالطن.
// النجار: مسطح الشدة الخشبية = العدد × الطول × العرض × المعامل (م²).
// المعامل (افتراضياً 1) يختلف أحياناً من عامل لآخر، ونفس المحرر يُستخدم لحصر الزبون وحصر الفني.
export type TradeKind = 'rebar' | 'formwork'
export type TradeRow = { id: string; label: string; diameter: string; count: string; length: string; width: string; factor: string }
export type StoredTradeRow = { label?: string; diameter?: number; count: number; length: number; width?: number; factor?: number; quantity: number }
export type StoredTrade = { kind: TradeKind; rows: StoredTradeRow[]; total_kg?: number }

export const tradeLabels: Record<TradeKind, string> = { rebar: 'حصر الحداد', formwork: 'حصر النجار' }
export const tradeUnits: Record<TradeKind, string> = { rebar: 'طن', formwork: 'م²' }
export const rebarDiameters = [6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32]

export const blankTradeRow = (): TradeRow => ({ id: newKey(), label: '', diameter: '12', count: '', length: '', width: '', factor: '1' })

const r3 = (n: number) => Math.round(n * 1000) / 1000
const n = (v: string) => (v.trim() === '' ? NaN : Number(v))

/** كمية السطر: كجم للحداد، م² للنجار. null إن كان السطر ناقصاً */
export function tradeRowQuantity(kind: TradeKind, r: TradeRow) {
  const f = r.factor.trim() === '' ? 1 : Number(r.factor)
  const q = (kind === 'rebar' ? (n(r.count) * n(r.length) * n(r.diameter) ** 2) / 162 : n(r.count) * n(r.length) * n(r.width)) * f
  return Number.isFinite(q) && q > 0 ? r3(q) : null
}

/** كمية البند: طن للحداد، م² للنجار. null عند وجود سطر ناقص أو عدم وجود أسطر */
export function tradeTotal(kind: TradeKind, rows: TradeRow[]) {
  if (!rows.length) return null
  let total = 0
  for (const r of rows) {
    const q = tradeRowQuantity(kind, r)
    if (q === null) return null
    total += q
  }
  return kind === 'rebar' ? r3(total / 1000) : r3(total)
}

export function toStoredTrade(kind: TradeKind, rows: TradeRow[]): StoredTrade {
  const stored = rows.map((r) => {
    const row: StoredTradeRow = { count: Number(r.count), length: Number(r.length), quantity: tradeRowQuantity(kind, r) ?? 0 }
    if (r.label.trim()) row.label = r.label.trim()
    if (kind === 'rebar') row.diameter = Number(r.diameter)
    else row.width = Number(r.width)
    if (r.factor.trim() !== '' && Number(r.factor) !== 1) row.factor = Number(r.factor)
    return row
  })
  return { kind, rows: stored, ...(kind === 'rebar' ? { total_kg: r3(stored.reduce((a, r) => a + r.quantity, 0)) } : {}) }
}

export function TradeTakeoffEditor({ kind, rows, onChange }: { kind: TradeKind; rows: TradeRow[]; onChange: (rows: TradeRow[]) => void }) {
  const update = (id: string, patch: Partial<TradeRow>) => onChange(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  const rebar = kind === 'rebar'
  const cols = `minmax(7rem,2fr) ${rebar ? '5rem' : ''} 4.5rem 5.5rem ${rebar ? '' : '5.5rem'} 4.5rem 6rem 2.5rem`
  const kg = rebar ? rows.reduce((a, r) => a + (tradeRowQuantity(kind, r) ?? 0), 0) : 0
  const total = tradeTotal(kind, rows)
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto rounded-lg border border-line bg-surface">
        <div className="min-w-fit">
          <div className="grid items-center gap-2 bg-surface-2 px-3 py-2 text-xs font-semibold text-muted" style={{ gridTemplateColumns: cols }}>
            <span>{rebar ? 'العنصر (مثال: قواعد F1)' : 'العنصر (مثال: سقف الدور الأول)'}</span>
            {rebar && <span>القطر (مم)</span>}
            <span>العدد</span>
            <span>الطول (م)</span>
            {!rebar && <span>العرض (م)</span>}
            <span title="معامل الحساب لهذا السطر، يختلف أحياناً من عامل لآخر">المعامل</span>
            <span>{rebar ? 'الوزن (كجم)' : 'المسطح (م²)'}</span>
            <span />
          </div>
          {rows.map((r, i) => {
            const q = tradeRowQuantity(kind, r)
            return (
              <div key={r.id} className="grid items-center gap-2 border-t border-line px-3 py-2" style={{ gridTemplateColumns: cols }}>
                <Input className="h-9" value={r.label} placeholder={`سطر ${i + 1}`} aria-label={`بيان سطر ${i + 1}`} onChange={(e) => update(r.id, { label: e.target.value })} />
                {rebar && (
                  <select className="h-9 rounded-lg border border-line bg-surface px-2 text-sm" dir="ltr" aria-label={`قطر سطر ${i + 1}`} value={r.diameter} onChange={(e) => update(r.id, { diameter: e.target.value })}>
                    {rebarDiameters.map((d) => <option key={d} value={d}>Ø{d}</option>)}
                  </select>
                )}
                <Input className="h-9" type="number" dir="ltr" step="any" min={0} inputMode="decimal" aria-label={`عدد سطر ${i + 1}`} value={r.count} onChange={(e) => update(r.id, { count: e.target.value })} />
                <Input className="h-9" type="number" dir="ltr" step="0.001" min={0} inputMode="decimal" aria-label={`طول سطر ${i + 1}`} value={r.length} onChange={(e) => update(r.id, { length: e.target.value })} />
                {!rebar && <Input className="h-9" type="number" dir="ltr" step="0.001" min={0} inputMode="decimal" aria-label={`عرض سطر ${i + 1}`} value={r.width} onChange={(e) => update(r.id, { width: e.target.value })} />}
                <Input className="h-9" type="number" dir="ltr" step="any" min={0} inputMode="decimal" aria-label={`معامل سطر ${i + 1}`} value={r.factor} onChange={(e) => update(r.id, { factor: e.target.value })} />
                <span className={`num text-sm ${q === null ? 'text-muted' : 'font-medium'}`} dir="ltr">{q === null ? '—' : formatMoney(q)}</span>
                <Button variant="ghost" size="icon" aria-label={`حذف سطر ${i + 1}`} onClick={() => onChange(rows.filter((x) => x.id !== r.id))}><Trash2 className="size-4" /></Button>
              </div>
            )
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="secondary" size="sm" onClick={() => onChange([...rows, { ...blankTradeRow(), diameter: rows[rows.length - 1]?.diameter ?? '12', factor: rows[rows.length - 1]?.factor ?? '1' }])}><Plus className="size-4" />إضافة سطر</Button>
        <span className="text-sm">
          {rebar && <>الوزن: <b className="num" dir="ltr">{formatMoney(kg)}</b> كجم · </>}
          الكمية: <b className="num" dir="ltr">{total === null ? '—' : formatMoney(total)}</b> {tradeUnits[kind]}
        </span>
      </div>
    </div>
  )
}

/** يستعيد أسطر حصر محفوظ للتعديل */
export function fromStoredTrade(t: StoredTrade): TradeRow[] {
  return t.rows.map((r) => ({ id: newKey(), label: r.label ?? '', diameter: String(r.diameter ?? 12), count: String(r.count), length: String(r.length), width: r.width != null ? String(r.width) : '', factor: String(r.factor ?? 1) }))
}

/**
 * يحول حصر الحداد/النجار إلى صيغة حصر الفني المحفوظة (العدد × الأبعاد × المعامل) التي يتحقق منها الخادم بـ takeoff_total.
 * الحداد: سطر طولي ومعامله = القطر² ÷ 162 ÷ 1000 × معامل العامل، فيخرج المجموع بالطن.
 * النجار: سطر مسطح ومعامله = معامل العامل.
 * الحقول trade وdiameter وworker_factor للطباعة فقط ويتجاهلها الخادم.
 */
export function tradeToWorkTakeoff(kind: TradeKind, rows: TradeRow[]) {
  return rows.map((r) => {
    const wf = r.factor.trim() === '' ? 1 : Number(r.factor)
    const label = r.label.trim()
    if (kind === 'rebar') {
      const d = Number(r.diameter)
      return { label: `${label ? `${label} ` : ''}Ø${d}`, count: Number(r.count), length: Number(r.length), factor: (d * d / 162 / 1000) * wf, trade: kind, diameter: d, worker_factor: wf }
    }
    return { ...(label ? { label } : {}), count: Number(r.count), length: Number(r.length), width: Number(r.width), ...(wf !== 1 ? { factor: wf } : {}), trade: kind, worker_factor: wf }
  })
}

/** نفس معادلة الخادم (takeoff_total) على الصيغة المحوّلة، لتطابق الكمية المحفوظة. null عند سطر ناقص */
export function workTakeoffTotal(lines: ReturnType<typeof tradeToWorkTakeoff>) {
  if (!lines.length) return null
  let total = 0
  for (const l of lines) {
    const v = l.count * l.length * ('width' in l ? (l.width as number) : 1) * ((l as { factor?: number }).factor ?? 1)
    if (!Number.isFinite(v) || v <= 0) return null
    total += v
  }
  return r3(total)
}

/** حصر البند لعامل معيّن: نفس الأسطر، ومعامل كل سطر × معامل العامل على البند */
export function itemTradeForWorker(t: StoredTrade | undefined, workerFactor: number | null | undefined): TradeRow[] {
  if (!t?.rows?.length) return []
  const wf = Number(workerFactor ?? 1) || 1
  return fromStoredTrade(t).map((r) => ({ ...r, factor: String(Math.round(Number(r.factor || 1) * wf * 1e6) / 1e6) }))
}

/** نوع الحصر من اسم تخصص الفني */
export function tradeOfSpecialty(name: string | null | undefined): TradeKind | '' {
  return /حداد/.test(name ?? '') ? 'rebar' : /نجار/.test(name ?? '') ? 'formwork' : ''
}
