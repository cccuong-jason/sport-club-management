import type { ReactNode } from 'react'
import { getTranslations } from 'next-intl/server'
import type { MapArea } from '@/lib/server/map-area'
import { AreaMark } from './AreaMark'
import { FiltersButton } from './FiltersButton'
import '@/styles/map-areas.css'

/*
 * The Games page's sheet over a chosen area (ADR 0067), drawn on the server: plain links that work
 * without JavaScript. The map island turns `data-nav="area"` and `data-picker` into its
 * own moves (GamesMapShell).
 */

/** The heading's id: the keyboard comes here when another area is chosen. */
export const AREA_HEADING = 'area-name'

/** The area's shape, its name, what is on, and the filters. */
export async function AreaHead({
  area,
  summary,
  besideNames,
  activeFilters,
}: {
  area: MapArea
  summary: string
  /** The neighbours in words: the outline for somebody who does not see the map. */
  besideNames: string
  activeFilters: number
}) {
  const t = await getTranslations('GamesMap')
  const drawn = !area.frame
    ? t('area.noOutline', { name: area.label })
    : besideNames
      ? t('area.drawn', { name: area.label, beside: besideNames })
      : t('area.drawnAlone', { name: area.label })
  return (
    <div className="area-head">
      <div className="area-title" data-long={area.title.length > 12 || undefined}>
        <AreaMark mark={area.mark} />
        <div>
          <h2 id={AREA_HEADING} tabIndex={-1}>
            {area.title}
          </h2>
          <p>{summary}</p>
          <p className={area.frame ? 'sr-only' : undefined}>{drawn}</p>
        </div>
        <FiltersButton
          on={activeFilters > 0}
          label={
            activeFilters > 0
              ? `${t('filters.open')}, ${t('filters.active', { count: activeFilters })}`
              : t('filters.open')
          }
        />
      </div>
      {area.kind === 'province' && (
        <button
          type="button"
          data-picker
          aria-haspopup="dialog"
          className="btn btn-secondary w-full"
        >
          {t('area.choose')}
        </button>
      )}
    </div>
  )
}

/** Nobody plays here yet: what will happen, and where else to look. */
export function NoGames({
  figure,
  title,
  body,
  children,
}: {
  figure: ReactNode
  title: string
  body: string
  /** The ways on: links and the way to create a game. */
  children: ReactNode
}) {
  return (
    <div className="area-none">
      {figure}
      <h3>{title}</h3>
      <p>{body}</p>
      <div>{children}</div>
    </div>
  )
}

/** The areas next to this one, the longest border first, and the way to any other. */
export async function AreaBeside({
  title,
  areas,
  children,
}: {
  title: string
  areas: { code: string; name: string; label: string; href: string; mark: MapArea['mark'] }[]
  children?: ReactNode
}) {
  return (
    <div className="area-beside">
      {areas.length > 0 && (
        <section aria-labelledby="area-beside">
          <h3 id="area-beside">{title}</h3>
          <ul className="area-tiles">
            {areas.map((a) => (
              <li key={a.code}>
                <a href={a.href} data-nav="area" aria-label={a.label}>
                  <AreaMark mark={a.mark} />
                  <span>{a.name}</span>
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}
      {children}
    </div>
  )
}
