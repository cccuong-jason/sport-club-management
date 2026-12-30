import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { DomainError, getMember } from '@scm/core'
import { AsideLink } from '@/components/layout/page'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { ownPositionLabel } from '@/lib/server/position-label'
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

  // Contact details reach admins only (core returns null for everyone else).
  const facts = [
    { label: t('position'), value: (await ownPositionLabel())(member) ?? member.position },
    ...(member.email === null
      ? []
      : [
          { label: t('email'), value: member.email },
          { label: t('phone'), value: member.phoneNumber },
        ]),
  ].filter((f) => f.value)

  return (
    <div className="mx-auto w-full max-w-xl space-y-5">
      <AsideLink href="/team">{t('back')}</AsideLink>
      <section aria-labelledby="member-name" className="rounded-card bg-surface p-5 sm:p-7">
        <div className="flex items-center gap-4">
          <Avatar className="size-20">
            {photo && <AvatarImage src={photo} alt="" />}
            <AvatarFallback className="bg-surface-strong font-heading text-2xl">
              {member.name.charAt(0).toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <div className="min-w-0">
            <h1 id="member-name" className="page-title break-words">
              {member.name}
            </h1>
            <p className="text-muted-foreground">
              {t(member.role === 'admin' ? 'roleAdmin' : 'roleMember')},{' '}
              {t('joined', { date: formatDate(member.joinedAt, locale) })}
            </p>
          </div>
        </div>
        <dl className="fact-list mt-4 px-0">
          {facts.map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd className="min-w-0 break-words">{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  )
}
