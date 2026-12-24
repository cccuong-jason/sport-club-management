import type { ReactNode } from 'react'
import { SportBall } from '@/components/sport-art/SportArt'
import { MAP_H, MAP_W, type Frame, type Layout } from '@/lib/city-map'
import type { AreaView, GameView } from './view'

/*
 * The drawn city with its games on it (ADR 0063; CSS in styles/landing.css): balls where the venues
 * really are, the time at the one that suits, and the kit beside it. Positions are shares of the
 * box, laid out by lib/city-map so nothing covers anything.
 */

const at = ({ x, y }: { x: number; y: number }) => ({
  left: `${((x / MAP_W) * 100).toFixed(2)}%`,
  top: `${((y / MAP_H) * 100).toFixed(2)}%`,
})

export function CityMap({
  drawing,
  frame,
  layout,
  games,
  areas,
  chosen,
  kit,
  going,
  href,
}: {
  /** The city's shapes, drawn by the server. */
  drawing: ReactNode
  frame: Frame
  layout: Layout
  games: ReadonlyMap<string, GameView>
  areas: readonly AreaView[]
  chosen: string | null
  /** The kit nobody wears yet, standing and running. */
  kit: { stand: ReactNode; run: ReactNode }
  /** Which way it is running, if it is. */
  going: 'left' | 'right' | null
  /** Where a game's ball leads: its card, or sign-up when it has none. */
  href: (id: string) => string
}) {
  const scale = 1000 / frame.w
  const pins = layout.best ? [layout.best, ...layout.pins] : layout.pins
  return (
    <>
      <svg viewBox={`0 0 1000 ${Math.round((1000 * MAP_H) / MAP_W)}`} aria-hidden>
        <g
          style={{
            transform: `scale(${scale.toFixed(4)}) translate(${-frame.x.toFixed(1)}px, ${-frame.y.toFixed(1)}px)`,
          }}
        >
          {drawing}
        </g>
      </svg>
      {layout.names.map(({ id, ...p }) => (
        <span key={id} className="map-name" data-on={id === chosen || undefined} style={at(p)}>
          {areas.find((a) => a.id === id)?.label}
        </span>
      ))}
      {layout.me && <i className="map-me" style={at(layout.me)} />}
      <ul>
        {pins.map((p) => {
          const here = p.ids.flatMap((id) => games.get(id) ?? [])
          const top = p === layout.best
          return (
            <li key={p.ids[0]} style={at(p)}>
              <a
                href={href(p.ids[0]!)}
                className="map-pin"
                data-top={top || undefined}
                aria-label={here.map((g) => `${g.label}, ${g.venue}`).join('; ')}
              >
                {p.sports.map((s) => (
                  <SportBall key={s} sport={s} size={top ? 44 : 34} />
                ))}
                {top && <b data-above={layout.best!.above || undefined}>{here[0]?.time}</b>}
              </a>
            </li>
          )
        })}
      </ul>
      <span
        className="map-kit"
        data-going={going ?? undefined}
        style={{ ...at(layout.kit), height: `${((layout.kit.h / MAP_H) * 100).toFixed(1)}%` }}
      >
        {kit.stand}
        {kit.run}
      </span>
    </>
  )
}
