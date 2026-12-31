'use client'
/* eslint-disable @next/next/no-img-element -- the person's own photo, or the file they just picked */

import { useTranslations } from 'next-intl'
import { useEffect, useId, useState, useTransition, type FormEvent, type ReactNode } from 'react'
import { updateProfile } from '@/app/[locale]/(main)/profile/actions'
import { Icon } from '@/components/icons/Icon'
import { useActionToast } from '@/hooks/use-action'
import { Link } from '@/i18n/routing'
import { CourtPicker, type CourtSport } from './CourtPicker'
import { groundStyle } from './ground'
import { ProfileTop } from './ProfileTop'

export interface ProfileFormProps {
  user: {
    name: string
    email: string
    /** What they once wrote as a position in their own words. */
    position: string | null
    phoneNumber: string | null
    /** `YYYY-MM-DD` */
    dateOfBirth: string | null
    photoUrl: string | null
  }
  /** The sport whose colour the page has. */
  sport: string
  sports: CourtSport[]
  /** Their figure, for somebody without a photo. */
  figure: ReactNode
}

const MONTHS = Array.from({ length: 12 }, (_, i) => String(i + 1))
const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1))

/** The information page (ADR 0070): photo, name, birthday, phone and position behind one button. */
export function ProfileForm({ user, sport, sports, figure }: ProfileFormProps) {
  const [picked, setPicked] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const t = useTranslations('Profile.info')
  const show = useActionToast()
  const id = useId()
  const [year = '', month = '', day = ''] = user.dateOfBirth?.split('-') ?? []
  const photo = picked ?? user.photoUrl
  useEffect(() => () => void (picked && URL.revokeObjectURL(picked)), [picked])

  // Not `action`: React would empty the form after a refusal.
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    if (!pending) start(async () => show(await updateProfile(data)))
  }

  return (
    <form onSubmit={submit} className="profile-page">
      <ProfileTop
        sport={sport}
        title={user.name}
        portrait={
          <div className="profile-portrait">{photo ? <img src={photo} alt="" /> : figure}</div>
        }
      >
        <label className="btn btn-secondary photo-pick">
          <input
            type="file"
            name="avatar"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-describedby={`${id}-photo`}
            onChange={(e) => {
              const file = e.target.files?.[0]
              setPicked(file ? URL.createObjectURL(file) : null)
            }}
          />
          <Icon name="edit" className="size-5" />
          {t(user.photoUrl ? 'photo' : 'photoAdd')}
        </label>
        <p id={`${id}-photo`} className="photo-hint" role="status">
          {t(picked ? 'photoReady' : 'photoHint')}
        </p>
      </ProfileTop>

      <div className="profile-form profile-body" style={groundStyle(sport)}>
        <section aria-labelledby={`${id}-about`}>
          <h2 id={`${id}-about`}>{t('about')}</h2>
          <label className="form-label" htmlFor={`${id}-name`}>
            {t('name')}
          </label>
          <input
            className="form-field"
            id={`${id}-name`}
            name="name"
            autoComplete="name"
            defaultValue={user.name}
            required
          />
          <p className="form-note">{t('email', { email: user.email })}</p>
          <fieldset>
            <legend className="form-label">{t('birthday')}</legend>
            <div className="form-date">
              <select
                className="form-field"
                name="day"
                aria-label={t('day')}
                defaultValue={String(Number(day) || '')}
              >
                <option value="">{t('day')}</option>
                {DAYS.map((d) => (
                  <option key={d}>{d}</option>
                ))}
              </select>
              <select
                className="form-field"
                name="month"
                aria-label={t('month')}
                defaultValue={String(Number(month) || '')}
              >
                <option value="">{t('month')}</option>
                {MONTHS.map((m) => (
                  <option key={m} value={m}>
                    {t('monthName', { month: m })}
                  </option>
                ))}
              </select>
              <input
                className="form-field"
                name="year"
                aria-label={t('year')}
                placeholder={t('year')}
                inputMode="numeric"
                maxLength={4}
                autoComplete="bday-year"
                defaultValue={year}
              />
            </div>
          </fieldset>
          <label className="form-label" htmlFor={`${id}-phone`}>
            {t('phone')}
          </label>
          <input
            className="form-field"
            id={`${id}-phone`}
            name="phoneNumber"
            type="tel"
            autoComplete="tel"
            aria-describedby={`${id}-who`}
            defaultValue={user.phoneNumber ?? ''}
          />
          <p id={`${id}-who`} className="form-note">
            <Icon name="lock" />
            {t('phoneNote')}
          </p>
        </section>

        <section aria-labelledby={`${id}-position`}>
          <h2 id={`${id}-position`}>{t('position')}</h2>
          <CourtPicker sports={sports} />
          {user.position && (
            <div className="mt-4">
              <p className="form-note">{t('oldNote', { text: user.position })}</p>
              <label className="form-check">
                <input type="checkbox" name="removeNote" value="1" />
                {t('oldNoteRemove')}
              </label>
            </div>
          )}
          <div className="form-row">
            <p>
              <b>{t('figure')}</b>
              {t('figureBody')}
            </p>
            <Link href="/profile/figure" className="btn btn-secondary">
              {t('figureOpen')}
            </Link>
          </div>
        </section>

        <button type="submit" aria-disabled={pending} className="btn btn-primary form-save">
          <Icon name="check" className="size-5" />
          {pending ? t('saving') : t('save')}
        </button>
      </div>
    </form>
  )
}
