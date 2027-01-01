import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { existsSync, readFileSync } from 'node:fs'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { CARD_DESIGNS, CARD_SPORTS, SPORT_SKILLS, type StrengthsToPick } from '@scm/contract'
import { ART, backOf, frontOf, skillArt, type CardView } from '@/components/card/art'
import { PickStrengths, toggle } from '@/components/card/PickStrengths'
import { CardFlip, PlayerCard } from '@/components/card/PlayerCard'
import { alphaOf, goodCut, headOf } from '@/lib/card-photo/prepare'

const pickStrengths = vi.hoisted(() => vi.fn())
vi.mock('@/app/[locale]/(main)/games/strengths/actions', () => ({ pickStrengths }))
beforeEach(() => pickStrengths.mockReset().mockResolvedValue({ success: true, code: 'x' }))

const card = (over: Partial<CardView> = {}): CardView => ({
  id: 'c',
  design: 'home_ground',
  sport: 'football',
  colour: null,
  name: 'Minh Khoa',
  position: 'MID',
  score: 82,
  skills: SPORT_SKILLS.football.map((label, i) => ({ label, score: i ? 70 - i : 88 })),
  photo: null,
  figure: '<g data-figure=""/>',
  hint: 'How the scores come.',
  facts: [{ value: '24', label: 'played' }],
  others: [],
  lines: [],
  note: null,
  ...over,
})

describe('the card', () => {
  test('is read once, in words; both drawings are decoration', () => {
    const { container } = render(<PlayerCard card={card()} say="All of it." back />)
    expect(screen.getByText('All of it.')).toBeInTheDocument()
    expect(container.querySelector('.pcard-turn')).toHaveAttribute('aria-hidden', 'true')
    expect(container.querySelectorAll('.pcard-turn > svg')).toHaveLength(2)
  })

  test('the back is reached with the keyboard', async () => {
    render(
      <div className="card-side">
        <PlayerCard card={card()} say="" back />
        <CardFlip label="Back" />
      </div>,
    )
    await userEvent.tab()
    const flip = screen.getByRole('switch', { name: 'Back' })
    expect(flip).toHaveFocus()
    await userEvent.keyboard(' ')
    expect(flip).toBeChecked()
  })

  test('slants one text, the number; a new player has a question mark and no number', () => {
    const { container, rerender } = render(<PlayerCard card={card()} say="" />)
    expect(container.querySelectorAll('.card-num')).toHaveLength(1)
    expect(container.querySelector('.card-num')).toHaveTextContent('82')
    const fresh = SPORT_SKILLS.football.map((label) => ({ label, score: null }))
    rerender(<PlayerCard card={card({ score: null, skills: fresh })} say="" />)
    expect(container.querySelector('.card-num')).toHaveTextContent('?')
    expect(container.querySelector('.pcard-front')!.textContent).not.toMatch(/\d/)
    // No label hangs there without its number.
    expect(container.querySelector('.pcard-front')!.textContent).not.toContain('finishing')
    expect(container.querySelector('.pcard-front')).toHaveTextContent('How the scores come.')
  })

  test('a name cannot put markup on the card', () => {
    const { container } = render(<PlayerCard card={card({ name: '<image href=x>&"' })} say="" />)
    expect(container.querySelector('image')).toBeNull()
  })

  test.each(CARD_SPORTS)('%s has its drawing in a file', (sport) => {
    const marks = readFileSync('public/card/marks.svg', 'utf8')
    expect(marks).toContain(`id="${sport}"`)
    expect(ART.mark(sport)).toContain(`#${sport}"`)
    // And so has each of its six skills.
    const skills = readFileSync(`public/card/skills/${sport}.svg`, 'utf8')
    for (const skill of SPORT_SKILLS[sport]) {
      expect(skills).toContain(`<symbol id="${skill}"`)
      expect(skillArt(sport, skill)).toBe(`/card/skills/${sport}.svg#${skill}`)
    }
  })

  test('both sides are a file of their own too, with a picture and without, in every design', () => {
    const photo = {
      href: '/api/card-photo?v=1&w=2',
      width: 666,
      height: 900,
      cutout: true,
      position: { x: 0.5, y: 0.5, zoom: 1 },
    }
    for (const design of CARD_DESIGNS)
      for (const over of [{}, { photo }, { photo: { ...photo, cutout: false } }]) {
        const view = card({
          design,
          name: 'A & <B>',
          others: [{ sport: 'tennis', count: '3' }],
          ...over,
        })
        for (const side of [frontOf(view), backOf(view)]) {
          const file = `<svg xmlns="http://www.w3.org/2000/svg">${side}</svg>`
          const read = new DOMParser().parseFromString(file, 'image/svg+xml')
          expect(read.querySelector('parsererror')?.textContent, design).toBeUndefined()
        }
      }
  })

  test('the ward map names its source, on the card and in the file', () => {
    for (const design of CARD_DESIGNS) {
      const { container, unmount } = render(<PlayerCard card={card({ design })} say="" />)
      expect(Boolean(container.querySelector('[data-credit]'))).toBe(design === 'around_town')
      unmount()
    }
    expect(readFileSync('public/card/city.svg', 'utf8')).toContain('OpenStreetMap contributors')
  })
})

