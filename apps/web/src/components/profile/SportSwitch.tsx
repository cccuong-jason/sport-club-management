import { Icon } from '@/components/icons/Icon'
import { Segmented } from '@/components/layout/parts'
import { SportBall } from '@/components/sport-art/SportArt'

/**
 * The player's sports over their card, as plain links, so the card of each has an address and needs no
 * client code. Up to three stand in one row; from four on they are cells of equal size, four in a row.
 */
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
  return (
    <div
      className="sport-switch"
      data-many={sports.length > 3 || undefined}
      data-sports={sports.length}
      data-add={add ? '' : undefined}
    >
      <Segmented
        label={label}
        grid={sports.length > 3}
        current={current ?? 'add'}
        options={[
          ...sports.map((s) => ({
            id: s.id,
            href: `/profile?sport=${s.id}`,
            label: (
              <>
                <SportBall sport={s.id} size={24} />
                <span>{s.name}</span>
              </>
            ),
          })),
          ...(add
            ? [
                {
                  id: 'add',
                  href: '/profile?add=1',
                  label: (
                    <>
                      <Icon name="plus" className="size-5" />
                      <span className="sr-only">{add}</span>
                    </>
                  ),
                },
              ]
            : []),
        ]}
      />
    </div>
  )
}
