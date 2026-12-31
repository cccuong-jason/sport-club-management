'use client'

import { useTranslations } from 'next-intl'
import { createMonthlyFund } from '@/app/[locale]/(main)/funds/actions'
import { Field, SheetForm } from '@/components/layout/Sheet'
import { fieldClass } from '@/components/team/field'
import { MoneyField } from './MoneyField'

export function CreateMonthlyFundForm() {
  const t = useTranslations('Funds.monthlyForm')
  return (
    <SheetForm action={createMonthlyFund} submit={t('submit')}>
      <Field label={t('title')}>
        <input name="title" placeholder={t('titlePlaceholder')} required className={fieldClass} />
      </Field>
      <MoneyField label={t('perMember')} />
      <Field label={t('dueDate')}>
        <input name="dueDate" type="date" className={fieldClass} />
      </Field>
    </SheetForm>
  )
}
