'use client'

import { useTranslations } from 'next-intl'
import { addMember } from '@/app/[locale]/(main)/team/actions'
import { Field, SheetForm } from '@/components/layout/Sheet'

export function AddMemberForm() {
  const t = useTranslations('Team.add')
  return (
    <SheetForm action={addMember} submit={t('submit')}>
      <Field label={t('name')}>
        <input name="name" placeholder={t('namePlaceholder')} required />
      </Field>
      <Field label={t('email')}>
        <input name="email" type="email" placeholder={t('emailPlaceholder')} required />
      </Field>
      <Field label={t('position')}>
        <input name="position" placeholder={t('positionPlaceholder')} />
      </Field>
    </SheetForm>
  )
}
