import { getOwnProfile } from '@scm/core'
import { ProfileForm } from '@/components/profile/ProfileForm'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'
import { fileUrl } from '@/lib/server/storage'

export default async function ProfilePage() {
  const session = await requireSession()
  const p = await getOwnProfile(await getDb(), { userId: session.userId })
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <h1 className="font-heading text-3xl uppercase">Hồ sơ của tôi</h1>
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
