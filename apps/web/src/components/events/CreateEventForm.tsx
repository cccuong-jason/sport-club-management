'use client'

import { useTranslations } from 'next-intl'
import { createEvent } from '@/app/[locale]/(main)/events/actions'
import { Field, SheetForm } from '@/components/layout/Sheet'
import { fieldClass } from '@/components/team/field'

/** Native inputs: lighter than a JS date picker and better on phones. */
export function CreateEventForm({
  seasons = [],
}: {
  seasons?: Array<{ id: string; name: string }>
}) {
  const t = useTranslations('Events')
  const today = new Date().toISOString().slice(0, 10)
  return (
    <SheetForm action={createEvent} submit={t('form.submit')}>
      <Field label={t('form.eventTitle')}>
        <input
          name="title"
          placeholder={t('form.eventTitlePlaceholder')}
          required
          className={fieldClass}
        />
      </Field>
      <Field label={t('form.type')} half>
        <select name="type" defaultValue="training" className={fieldClass}>
          <option value="training">{t('type.training')}</option>
          <option value="match">{t('type.match')}</option>
        </select>
      </Field>
      <Field label={t('form.date')} half>
        <input name="date" type="date" defaultValue={today} required className={fieldClass} />
      </Field>
      <Field label={t('form.start')} half>
        <input name="startTime" type="time" defaultValue="18:00" required className={fieldClass} />
      </Field>
      <Field label={t('form.end')} half>
        <input name="endTime" type="time" defaultValue="20:00" required className={fieldClass} />
      </Field>
      <Field label={t('form.location')}>
        <input
          name="location"
          placeholder={t('form.locationPlaceholder')}
          required
          className={fieldClass}
        />
      </Field>
      <Field label={t('form.season')}>
        <select name="seasonId" defaultValue="" className={fieldClass}>
          <option value="">{t('form.noSeason')}</option>
          {seasons.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('form.fee')}>
        <input
          name="matchFee"
          inputMode="numeric"
          placeholder={t('form.feePlaceholder')}
          pattern="[0-9.,\s]*"
          className={fieldClass}
        />
      </Field>
    </SheetForm>
  )
}
