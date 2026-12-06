import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, HandCoins } from 'lucide-react'
import { Button, Card, CardHeader, Money } from '@/components/ui'
import { supabase } from '@/lib/supabase'

export type TreasuryLoan = { lender_id: string; borrower_id: string; lent: number; repaid: number; outstanding: number }

/** السلف القائمة بين الخزائن (ما أُقرض ولم يُسدد بعد) */
export function useTreasuryLoans() {
  return useQuery({
    queryKey: ['transfers', 'loans'],
    queryFn: async () => {
      const { data, error } = await supabase.from('treasury_loans').select('*').gt('outstanding', 0)
      if (error) throw error
      return (data ?? []).map((l) => ({ lender_id: l.lender_id!, borrower_id: l.borrower_id!, lent: Number(l.lent ?? 0), repaid: Number(l.repaid ?? 0), outstanding: Number(l.outstanding ?? 0) })) as TreasuryLoan[]
    },
  })
}

/** ما على الخزينة وما لها من سلف */
export function loanPosition(loans: TreasuryLoan[], treasuryId: string) {
  const owes = loans.filter((l) => l.borrower_id === treasuryId).reduce((a, l) => a + l.outstanding, 0)
  const owed = loans.filter((l) => l.lender_id === treasuryId).reduce((a, l) => a + l.outstanding, 0)
  return { owes, owed }
}

// بطاقة السلف بين الخزائن: من أقرض من، كم أُقرض وكم سُدد وكم بقي، وزر السداد
export function TreasuryLoansCard({ loans, name, onRepay, className }: { loans: TreasuryLoan[]; name: (id: string) => string; onRepay?: (l: TreasuryLoan) => void; className?: string }) {
  if (!loans.length) return null
  const total = loans.reduce((a, l) => a + l.outstanding, 0)
  return (
    <Card className={`p-0 ${className ?? ''}`}>
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-4 py-3">
        <CardHeader title="السلف بين الخزائن" icon={HandCoins} description="مبالغ أخذتها خزينة من أخرى ولم تُرجعها بعد. السداد يعيد المبلغ من الخزينة المدينة إلى الدائنة." />
        <div className="text-left">
          <div className="text-xs text-muted">إجمالي غير المسدد</div>
          <Money value={total} className="font-display text-lg font-semibold text-amber-700 dark:text-amber-400" />
        </div>
      </div>
      <ul className="divide-y divide-line">
        {loans.map((l) => (
          <li key={`${l.lender_id}-${l.borrower_id}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold">{name(l.borrower_id)}</span>
                <span className="text-muted">مدينة لـ</span>
                <span className="font-semibold">{name(l.lender_id)}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 text-xs text-muted">
                <span>أُخذ <Money value={l.lent} /></span>
                <span>سُدد <Money value={l.repaid} /></span>
              </div>
            </div>
            <div className="text-left">
              <div className="text-xs text-muted">الباقي</div>
              <Money value={l.outstanding} className="font-semibold text-amber-700 dark:text-amber-400" />
            </div>
            {onRepay && (
              <Button size="sm" variant="soft" onClick={() => onRepay(l)}>
                سداد السلفة
                <ArrowLeft className="size-3.5" />
              </Button>
            )}
          </li>
        ))}
      </ul>
    </Card>
  )
}
