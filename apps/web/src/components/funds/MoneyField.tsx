import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** Integer VND input. Accepts "150000", "150.000" or "150,000". */
export function MoneyField({ id, label = 'Số tiền (VND)' }: { id: string; label?: string }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name="amount"
        inputMode="numeric"
        autoComplete="off"
        placeholder="VD: 150000"
        pattern="[0-9.,\s]+"
        required
      />
    </div>
  )
}
