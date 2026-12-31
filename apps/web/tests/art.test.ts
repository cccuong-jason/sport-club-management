import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLAYER_FIGURES } from '@scm/contract'
import { describe, expect, it } from 'vitest'
import { ACTS, perform, type ActId } from '@/components/art/acts'
import { figure, type Part } from '@/components/art/body'
import { classesOf, markup, type Picture } from '@/components/art/draw'
import { FIGURE_CHOICES, figureOf } from '@/components/art/figures'
import { PEOPLE, type PersonId } from '@/components/art/people'
import { castFor, PLAYERS } from '@/components/art/pick'
import { pose } from '@/components/art/pose'
import { portrait } from '@/components/art/portrait'
import { SCENES } from '@/components/art/scenes'
import { lookOf } from '@/components/brand/look'
import en from '@/messages/en.json'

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

  it('a person is known by what they wear, so nobody can be there twice unseen', () => {
    const all = Object.values(PEOPLE).map(classesOf)
    expect(new Set(all).size).toBe(all.length)
  })

  it('nobody wears a star: no famous number, and no purple with gold', () => {
    const worn = [
      ...Object.values(PEOPLE).map((p) => ('number' in p ? p.number : undefined)),
      ...Array.from({ length: 40 }, (_, i) => lookOf(i).number),
    ]
    for (const famous of [8, 10, 23, 24]) expect(worn).not.toContain(famous)
    const css = readFileSync(join(__dirname, '../src/styles/art.css'), 'utf8')
    expect(css.match(/\.art \.kit-plum \{[^}]*\}/)![0]).not.toMatch(/--mark/)
  })

  it('a figure to choose is a number for good; roles are not among them', () => {
    expect(FIGURE_CHOICES.map((f) => f.figure)).toEqual(
      Array.from({ length: PLAYER_FIGURES }, (_, i) => i + 1),
    )
    // A number on record never changes its person.
    expect(FIGURE_CHOICES.map((f) => f.who)).toEqual([
      'striker',
      'veteran',
      'winger',
      'setter',
      'back',
      'student',
      'centre',
      'guard',
      'keeper',
      'smasher',
      'runner',
      'friend',
    ])
    for (const nobody of [null, undefined, 0, 13, 1.5]) expect(figureOf(nobody)).toBeNull()
  })

  it('what a figure is called says nothing about a body or an origin', () => {
    for (const { kit, thing } of FIGURE_CHOICES)
      expect(en.Profile.figure.label).toMatch(
        new RegExp(
          `${kit === 'ink' ? 'other' : kit} \\{.*${thing === 'none' ? 'other' : thing} \\{`,
        ),
      )
    expect(JSON.stringify(en.Profile.figure)).not.toMatch(
      /\b(man|woman|boy|girl|old|young|dark|light|skin|hijab|wheelchair|blade|big|small|grey)\b/i,
    )
  })

  it('nobody stands for a level: the places that ask for one draw the ball', () => {
    const read = (f: string) => readFileSync(join(__dirname, '../src/components', f), 'utf8')
    for (const [place, ball] of [
      ['landing/PickCard.tsx', '<BallForce'],
      ['welcome/Welcome.tsx', '<LevelPicture'],
    ] as const)
      expect(read(place)).toContain(ball)
    for (const f of ['sport-art/BallForce.tsx', 'play/LevelPicture.tsx'])
      expect(read(f)).not.toMatch(/@\/components\/(art|brand)/)
    expect(read('welcome/WelcomeFigure.tsx')).not.toMatch(/level/i)
  })

  it('nothing of the two old icon sets is left', () => {
    const root = join(__dirname, '..')
    const files = readdirSync(join(root, 'src'), { recursive: true, encoding: 'utf8' })
    const old = /lucide|material-symbols/i
    expect(files.filter((f) => old.test(f))).toEqual([])
    const used = files
      .filter((f) => /\.(tsx?|css)$/.test(f))
      .filter((f) => old.test(readFileSync(join(root, 'src', f), 'utf8')))
    expect(used).toEqual([])
    expect(readFileSync(join(root, 'package.json'), 'utf8')).not.toMatch(old)
  })
})
