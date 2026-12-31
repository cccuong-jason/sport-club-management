'use client'

import { useTranslations } from 'next-intl'
import { addTransaction } from '@/app/[locale]/(main)/funds/actions'
import { Field, SheetForm } from '@/components/layout/Sheet'
import { fieldClass } from '@/components/team/field'
import { MoneyField } from './MoneyField'
import type { MemberOption } from './types'

export function AddTransactionForm({ members }: { members: MemberOption[] }) {
  const t = useTranslations('Funds')
  const tf = useTranslations('Funds.transactionForm')
  return (
    <SheetForm action={addTransaction} submit={tf('submit')}>
      <Field label={tf('type')} half>
        <select name="type" className={fieldClass} defaultValue="contribution">
          <option value="contribution">{t('income')}</option>
          <option value="expense">{t('expense')}</option>
        </select>
      </Field>
      <Field label={tf('date')} half>
        <input name="date" type="date" className={fieldClass} />
      </Field>
      <MoneyField />
      <Field label={tf('category')}>
        <input name="category" placeholder={tf('categoryPlaceholder')} className={fieldClass} />
      </Field>
      <Field label={tf('member')}>
        <select name="memberId" className={fieldClass} defaultValue="">
          <option value="">{tf('noMember')}</option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={tf('note')}>
        <input name="reason" className={fieldClass} />
      </Field>
    </SheetForm>
  )
}
