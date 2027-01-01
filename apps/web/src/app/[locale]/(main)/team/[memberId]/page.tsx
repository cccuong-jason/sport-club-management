import { notFound } from 'next/navigation'
import { getLocale, getTranslations } from 'next-intl/server'
import { DomainError, getMember } from '@scm/core'
import { Dock, Panel, Stage } from '@/components/layout/parts'
import { SheetButton } from '@/components/layout/Sheet'
import { Approve, ChangeRole, Leave, MemberForm, Remove } from '@/components/team/MemberActions'
import { formatDate } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { ownPositionLabel } from '@/lib/server/position-label'
import { requireClub } from '@/lib/server/session'
import { fileUrl } from '@/lib/server/storage'

/** One member: what the club knows of them, and what an admin or they themselves can change. */
export default async function MemberProfile(props: { params: Promise<{ memberId: string }> }) {
  const { memberId } = await props.params
  const { session, ctx } = await requireClub()
  const member = await getMember(await getDb(), ctx, memberId).catch((e) => {
    if (e instanceof DomainError && e.code === 'not_found') notFound()
    throw e
  })
  const photo = fileUrl(member.photoKey)
  const [t, tTeam, locale, ownPosition] = await Promise.all([
    getTranslations('Team.profile'),
    getTranslations('Team'),
    getLocale(),
    ownPositionLabel(),
  ])
  const tl = await getTranslations('Lead.team')
  const isAdmin = ctx.role === 'admin'
  const isSelf = member.userId === ctx.userId
  const waits = member.status === 'pending_approval' || member.status === 'leaving'
  const who = { userId: member.userId, name: member.name }

  // Contact details reach admins only (core returns null for everyone else).
  const facts = [
    { label: t('position'), value: ownPosition(member) ?? member.position, wide: false },
    { label: t('phone'), value: member.phoneNumber, wide: false },
    { label: t('email'), value: member.email, wide: true },
  ].filter((f) => f.value)

  const edit = (className: string) => (
    <SheetButton
      title={tTeam('card.editTitle')}
      text={tl('editMember')}
      className={className}
      label={
        <>
          {tTeam('card.edit')}
          <span className="sr-only">: {member.name}</span>
        </>
      }
    >
      <MemberForm
        member={{ ...who, position: member.position, ownPosition: ownPosition(member) }}
      />
    </SheetButton>
  )
  const panels = (
    <div className="panels">
      <Panel
        page
        id="member-name"
        title={member.name}
        text={
          member.status === 'active'
            ? tl(isSelf ? 'self' : 'person', {
                name: member.name,
                date: formatDate(member.joinedAt, locale),
                role: member.role,
              })
            : waits && tl('personWaits', { name: member.name })
        }
      >
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element -- a small file of our own storage
          <img src={photo} alt="" className="member-photo" />
        )}
        {facts.length > 0 && (
          <dl className="facts">
            {facts.map((f) => (
              <div key={f.label} data-wide={f.wide || undefined}>
                <dt>{f.label}</dt>
                <dd>{f.value}</dd>
              </div>
            ))}
          </dl>
        )}
        {isAdmin && waits && <div className="panel-act">{edit('btn btn-secondary btn-small')}</div>}
      </Panel>
      {isAdmin && waits && (
        <Panel
          id="status"
          title={tTeam(`status.${member.status}`)}
          tone="attention"
          text={t(member.status === 'leaving' ? 'leaving' : 'asking')}
        />
      )}
      {isAdmin && !isSelf && member.status === 'active' && (
        <Panel id="rights" title={t('rights')} text={tl('rights')}>
          <div className="panel-act">
            <ChangeRole member={{ ...who, role: member.role }} />
          </div>
        </Panel>
      )}
      {isAdmin && !isSelf && (
        <div className="page-end">
          <Remove member={who} />
        </div>
      )}
      {isSelf && !isAdmin && member.status === 'active' && (
        <div className="page-end">
          <Leave />
        </div>
      )}
    </div>
  )

  return (
    <>
      <Stage
        low
        sport={session.activeClub!.sport}
        back={{ href: '/team', label: t('back') }}
        line={session.activeClub!.clubName}
        titleId="member-name"
      />
      {isAdmin ? (
        <div className="with-dock">
          {panels}
          <Dock label={tTeam('card.editTitle')}>
            {waits ? (
              <Approve member={{ ...who, status: member.status }} look="btn-primary" />
            ) : (
              edit('btn btn-primary')
            )}
          </Dock>
        </div>
      ) : (
        panels
      )}
    </>
  )
}
