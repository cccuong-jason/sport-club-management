import { describe, expect, it } from 'vitest'
import { ACTS, perform, portrait, type ActId } from '@/components/art/acts'
import { figure, type Part } from '@/components/art/body'
import { markup, type Picture } from '@/components/art/draw'
import { ICONS, iconSvg, type IconId } from '@/components/art/icons'
import { PEOPLE, type PersonId } from '@/components/art/people'
import { castFor, PLAYERS } from '@/components/art/pick'
import { pose } from '@/components/art/pose'
import { SCENES } from '@/components/art/scenes'

const pictures: [string, Picture][] = [
  ...(Object.keys(ACTS) as ActId[]).map((id): [string, Picture] => [id, perform(id)]),
  ...Object.entries(SCENES).map(([id, make]): [string, Picture] => [`scene ${id}`, make()]),
  ...(Object.keys(PEOPLE) as PersonId[]).map((id): [string, Picture] => [
    `portrait ${id}`,
    portrait(id),
  ]),
]
const shapes = (pic: Picture, c: number): Part[] => pic.layers.flatMap((l) => l.draw(c, c).parts)

describe('the art pack', () => {
  it.each(pictures)(
    '%s keeps its shapes through the whole act, so the rig can move them',
    (_, pic) => {
      const first = shapes(pic, pic.poster).map((p) => `${p.c}${p.g ?? ''}`)
      for (let i = 0; i <= 12; i++) {
        const c = (pic.seconds * i) / 12
        expect(shapes(pic, c).map((p) => `${p.c}${p.g ?? ''}`)).toEqual(first)
        expect(markup(pic, c)).not.toMatch(/NaN|undefined|Infinity/)
      }
    },
  )

  it('a hand sent too far stops at the length of the arm', () => {
    const { joints } = figure(PEOPLE.striker, pose({ gn: 1, nx: 900, ny: -900 }))
    expect(Math.hypot(joints.hand[0] - joints.hip[0], joints.hand[1] - joints.hip[1])).toBeLessThan(
      140,
    )
  })

  it('the picker is stable, never repeats and never puts one colour side by side', () => {
    const seen = new Set<PersonId>()
    for (let i = 0; i < 300; i++) {
      const cast = castFor(`game-${i}`, 3)
      expect(castFor(`game-${i}`, 3)).toEqual(cast)
      expect(new Set(cast).size).toBe(3)
      expect(PEOPLE[cast[0]!].kit).not.toBe(PEOPLE[cast[1]!].kit)
      expect(PEOPLE[cast[1]!].kit).not.toBe(PEOPLE[cast[2]!].kit)
      cast.forEach((p) => seen.add(p))
    }
    expect([...seen].sort()).toEqual([...PLAYERS].sort())
    expect(castFor('x', 2, PLAYERS.slice(1))).toEqual([PLAYERS[0]])
  })

  it('no scene draws the empty kit: it only means a free place', () => {
    for (const make of Object.values(SCENES)) expect(markup(make())).not.toContain('p-ask')
  })

  it('every icon draws in both states', () => {
    for (const id of Object.keys(ICONS) as IconId[])
      for (const filled of [false, true])
        expect(iconSvg(id, { filled })).not.toMatch(/NaN|undefined/)
  })
})
