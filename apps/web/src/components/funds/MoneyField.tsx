import { useTranslations } from 'next-intl'
import { Field } from '@/components/layout/Sheet'
import { fieldClass } from '@/components/team/field'

/** Integer VND input. Accepts "150000", "150.000" or "150,000". */
export function MoneyField({ label, half }: { label?: string; half?: boolean }) {
  const t = useTranslations('Funds.money')
  return (
    <Field label={label ?? t('amount')} half={half}>
      <input
        name="amount"
        inputMode="numeric"
        autoComplete="off"
        placeholder={t('placeholder')}
        pattern="[0-9.,\s]+"
        required
        className={fieldClass}
      />
    </Field>
  )
}
