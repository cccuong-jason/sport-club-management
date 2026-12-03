import { useTranslations } from 'next-intl'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

/** Integer VND input. Accepts "150000", "150.000" or "150,000". */
export function MoneyField({ id, label }: { id: string; label?: string }) {
  const t = useTranslations('Funds.money')
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label ?? t('amount')}</Label>
      <Input
        id={id}
        name="amount"
        inputMode="numeric"
        autoComplete="off"
        placeholder={t('placeholder')}
        pattern="[0-9.,\s]+"
        required
      />
    </div>
  )
}
