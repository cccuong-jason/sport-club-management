'use client'

import { useTranslations } from 'next-intl'
import { addMember } from '@/app/[locale]/(main)/team/actions'
import { Field, SheetForm } from '@/components/layout/Sheet'
import { fieldClass } from './field'

export function AddMemberForm() {
  const t = useTranslations('Team.add')
  return (
    <SheetForm action={addMember} submit={t('submit')}>
      <Field label={t('name')}>
        <input name="name" placeholder={t('namePlaceholder')} required className={fieldClass} />
      </Field>
      <Field label={t('email')}>
        <input
          name="email"
          type="email"
          placeholder={t('emailPlaceholder')}
          required
          className={fieldClass}
        />
      </Field>
      <Field label={t('position')}>
        <input name="position" placeholder={t('positionPlaceholder')} className={fieldClass} />
      </Field>
    </SheetForm>
  )
}
