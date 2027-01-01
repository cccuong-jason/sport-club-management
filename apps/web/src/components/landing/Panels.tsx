/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable: next/image would add code and a resize step for nothing */
'use client'

import { useRef, type MouseEvent } from 'react'
import type { FinderSport } from '@/lib/finder'
import { PANELS, playerPicture } from './art'
import { useEffects } from './use-effects'

/*
 * A panel per sport (ADR 0081; styles/landing/sports.css, motion in effects/panels.ts): its player breaks out of it, and a press lights that sport's courts. The
 * second player comes with the effects, which let the two take turns.
 */
export function Panels({
  title,
  names,
  link,
}: {
  title: string
  names: Record<string, string>
  link: (sport: FinderSport) => { href: string; onClick: (e: MouseEvent) => void }
}) {
  const section = useRef<HTMLElement>(null)
  const { moving } = useEffects(
    section,
    () => import('./effects/panels').then((m) => m.startPanels),
    true,
  )
  return (
    <section ref={section} className="lp-sports" aria-labelledby="sports-title">
      <h2 id="sports-title">{title}</h2>
      <ul>
        {PANELS.map(({ sport, first, ...sizes }) => (
          <li key={sport}>
            <a className="lp-panel" data-sport={sport} {...link(sport)}>
              {(moving ? ([first, first === 'm' ? 'w' : 'm'] as const) : ([first] as const)).map(
                (who) => {
                  const [width, height] = sizes[who]
                  return (
                    <img
                      key={who}
                      src={playerPicture(sport, who, false)}
                      srcSet={`${playerPicture(sport, who, true)} ${Math.round(width * 0.6)}w, ${playerPicture(sport, who, false)} ${width}w`}
                      sizes={`(max-width: 37.5em) ${Math.round((238 * width) / height)}px, ${Math.round((442 * width) / height)}px`}
                      width={width}
                      height={height}
                      alt=""
                      loading="lazy"
                      draggable={false}
                      data-first={who === first || undefined}
                    />
                  )
                },
              )}
              <b>{names[sport]}</b>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
