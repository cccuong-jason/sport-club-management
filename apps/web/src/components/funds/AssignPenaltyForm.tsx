'use client'

import { useTranslations } from 'next-intl'
import { assignPenalty } from '@/app/[locale]/(main)/funds/actions'
import { Field, SheetForm } from '@/components/layout/Sheet'
import { fieldClass } from '@/components/team/field'
import { MoneyField } from './MoneyField'
import type { MemberOption } from './types'

export function AssignPenaltyForm({ members }: { members: MemberOption[] }) {
  const t = useTranslations('Funds.penaltyForm')
  return (
    <SheetForm action={assignPenalty} submit={t('submit')}>
      <Field label={t('member')}>
        <select name="userId" required defaultValue="" className={fieldClass}>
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
        <input name="reason" placeholder={t('reasonPlaceholder')} required className={fieldClass} />
      </Field>
      <MoneyField />
      <Field label={t('dueDate')}>
        <input name="dueDate" type="date" className={fieldClass} />
      </Field>
    </SheetForm>
  )
}
