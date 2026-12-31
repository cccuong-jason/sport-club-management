'use client'

import { useTranslations } from 'next-intl'
import { createSeason } from '@/app/[locale]/(main)/seasons/actions'
import { Field, SheetForm } from '@/components/layout/Sheet'
import { fieldClass } from '@/components/team/field'

export function CreateSeasonForm() {
  const t = useTranslations('Seasons.form')
  return (
    <SheetForm action={createSeason} submit={t('submit')}>
      <Field label={t('name')}>
        <input name="name" placeholder={t('namePlaceholder')} required className={fieldClass} />
      </Field>
      <Field label={t('start')} half>
        <input name="startDate" type="date" required className={fieldClass} />
      </Field>
      <Field label={t('end')} half>
        <input name="endDate" type="date" required className={fieldClass} />
      </Field>
    </SheetForm>
  )
}
