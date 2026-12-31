import { createTranslator } from 'next-intl'
import { expect, test, vi } from 'vitest'
import { sayOf } from '@/components/match/card-text'
import en from '@/messages/en.json'

vi.unmock('next-intl')

const t = createTranslator({ locale: 'en', messages: en, namespace: 'Lead.game' })
const say = (over: object) =>
  sayOf(
    { sport: 'tennis', levelMin: 2, levelMax: 4, levelGap: null, wanted: [], ...over },
    t as never,
    'en',
  )

test('a card says for whom the game is, and compares only with a known level', () => {
  expect(say({})).toBe('This tennis game suits players of levels 2 to 4.')
  expect(say({ levelMax: 2 })).toBe('This tennis game suits players of level 2.')
  expect(say({ levelMin: 1, levelMax: 5, levelGap: 0 })).toBe(
    'This tennis game suits players of any level.',
  )
  expect(say({ levelGap: 0 })).toBe(
    `This tennis game suits players of levels 2 to 4. ${en.Lead.game.fits}`,
  )
})

test('the positions still wanted are one list', () => {
  expect(say({ sport: 'football', wanted: ['midfielder', 'forward'] })).toBe(
    'This football game suits players of levels 2 to 4 and is looking for midfielder and forward.',
  )
})
