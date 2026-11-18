import { Plus, Trash2 } from 'lucide-react'
import { Button, Input } from '@/components/ui'
import { formatMoney } from '@/lib/format'
import { newKey } from '@/lib/queries'
import type { Json } from '@/lib/database.types'

// حصر الكميات: كل سطر = العدد × الأبعاد × معامل السطر (التكعيب: رقم يختصر معادلة العنصر)، وسطر الخصم يُطرح (فتحات أبواب ونوافذ مثلاً).
// نفس المعادلة محسوبة في قاعدة البيانات (public.takeoff_total) فلا تختلف النتيجة.
export type Dim = 'length' | 'width' | 'height'
export type TakeoffLine = { id: string; label: string; count: string; length: string; width: string; height: string; factor: string; deduct: boolean }
type StoredLine = { label?: string; count: number; length?: number; width?: number; height?: number; factor?: number; deduct?: boolean }

export const dimShort: Record<Dim, string> = { length: 'الطول', width: 'العرض', height: 'الارتفاع' }
export const takeoffModes: { key: string; label: string; dims: Dim[] }[] = [
  { key: 'count', label: 'عدد فقط', dims: [] },
  { key: 'linear', label: 'طولي (م.ط)', dims: ['length'] },
  { key: 'area', label: 'مسطح (م²)', dims: ['length', 'width'] },
  { key: 'volume', label: 'مكعب (م³)', dims: ['length', 'width', 'height'] },
]

export const blankLine = (): TakeoffLine => ({ id: newKey(), label: '', count: '1', length: '', width: '', height: '', factor: '1', deduct: false })

const r3 = (n: number) => Math.round(n * 1000) / 1000
const num = (v: string) => (v.trim() === '' ? NaN : Number(v))

export function lineQuantity(l: TakeoffLine, dims: Dim[]) {
  let v = num(l.count)
  for (const d of dims) v *= num(l[d])
  v *= l.factor.trim() === '' ? 1 : Number(l.factor)
  if (!Number.isFinite(v) || v <= 0) return null
  return l.deduct ? -v : v
}

/** المجموع، أو null عند وجود سطر ناقص */
export function takeoffTotal(lines: TakeoffLine[], dims: Dim[]) {
  let total = 0
  for (const l of lines) {
    const q = lineQuantity(l, dims)
    if (q === null) return null
    total += q
  }
  return r3(total)
}

export function toStored(lines: TakeoffLine[], dims: Dim[]): Json {
  return lines.map((l) => {
    const row: StoredLine = { count: Number(l.count) }
    if (l.label.trim()) row.label = l.label.trim()
    for (const d of dims) row[d] = Number(l[d])
    if (l.factor.trim() !== '' && Number(l.factor) !== 1) row.factor = Number(l.factor)
    if (l.deduct) row.deduct = true
    return row
  }) as Json
}

export function fromStored(value: Json | null | undefined): TakeoffLine[] {
  if (!Array.isArray(value)) return []
  return (value as StoredLine[]).map((l) => ({
    id: newKey(),
    label: l.label ?? '',
    count: String(l.count ?? 1),
    length: l.length != null ? String(l.length) : '',
    width: l.width != null ? String(l.width) : '',
    height: l.height != null ? String(l.height) : '',
    factor: l.factor != null ? String(l.factor) : '1',
    deduct: Boolean(l.deduct),
  }))
}

/** الأبعاد المستخدمة في حصر محفوظ (لاستعادة نوع الحصر عند الفتح) */
export function storedDims(value: Json | null | undefined): Dim[] {
  if (!Array.isArray(value) || !value.length) return []
  const first = value[0] as StoredLine
  return (['length', 'width', 'height'] as Dim[]).filter((d) => first[d] != null)
}

