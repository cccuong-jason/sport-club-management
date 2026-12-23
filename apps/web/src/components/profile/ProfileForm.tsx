'use client'

import { useState, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { useActionToast } from '@/hooks/use-action'
import { updateProfile } from '@/app/[locale]/(main)/profile/actions'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { fieldClass } from '@/components/team/field'

export interface ProfileFormProps {
  user: {
    name: string
    email: string
    position: string | null
    phoneNumber: string | null
    dateOfBirth: string | null
    photoUrl: string | null
  }
}

export function ProfileForm({ user }: ProfileFormProps) {
  const [preview, setPreview] = useState<string | null>(user.photoUrl)
  const [pending, start] = useTransition()
  const t = useTranslations('Profile.form')
  const show = useActionToast()

  return (
    <section aria-labelledby="pf-title" className="rounded-card bg-surface p-5 sm:p-7">
      <h2 id="pf-title" className="section-title mb-5">
        {t('title')}
      </h2>
      <form
        action={(fd) =>
          start(async () => {
            show(await updateProfile(fd))
          })
        }
        className="space-y-6"
      >
        <div className="flex items-center gap-4">
          <Avatar className="h-20 w-20">
            {preview && <AvatarImage src={preview} alt="" />}
            <AvatarFallback className="bg-pitch text-2xl text-pitch-foreground">
              {user.name.charAt(0).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="space-y-1.5">
            <label className="font-medium" htmlFor="avatar">
              {t('avatar')}
            </label>
            <input
              id="avatar"
              className="block min-h-11 w-full text-sm file:mr-3 file:h-11 file:cursor-pointer file:rounded-lg file:border-0 file:bg-surface-strong file:px-4 file:font-medium file:text-foreground"
              name="avatar"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) setPreview(URL.createObjectURL(f))
              }}
            />
            <p className="text-sm text-muted-foreground">{t('avatarHint')}</p>
          </div>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label className="font-medium" htmlFor="pf-name">
              {t('name')}
            </label>
            <input
              className={fieldClass}
              id="pf-name"
              name="name"
              defaultValue={user.name}
              required
            />
          </div>
          <div className="space-y-1.5">
            <label className="font-medium" htmlFor="pf-email">
              {t('email')}
            </label>
            <input className={fieldClass} id="pf-email" value={user.email} disabled readOnly />
          </div>
          <div className="space-y-1.5">
            <label className="font-medium" htmlFor="pf-position">
              {t('position')}
            </label>
            <input
              className={fieldClass}
              id="pf-position"
              name="position"
              defaultValue={user.position ?? ''}
            />
          </div>
          <div className="space-y-1.5">
            <label className="font-medium" htmlFor="pf-phone">
              {t('phone')}
            </label>
            <input
              className={fieldClass}
              id="pf-phone"
              name="phoneNumber"
              type="tel"
              defaultValue={user.phoneNumber ?? ''}
            />
          </div>
          <div className="space-y-1.5">
            <label className="font-medium" htmlFor="pf-dob">
              {t('dateOfBirth')}
            </label>
            <input
              className={fieldClass}
              id="pf-dob"
              name="dateOfBirth"
              type="date"
              defaultValue={user.dateOfBirth ?? ''}
            />
          </div>
        </div>
        <button type="submit" disabled={pending} className="btn btn-primary">
          {pending ? t('saving') : t('save')}
        </button>
      </form>
    </section>
  )
}