describe('a picture on the device', () => {
  test('a head is taller than the box around a face', () => {
    const head = headOf({ originX: 100, originY: 100, width: 100, height: 100 })
    expect(head).toEqual({ x: 150, y: 142, height: 140 })
  })
  test('an edge is soft, the rest is clear or full', () => {
    expect([alphaOf(0), alphaOf(0.35), alphaOf(0.8), alphaOf(1)]).toEqual([0, 0, 255, 255])
    // The middle is 127.5, and either side of it is right.
    expect([127, 128]).toContain(alphaOf(0.575))
  })

  const size = { width: 100, height: 100 }
  const face = { x: 50, y: 40, height: 40 }
  const mask = (on: (x: number, y: number) => boolean) =>
    Float32Array.from({ length: 10_000 }, (_, i) => (on(i % 100, Math.floor(i / 100)) ? 1 : 0))
  test('a cut-out has to hold the head and leave something out', () => {
    expect(
      goodCut(
        mask((x) => x > 25 && x < 75),
        size,
        face,
      ),
    ).toBe(true)
    expect(
      goodCut(
        mask(() => false),
        size,
        face,
      ),
    ).toBe(false)
    expect(
      goodCut(
        mask(() => true),
        size,
        face,
      ),
    ).toBe(false)
    expect(
      goodCut(
        mask((x, y) => y > 45),
        size,
        face,
      ),
    ).toBe(false)
  })
  test('the models are our own files', () => {
    for (const file of ['face', 'people'])
      expect(existsSync(`public/vision/${file}.tflite`)).toBe(true)
  })
  test('the library stays at the last version that sends nothing', () => {
    const { dependencies } = JSON.parse(readFileSync('package.json', 'utf8')) as {
      dependencies: Record<string, string>
    }
    expect(dependencies['@mediapipe/tasks-vision']).toBe('0.10.35')
  })
})

describe('strengths after a game', () => {
  const UNTIL = { time: '09:24', date: '02/01' }
  const person = (id: string, skills: string[] = []) =>
    ({ id, displayName: id, relation: 'teammate', skills }) as StrengthsToPick['people'][number]
  const view = (people: StrengthsToPick['people'], peopleLeft = 3): StrengthsToPick => ({
    source: 'game',
    id: 'g',
    sport: 'football',
    startsAt: '2026-12-30T12:00:00Z',
    open: true,
    closesAt: '2027-01-02T12:00:00Z',
    hasCard: true,
    peopleLeft,
    skills: [...SPORT_SKILLS.football],
    people,
  })
  const next = () => screen.getByRole('button', { name: /strengths\.(next|send)$/ })

  test('two at most: a third takes the place of the first', () => {
    expect(toggle(['pace', 'passing'], 'stamina')).toEqual(['passing', 'stamina'])
    expect(toggle(['pace', 'passing'], 'pace')).toEqual(['passing'])
  })

  test('one person after another; the last is sent, then it is done', async () => {
    render(
      <PickStrengths view={view([person('An'), person('Binh')])} clubId={null} until={UNTIL} />,
    )
    expect(next()).toBeDisabled()
    await userEvent.click(screen.getAllByRole('button', { pressed: false })[0]!)
    await userEvent.click(next())
    expect(pickStrengths).toHaveBeenCalledWith('game', 'g', null, 'An', ['finishing'])
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Binh')
    // The focus follows in an effect, which a slow machine runs a moment later.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
    // It cannot be pressed until what was sent has settled, a moment after the next name shows.
    const skip = screen.getByRole('button', { name: /strengths\.skip$/ })
    await waitFor(() => expect(skip).toBeEnabled())
    await userEvent.click(skip)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Card.strengths.sent')
    expect(pickStrengths).toHaveBeenCalledTimes(1)
  })

  test('everybody can be skipped, and nothing is sent', async () => {
    render(<PickStrengths view={view([person('An')])} clubId={null} until={UNTIL} />)
    await userEvent.click(screen.getByRole('button', { name: /strengths\.skip$/ }))
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Card.strengths.skipped')
    expect(pickStrengths).not.toHaveBeenCalled()
  })

  test('after the third person the rest are left out', async () => {
    render(
      <PickStrengths view={view([person('An'), person('Binh')], 1)} clubId={null} until={UNTIL} />,
    )
    await userEvent.click(screen.getAllByRole('button', { pressed: false })[0]!)
    expect(next()).toHaveAccessibleName(/send$/)
    await userEvent.click(next())
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Card.strengths.sent')
  })

  test('a refusal stays on the person and says why', async () => {
    pickStrengths.mockResolvedValue({ success: false, code: 'strengthsClosed' })
    render(<PickStrengths view={view([person('An')])} clubId="club" until={UNTIL} />)
    await userEvent.click(screen.getAllByRole('button', { pressed: false })[0]!)
    await userEvent.click(next())
    expect(screen.getByRole('alert')).toHaveTextContent('strengthsClosed')
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('An')
  })
})
