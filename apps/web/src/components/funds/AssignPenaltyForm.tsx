'use client'

import { useTranslations } from 'next-intl'
import { assignPenalty } from '@/app/[locale]/(main)/funds/actions'
import { DateInput, Field, SheetForm } from '@/components/layout/Sheet'
import { MoneyField } from './MoneyField'
import type { MemberOption } from './types'

export function AssignPenaltyForm({ members }: { members: MemberOption[] }) {
  const t = useTranslations('Funds.penaltyForm')
  return (
    <SheetForm action={assignPenalty} submit={t('submit')}>
      <Field label={t('member')}>
        <select name="userId" required defaultValue="">
          <option value="" disabled>
            {t('chooseMember')}
          </option>
          {members.map((m) => (
            <option key={m.userId} value={m.userId}>
              {m.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('reason')}>
        <input name="reason" placeholder={t('reasonPlaceholder')} required />
      </Field>
      <MoneyField />
      <DateInput name="dueDate" label={t('dueDate')} />
    </SheetForm>
  )
}
