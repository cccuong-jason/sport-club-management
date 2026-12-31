import { Icon, type IconId } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import type { TabId } from '@/lib/nav'

const ICONS: Record<TabId, IconId> = {
  gamesOpen: 'ball',
  gamesMine: 'day',
  mapMine: 'flag',
  venues: 'place',
  mapMeet: 'directions',
  teamsMine: 'team',
  teamsOverview: 'level',
  teamsMembers: 'people',
  teamsEvents: 'training',
  teamsCalendar: 'day',
  teamsVoting: 'medal',
  teamsSeasons: 'trophy',
  teamsFunds: 'wallet',
  teamsReports: 'allChecks',
  profileCard: 'person',
  profileEdit: 'edit',
  profileAccount: 'settings',
}

/** The further pages of a section: a quiet, aligned list, an icon and words each. */
export function PageList({
  title,
  pages,
}: {
  title: string
  pages: { id: TabId; href: string; label: string }[]
}) {
  if (pages.length === 0) return null
  return (
    <nav aria-labelledby="section-pages" className="panel page-list">
      <h2 id="section-pages" className="panel-title">
        {title}
      </h2>
      <ul>
        {pages.map((p) => (
          <li key={p.id}>
            <Link href={p.href}>
              <Icon name={ICONS[p.id]} />
              {p.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  )
}
