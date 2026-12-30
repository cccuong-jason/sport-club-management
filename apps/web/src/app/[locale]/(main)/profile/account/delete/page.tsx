import '@/styles/account.css'
import { getAccountDeletionPreview, type AccountBlocker } from '@scm/core'
import { getLocale, getTranslations } from 'next-intl/server'
import { AccountTexts } from '@/components/account/AccountTexts'
import { ClerkDeleteAccount, FakeDeleteAccount } from '@/components/account/delete-hosts'
import { ProfileTop } from '@/components/profile/ProfileTop'
import { Link } from '@/i18n/routing'
import { isClerkConfigured } from '@/lib/clerk-env'
import { formatDate, formatTime, formatVnd } from '@/lib/format'
import { getDb } from '@/lib/server/db'
import { loadPlayerSports } from '@/lib/server/player-sports'
import { requireSession } from '@/lib/server/session'

export async function generateMetadata() {
  const t = await getTranslations('Account.delete')
  return { title: t('title') }
}

/** Before the account goes (ADR 0069): what still depends on it, or what goes and what stays. */
export default async function DeleteAccountPage() {
  const session = await requireSession()
  const p = await getAccountDeletionPreview(await getDb(), { userId: session.userId })
  const [t, locale, { main }] = await Promise.all([
    getTranslations('Account.delete'),
    getLocale(),
    loadPlayerSports(session),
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
  const back = (
    <Link href="/profile/account" className="btn btn-secondary">
      {t('back')}
    </Link>
  )

  if (p.blockers.length > 0)
    return (
      <>
        <ProfileTop sport={main} title={t('title')} />
        <div className="profile-body">
          <section aria-labelledby="first" className="profile-panel" data-kind="white">
            <h2 id="first">{t('firstTitle')}</h2>
            <p className="mt-2 max-w-prose text-muted-foreground">{t('firstBody')}</p>
            <ul className="account-blockers">
              {p.blockers.map(blocker).map((b) => (
                <li key={b.key}>
                  <p>{b.text}</p>
                  <Link href={b.href} className="btn btn-secondary">
                    {b.label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          <div>{back}</div>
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
      <ProfileTop sport={main} title={t('title')}>
        <p className="profile-mail">{t('subtitle')}</p>
      </ProfileTop>
      <div className="delete-body profile-body">
        <section aria-labelledby="goes" className="profile-panel" data-kind="white">
          <h2 id="goes">{t('goesTitle')}</h2>
          {list(goes)}
        </section>
        <section aria-labelledby="stays" className="profile-panel" data-kind="plain">
          <h2 id="stays">{t('staysTitle')}</h2>
          {list(stays)}
        </section>
        {p.owed > 0 && (
          <section aria-labelledby="owed" className="profile-panel" data-kind="accent">
            <h2 id="owed">{t('owedTitle')}</h2>
            <p className="mt-3 max-w-prose">{t('owed', { amount: formatVnd(p.owed) })}</p>
          </section>
        )}
        <div className="delete-end">
          <AccountTexts>
            {isClerkConfigured() ? (
              <ClerkDeleteAccount {...props} />
            ) : (
              <FakeDeleteAccount {...props} />
            )}
          </AccountTexts>
          {back}
        </div>
      </div>
    </>
  )
}
