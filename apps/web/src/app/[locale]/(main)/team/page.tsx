import { listMembers } from '@scm/core'
import { TeamList } from '@/components/team/TeamList'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'
import { fileUrl } from '@/lib/server/storage'

export default async function TeamPage() {
  const { ctx } = await requireClub()
  const rows = await listMembers(await getDb(), ctx, {
    statuses: ctx.role === 'admin' ? undefined : ['active', 'leaving'],
  })
  const members = rows.map(({ photoKey, joinedAt: _j, ...m }) => ({
    ...m,
    photoUrl: fileUrl(photoKey),
  }))
  return <TeamList members={members} isAdmin={ctx.role === 'admin'} currentUserId={ctx.userId} />
}
