/* eslint-disable @next/next/no-img-element -- the files are already sized, versioned and immutable: next/image would add code and a resize step for nothing */
'use client'

import { useRef, type MouseEvent } from 'react'
import type { FinderSport } from '@/lib/finder'
import { PANELS, playerPicture } from './art'
import { Picture } from './Picture'
import { placeArt } from './story-art'
import { useEffects } from './use-effects'

/*
 * A panel per sport on its own court (ADR 0081; styles/landing/sports.css, motion in effects/panels.ts): its player
 * breaks out of it, and a press lights that sport's courts. The second player comes with the effects,
 * which let the two take turns.
 */
export function Panels({
  title,
  body,
  names,
  link,
}: {
  title: string
  body: string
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
      <svg
        className="lp-marks"
        viewBox="0 0 1440 1500"
        preserveAspectRatio="xMidYMin slice"
        aria-hidden
      >
        <path d="M-60 250L760 -80M-60 1180L1560 520M420 1600L1100 -60M1020 -40L1330 190L1560 90" />
        <ellipse cx="790" cy="840" rx="330" ry="210" transform="rotate(-24 790 840)" />
      </svg>
      <h2 id="sports-title">{title}</h2>
      <p className="lp-lead">{body}</p>
      <ul>
        {PANELS.map(({ sport, first, ...sizes }) => (
          <li key={sport}>
            <a className="lp-panel" data-sport={sport} {...link(sport)}>
              <span className="lp-place" aria-hidden>
                <Picture art={placeArt(sport)} sizes="(max-width: 56.25em) 300px, 480px" />
                <i />
              </span>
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
