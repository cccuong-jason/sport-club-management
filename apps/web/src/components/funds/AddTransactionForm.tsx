'use client'

import { useTranslations } from 'next-intl'
import { addTransaction } from '@/app/[locale]/(main)/funds/actions'
import { DateInput, Field, SheetForm } from '@/components/layout/Sheet'
import { MoneyField } from './MoneyField'
import type { MemberOption } from './types'

export function AddTransactionForm({ members }: { members: MemberOption[] }) {
  const t = useTranslations('Funds')
  const tf = useTranslations('Funds.transactionForm')
  return (
    <SheetForm action={addTransaction} submit={tf('submit')}>
      <Field label={tf('type')} half>
        <select name="type" defaultValue="contribution">
          <option value="contribution">{t('income')}</option>
          <option value="expense">{t('expense')}</option>
        </select>
      </Field>
      <DateInput name="date" label={tf('date')} half />
      <MoneyField />
      <Field label={tf('category')}>
        <input name="category" placeholder={tf('categoryPlaceholder')} />
      </Field>
      <Field label={tf('member')}>
        <select name="memberId" defaultValue="">
          <option value="">{tf('noMember')}</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={tf('note')}>
        <input name="reason" />
      </Field>
    </SheetForm>
  )
}
