'use client'

import { useTranslations } from 'next-intl'
import { createSeason } from '@/app/[locale]/(main)/seasons/actions'
import { DateInput, Field, SheetForm } from '@/components/layout/Sheet'

export function CreateSeasonForm() {
  const t = useTranslations('Seasons.form')
  return (
    <SheetForm action={createSeason} submit={t('submit')}>
      <Field label={t('name')}>
        <input name="name" placeholder={t('namePlaceholder')} required />
      </Field>
      <DateInput name="startDate" label={t('start')} half required />
      <DateInput name="endDate" label={t('end')} half required />
    </SheetForm>
  )
}