export function TakeoffEditor({ lines, dims, onChange, unitSymbol, error }: { lines: TakeoffLine[]; dims: Dim[]; onChange: (lines: TakeoffLine[]) => void; unitSymbol?: string; error?: string }) {
  const update = (id: string, patch: Partial<TakeoffLine>) => onChange(lines.map((l) => (l.id === id ? { ...l, ...patch } : l)))
  const total = takeoffTotal(lines, dims)
  const cols = `minmax(8rem,2fr) 4.5rem ${dims.map(() => '5.5rem').join(' ')} 5.5rem 6rem 4rem 2.5rem`
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-lg border border-line">
        <div className="min-w-fit">
          <div className="grid items-center gap-2 bg-surface-2 px-3 py-2 text-xs font-semibold text-muted" style={{ gridTemplateColumns: cols }}>
            <span>البيان (مثال: قواعد F1)</span>
            <span>العدد</span>
            {dims.map((d) => <span key={d}>{dimShort[d]} (م)</span>)}
            <span title="معامل التكعيب لهذا العنصر: رقم يختصر معادلته">المعامل</span>
            <span>الكمية</span>
            <span>خصم</span>
            <span />
          </div>
          {lines.map((l, i) => {
            const q = lineQuantity(l, dims)
            return (
              <div key={l.id} className={`grid items-center gap-2 border-t border-line px-3 py-2 ${l.deduct ? 'bg-red-500/5' : ''}`} style={{ gridTemplateColumns: cols }}>
                <Input className="h-9" value={l.label} placeholder={`سطر ${i + 1}`} aria-label={`بيان سطر الحصر ${i + 1}`} onChange={(e) => update(l.id, { label: e.target.value })} />
                <Input className="h-9" type="number" dir="ltr" step="any" min={0} inputMode="decimal" aria-label={`عدد سطر ${i + 1}`} value={l.count} onChange={(e) => update(l.id, { count: e.target.value })} />
                {dims.map((d) => (
                  <Input key={d} className="h-9" type="number" dir="ltr" step="0.001" min={0} inputMode="decimal" aria-label={`${dimShort[d]} سطر ${i + 1}`} value={l[d]} onChange={(e) => update(l.id, { [d]: e.target.value })} />
                ))}
                <Input className="h-9" type="number" dir="ltr" step="any" min={0} inputMode="decimal" aria-label={`معامل سطر ${i + 1}`} value={l.factor} onChange={(e) => update(l.id, { factor: e.target.value })} />
                <span className={`num text-sm ${q === null ? 'text-muted' : l.deduct ? 'text-red-600' : 'font-medium'}`} dir="ltr">{q === null ? '—' : formatMoney(q)}</span>
                <input type="checkbox" className="size-4 justify-self-center accent-red-600" aria-label={`سطر ${i + 1} خصم`} title="خصم (يُطرح من المجموع)" checked={l.deduct} onChange={(e) => update(l.id, { deduct: e.target.checked })} />
                <Button variant="ghost" size="icon" aria-label={`حذف سطر ${i + 1}`} onClick={() => onChange(lines.filter((x) => x.id !== l.id))}><Trash2 className="size-4" /></Button>
              </div>
            )
          })}
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="secondary" size="sm" onClick={() => onChange([...lines, blankLine()])}><Plus className="size-4" />إضافة سطر حصر</Button>
        <span className="text-sm">
          مجموع الحصر: <b className="num" dir="ltr">{total === null ? '—' : formatMoney(total)}</b> {unitSymbol}
        </span>
      </div>
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </div>
  )
}

/** وصف سطر محفوظ للطباعة: العدد × الأبعاد × المعامل */
export function describeStored(l: StoredLine) {
  const parts = [l.count, l.length, l.width, l.height].filter((v): v is number => v != null)
  if (l.factor != null && l.factor !== 1) parts.push(l.factor)
  let q = parts.reduce((a, b) => a * b, 1)
  if (l.deduct) q = -q
  return { label: l.label ?? '', count: l.count, length: l.length, width: l.width, height: l.height, factor: l.factor ?? 1, deduct: Boolean(l.deduct), quantity: r3(q) }
}
export type { StoredLine }
