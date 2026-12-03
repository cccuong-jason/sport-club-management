'use client'

import { useState, useTransition } from 'react'
import { useTranslations } from 'next-intl'
import { useActionToast } from '@/hooks/use-action'
import { updateProfile } from '@/app/[locale]/(main)/profile/actions'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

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
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent>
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
            <div className="space-y-1">
              <Label htmlFor="avatar">{t('avatar')}</Label>
              <Input
                id="avatar"
                name="avatar"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                onChange={(e) => {
                  const f = e.target.files?.[0]
                  if (f) setPreview(URL.createObjectURL(f))
                }}
              />
              <p className="text-xs text-muted-foreground">{t('avatarHint')}</p>
            </div>
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="pf-name">{t('name')}</Label>
              <Input id="pf-name" name="name" defaultValue={user.name} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pf-email">{t('email')}</Label>
              <Input id="pf-email" value={user.email} disabled readOnly />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pf-position">{t('position')}</Label>
              <Input id="pf-position" name="position" defaultValue={user.position ?? ''} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pf-phone">{t('phone')}</Label>
              <Input
                id="pf-phone"
                name="phoneNumber"
                type="tel"
                defaultValue={user.phoneNumber ?? ''}
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="pf-dob">{t('dateOfBirth')}</Label>
              <Input
                id="pf-dob"
                name="dateOfBirth"
                type="date"
                defaultValue={user.dateOfBirth ?? ''}
              />
            </div>
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? t('saving') : t('save')}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}
