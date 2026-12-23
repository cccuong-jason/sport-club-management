'use client'

import { addMember } from '@/app/[locale]/(main)/team/actions'
import { useTranslations } from 'next-intl'
import { useActionToast } from '@/hooks/use-action'
import { useRef } from 'react'
import { fieldClass } from './field'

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
    <section
      id="add-member"
      aria-labelledby="add-member-title"
      className="scroll-mt-28 rounded-card bg-surface p-5 sm:p-7"
    >
      <h2 id="add-member-title" className="section-title mb-5">
        {t('title')}
      </h2>
      <form
        ref={formRef}
        action={handleSubmit}
        className="grid items-end gap-4 md:grid-cols-[1fr_1fr_1fr_auto]"
      >
        <label className="block space-y-1.5 font-medium">
          <span>{t('name')}</span>
          <input name="name" placeholder={t('namePlaceholder')} required className={fieldClass} />
        </label>
        <label className="block space-y-1.5 font-medium">
          <span>{t('email')}</span>
          <input
            name="email"
            type="email"
            placeholder={t('emailPlaceholder')}
            required
            className={fieldClass}
          />
        </label>
        <label className="block space-y-1.5 font-medium">
          <span>{t('position')}</span>
          <input name="position" placeholder={t('positionPlaceholder')} className={fieldClass} />
        </label>
        <button type="submit" className="btn btn-primary min-h-12">
          {t('submit')}
        </button>
      </form>
    </section>
  )
}
