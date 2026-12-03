import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { DomainError, getMember } from '@scm/core'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Link } from '@/i18n/routing'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireClub } from '@/lib/server/session'
import { fileUrl } from '@/lib/server/storage'

export default async function MemberProfile(props: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await props.params
  const { ctx } = await requireClub()
  const member = await getMember(await getDb(), ctx, memberId).catch((e) => {
    if (e instanceof DomainError && e.code === 'not_found') notFound()
    throw e
  })
  const photo = fileUrl(member.photoKey)
  const t = await getTranslations('Team.profile')
  const locale = await getLocale()

  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      <Link href="/team" className="text-sm text-muted-foreground hover:underline">
        ← {t('back')}
      </Link>
      <Card>
        <CardHeader className="flex flex-row items-center gap-4">
          <Avatar className="h-16 w-16">
            {photo && <AvatarImage src={photo} alt="" />}
            <AvatarFallback className="bg-pitch text-xl font-bold text-pitch-foreground">
              {member.name.charAt(0).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div>
            <CardTitle>{member.name}</CardTitle>
            <p className="text-sm text-muted-foreground">
              {t(member.role === 'admin' ? 'roleAdmin' : 'roleMember')} ·{' '}
              {t('joined', { date: formatDate(member.joinedAt, locale) })}
            </p>
          </div>
        </CardHeader>
        <CardContent>
          <dl className="grid grid-cols-[8rem_1fr] gap-y-2 text-sm">
            <dt className="text-muted-foreground">{t('position')}</dt>
            <dd>{member.position ?? '—'}</dd>
            {member.email !== null && (
              <>
                <dt className="text-muted-foreground">{t('email')}</dt>
                <dd className="break-all">{member.email}</dd>
                <dt className="text-muted-foreground">{t('phone')}</dt>
                <dd>{member.phoneNumber ?? '—'}</dd>
              </>
            )}
          </dl>
        </CardContent>
      </Card>
    </div>
  )
}
