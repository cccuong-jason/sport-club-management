import { Icon } from '@/components/icons/Icon'
import { Link } from '@/i18n/routing'
import { FlatBall } from './FlatBall'

/** The player's sports as plain links, so the card of each has an address and needs no client code. */
export function SportSwitch({
  label,
  sports,
  current,
  add,
}: {
  label: string
  sports: { id: string; name: string }[]
  /** Null while one is being added. */
  current: string | null
  /** The way to another sport; null when there is none left. */
  add: string | null
}) {
  const many = sports.length + (add ? 1 : 0) > 4
  return (
    <nav aria-label={label}>
      <ul className="sport-switch" data-many={many || undefined}>
        {sports.map((s) => (
          <li key={s.id}>
            <Link
              href={`/profile?sport=${s.id}`}
              scroll={false}
              aria-current={s.id === current ? 'true' : undefined}
            >
              <FlatBall sport={s.id} />
              <span>{s.name}</span>
            </Link>
          </li>
        ))}
        {add && (
          <li>
            <Link
              href="/profile?add=1"
              scroll={false}
              aria-current={current === null ? 'true' : undefined}
            >
              <Icon name="plus" className="icon-add" />
              <span>{add}</span>
            </Link>
          </li>
        )}
      </ul>
    </nav>
  )
}
