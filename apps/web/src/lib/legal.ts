/*
 * What only the owner can say about the privacy and terms pages (ADR 0096). This is the one place for it.
 *
 * While a value is null, the two pages answer "not found" and no link leads to them, so nothing
 * unfinished goes live. Fill in all four, have the pages checked, and both open by themselves.
 * Code holds no Vietnamese letters (ADR 0013): write them as escapes, such as `\u1ea1`.
 */

export type LegalValues = {
  /** The person or group that answers for the data, as it should stand on the page. */
  responsible: string | null
  /** An email address somebody reads on every working day: the law gives 2 working days to answer. */
  contactEmail: string | null
  /** The youngest age for an account, in years. */
  minimumAge: number | null
  /** The day the pages go live, `YYYY-MM-DD`. A changed text gets a new day. */
  effectiveFrom: string | null
}

export const LEGAL_VALUES: LegalValues = {
  responsible: null, // TO FILL IN by the owner
  contactEmail: null, // TO FILL IN by the owner
  minimumAge: null, // TO FILL IN by the owner
  effectiveFrom: null, // TO FILL IN by the owner
}

/**
 * Clerk runs as a development instance until the site has its own domain, and the privacy page says so.
 * On a production instance set this to false: that sentence goes, and nothing else has to change.
 */
export const CLERK_TRIAL: boolean = true

export type LegalPage = 'privacy' | 'terms'
/** `draft`: for review only, with the open places marked and a line that says so. */
export type LegalState = 'public' | 'draft' | 'hidden'

/** Public once every value is there. A draft is shown only where the gallery is (ADR 0051). */
export function legalState(
  values: LegalValues = LEGAL_VALUES,
  review = process.env.COMPONENT_GALLERY === 'true',
): LegalState {
  if (Object.values(values).every((v) => v !== null && v !== '')) return 'public'
  return review ? 'draft' : 'hidden'
}

type Section = { id: string; text: readonly string[]; list?: readonly string[] }

/** Kinds of data on the privacy page, each with what, why, who and how long. */
export const DATA_KINDS = [
  'account',
  'profile',
  'tastes',
  'games',
  'team',
  'card',
  'notices',
  'technical',
] as const

/** The parts of each page in order, and the keys of their sentences under `Legal.<page>.sections`. */
export const LEGAL_SECTIONS: Record<LegalPage, readonly Section[]> = {
  privacy: [
    { id: 'who', text: ['a', 'b', 'c'] },
    { id: 'data', text: ['a'] },
    { id: 'location', text: ['a', 'b', 'c', 'd', 'e', 'f'] },
    {
      id: 'browser',
      text: ['a'],
      list: ['session', 'club', 'locale', 'theme', 'area', 'tab', 'offline'],
    },
    {
      id: 'others',
      text: ['own'],
      list: ['clerk', ...(CLERK_TRIAL ? ['clerkTrial'] : []), 'cloudflare', 'map', 'google'],
    },
    { id: 'removal', text: ['a', 'b', 'c', 'd', 'e'] },
    { id: 'rights', text: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
    { id: 'children', text: ['a', 'b', 'c', 'd'] },
    { id: 'venue', text: ['a', 'b', 'c', 'd', 'e'] },
    { id: 'changes', text: ['a'] },
  ],
  terms: [
    { id: 'about', text: ['a', 'b'] },
    { id: 'people', text: ['a', 'b', 'c'] },
    { id: 'games', text: ['a', 'b', 'c'] },
    { id: 'money', text: ['a', 'b', 'c'] },
    { id: 'conduct', text: [], list: ['a', 'b', 'c', 'd', 'e'] },
    { id: 'pictures', text: ['a', 'b', 'c', 'd'] },
    { id: 'venues', text: ['a', 'b', 'c'] },
    { id: 'suspension', text: ['a', 'b', 'c'] },
    { id: 'service', text: ['a', 'b', 'c'] },
    { id: 'changes', text: ['a', 'b', 'c'] },
  ],
}
