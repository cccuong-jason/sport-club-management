import '@/styles/account.css'
import { getAccountDeletionPreview, type AccountBlocker } from '@scm/core'
import { getLocale, getTranslations } from 'next-intl/server'
import { AccountTexts } from '@/components/account/AccountTexts'
import { ClerkDeleteAccount, FakeDeleteAccount } from '@/components/account/delete-hosts'
import { Panel } from '@/components/layout/parts'
import { PageBar } from '@/components/profile/PageBar'
import { Link } from '@/i18n/routing'
import { isClerkConfigured } from '@/lib/clerk-env'
import { formatDate, formatTime, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Account.delete')
  return { title: t('title') }
}

/** Before the account goes (ADR 0069): what still depends on it, or what goes and what stays. */
export default async function DeleteAccountPage() {
  const session = await requireSession()
  const p = await getAccountDeletionPreview(await getDb(), { userId: session.userId })
  const [t, tl, locale] = await Promise.all([
    getTranslations('Account.delete'),
    getTranslations('Lead.account'),
    getLocale(),
  ])
  const when = (d: Date) => `${formatTime(d, locale)}, ${formatDate(d, locale)}`

  const blocker = (b: AccountBlocker) => {
    if (b.kind === 'hosted_game')
      return {
        key: b.gameId,
        text: t('blockers.hosted_game', {
          venue: b.venueName.trim() || 'none',
          when: when(b.startsAt),
        }),
        href: `/games/${b.gameId}`,
        label: t('blockers.openGame'),
      }
    return {
      key: `${b.kind}:${b.clubId}`,
      text:
        b.kind === 'only_admin'
          ? t('blockers.only_admin', { club: b.clubName })
          : t('blockers.club_match', { club: b.clubName, when: when(b.startsAt) }),
      // Its pages show the club that is open now; the switch is in the avatar menu.
      href: b.kind === 'only_admin' ? '/team' : '/games/mine',
      label: t(b.kind === 'only_admin' ? 'blockers.openTeam' : 'blockers.openMatches'),
    }
  }
  // With something to settle first, the first panel says what the situation is.
  const bar = (
    <PageBar
      title={t('title')}
      lead={p.blockers.length > 0 ? undefined : tl('deletePage')}
      back={{ href: '/profile/account', label: t('back') }}
    />
  )

  if (p.blockers.length > 0)
    return (
      <>
        {bar}
        <div className="panels">
          <Panel id="first" title={t('firstTitle')} tone="attention" text={t('firstBody')} />
          {p.blockers.map(blocker).map((b) => (
            <Panel key={b.key}>
              <p>{b.text}</p>
              <Link href={b.href} className="btn btn-secondary mt-3">
                {b.label}
              </Link>
            </Panel>
          ))}
        </div>
      </>
    )

  const goes = [
    t('goes.account'),
    t('goes.profile'),
    t('goes.clubs'),
    ...(p.upcomingPlaces > 0 ? [t('goes.places', { count: p.upcomingPlaces })] : []),
    ...p.closingClubs.map((c) => t('goes.club', { club: c.clubName })),
  ]
  const stays = [
    t('stays.games'),
    ...(p.pastHostedGames > 0 ? [t('stays.hosted', { count: p.pastHostedGames })] : []),
    t('stays.payments'),
    t('stays.ratings'),
    ...(p.venueClaims > 0 ? [t('stays.venues')] : []),
    t('stays.sent'),
  ]
  const list = (items: string[]) => (
    <ul className="points">
      {items.map((i) => (
        <li key={i}>{i}</li>
      ))}
    </ul>
  )
  const props = {
    signInHref: `/${locale}/sign-in?redirect_url=${encodeURIComponent(`/${locale}/profile/account/delete`)}`,
  }
  return (
    <>
      {bar}
      <div className="panels delete-panels">
        <Panel id="goes" title={t('goesTitle')}>
          {list(goes)}
        </Panel>
        <Panel id="stays" title={t('staysTitle')}>
          {list(stays)}
        </Panel>
        {p.owed > 0 && (
          <Panel id="owed" title={t('owedTitle')} tone="attention">
            <p className="mt-2 max-w-prose">{t('owed', { amount: formatVnd(p.owed) })}</p>
          </Panel>
        )}
        <Panel id="end" title={t('subtitle')} className="account-end">
          <AccountTexts>
            {isClerkConfigured() ? (
              <ClerkDeleteAccount {...props} />
            ) : (
              <FakeDeleteAccount {...props} />
            )}
          </AccountTexts>
        </Panel>
      </div>
    </>
  )
}
