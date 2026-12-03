'use client'

import { addMember } from '@/app/[locale]/(main)/team/actions'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useTranslations } from 'next-intl'
import { useActionToast } from '@/hooks/use-action'
import { useRef } from 'react'

export function AddMemberForm() {
  const formRef = useRef<HTMLFormElement>(null)
  const t = useTranslations('Team.add')
  const show = useActionToast()

  const handleSubmit = async (formData: FormData) => {
    const result = await addMember(formData)
    show(result)
    if (result.success) formRef.current?.reset()
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form ref={formRef} action={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="space-y-2">
              <Label htmlFor="add-name">{t('name')}</Label>
              <Input id="add-name" name="name" placeholder={t('namePlaceholder')} required />
            </div>
            <div className="space-y-2">
              <Label htmlFor="add-email">{t('email')}</Label>
              <Input
                id="add-email"
                name="email"
                type="email"
                placeholder={t('emailPlaceholder')}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="add-position">{t('position')}</Label>
              <Input id="add-position" name="position" placeholder={t('positionPlaceholder')} />
            </div>
          </div>
          <Button type="submit">{t('submit')}</Button>
        </form>
      </CardContent>
    </Card>
  )
}
