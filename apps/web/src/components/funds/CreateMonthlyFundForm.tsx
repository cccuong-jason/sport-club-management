'use client'

import { useTranslations } from 'next-intl'
import { createMonthlyFund } from '@/app/[locale]/(main)/funds/actions'
import { DateInput, Field, SheetForm } from '@/components/layout/Sheet'
import { MoneyField } from './MoneyField'

export function CreateMonthlyFundForm() {
  const t = useTranslations('Funds.monthlyForm')
  return (
    <SheetForm action={createMonthlyFund} submit={t('submit')}>
      <Field label={t('title')}>
        <input name="title" placeholder={t('titlePlaceholder')} required />
      </Field>
      <MoneyField label={t('perMember')} />
      <DateInput name="dueDate" label={t('dueDate')} />
    </SheetForm>
  )
}
