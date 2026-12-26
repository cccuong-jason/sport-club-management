import { getTranslations } from 'next-intl/server'
import { getOwnProfile } from '@scm/core'
import { PageHeader } from '@/components/layout/page'
import { ProfileForm } from '@/components/profile/ProfileForm'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { fileUrl } from '@/lib/server/storage'

export async function generateMetadata() {
  const t = await getTranslations('Profile')
  return { title: t('title') }
}

export default async function EditProfilePage() {
  const session = await requireSession()
  const p = await getOwnProfile(await getDb(), { userId: session.userId })
  const t = await getTranslations('Profile')
  return (
    <div className="w-full max-w-3xl space-y-6">
      <PageHeader title={t('title')} subtitle={t('editSubtitle')} />
      <ProfileForm
        user={{
          name: p.name,
          email: p.email,
          position: p.position,
          phoneNumber: p.phoneNumber,
          dateOfBirth: p.dateOfBirth,
          photoUrl: fileUrl(p.photoKey),
        }}
      />
    </div>
  )
}
