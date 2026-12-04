import viJson from '../../../config/inquiry-agent-messages.vi.json'
import { fnv1a } from './safety'

/*
 * The agent's message catalog (ADR 0032). Everything the agent sends is rendered from
 * these fragments: the copy lives in config/inquiry-agent-messages.vi.json (message
 * templates, the one data file besides the web catalogs allowed to hold Vietnamese,
 * ADR 0013), never in code and never written by a model. Params are only the brand name
 * and the venue's name, so the agent cannot state a fact, promise or price.
 */

export const AGENT_FRAGMENT_KEYS = [
  'greeting.first',
  'greeting.followup',
  'ack.thanks',
  'ask.operating',
  'ask.pitch_types',
  'ask.prices',
  'ask.opening_hours',
  'ask.booking_contact',
  'closing.thanks',
  'closing.venue_closed',
  'offscript.who_are_you',
  'offscript.complaint',
  'offscript.sales_pitch',
  'offscript.money_or_deal',
  'offscript.question',
  'opt_out.ack',
  'wrong_number.apology',
] as const
export type AgentFragmentKey = (typeof AGENT_FRAGMENT_KEYS)[number]

/** Placeholders a fragment may use. */
export const AGENT_PARAMS = ['brand', 'venueName'] as const
export type AgentParam = (typeof AGENT_PARAMS)[number]

export type AgentCatalog = {
  version: number
  locale: string
  /** The product's display name as venues see it (= Brand.name in the web catalog). */
  brand: string | null
  fragments: Record<AgentFragmentKey, readonly string[]>
}

const PLACEHOLDER = /\{([a-zA-Z]+)\}/g

/** Validates a catalog file: every key, non-empty variants, known placeholders only. */
export function parseAgentCatalog(json: unknown): AgentCatalog {
  const o = (json ?? {}) as Record<string, unknown>
  const fail = (what: string): never => {
    throw new Error(`inquiry-agent catalog: ${what}`)
  }
  if (!Number.isInteger(o.version) || (o.version as number) < 1) fail('version must be >= 1')
  if (typeof o.locale !== 'string' || o.locale === '') fail('locale is required')
  if (o.brand !== undefined && (typeof o.brand !== 'string' || o.brand.trim() === '')) {
    fail('brand must be a non-empty string')
  }
  const f = (o.fragments ?? {}) as Record<string, unknown>
  const extra = Object.keys(f).filter(
    (k) => !(AGENT_FRAGMENT_KEYS as readonly string[]).includes(k),
  )
  if (extra.length > 0) fail(`unknown fragments: ${extra.join(', ')}`)
  const fragments = {} as Record<AgentFragmentKey, readonly string[]>
  for (const key of AGENT_FRAGMENT_KEYS) {
    const v = f[key]
    if (!Array.isArray(v) || v.length === 0) fail(`${key} needs at least one variant`)
    for (const text of v as unknown[]) {
      if (typeof text !== 'string' || text.trim() === '' || text.length > 600) {
        fail(`${key} has an empty or overlong variant`)
      }
      for (const m of (text as string).matchAll(PLACEHOLDER)) {
        if (!(AGENT_PARAMS as readonly string[]).includes(m[1]!)) {
          fail(`${key} uses unknown placeholder {${m[1]}}`)
        }
      }
    }
    fragments[key] = v as string[]
  }
  return {
    version: o.version as number,
    locale: o.locale as string,
    brand: (o.brand as string | undefined) ?? null,
    fragments,
  }
}

/** The catalog the agent sends from (Vietnamese). */
export const AGENT_CATALOG: AgentCatalog = parseAgentCatalog(viJson)

/** What to send: which fragments, in order (rendered one per line). */
export type MessagePlan = { fragments: readonly AgentFragmentKey[] }

export type RenderedMessage = {
  text: string
  /** `key#variant` of every fragment used. */
  fragments: string[]
  catalogVersion: number
}

/** Collapses whitespace, drops control characters and caps the length of a venue name. */
export function cleanVenueName(name: string): string {
  const plain = [...name]
    .map((c) => {
      const n = c.codePointAt(0)!
      return n < 32 || n === 127 ? ' ' : c
    })
    .join('')
  return plain.replace(/\s+/g, ' ').trim().slice(0, 120)
}

/**
 * Renders a plan. Variants are picked from a hash of the conversation id, the fragment
 * and the turn: the same conversation never repeats itself word for word, different venues
 * get different wordings, and a re-render gives the same text.
 */
export function renderAgentMessage(
  plan: MessagePlan,
  ctx: { conversationId: string; turn: number; venueName: string; brand?: string },
  catalog: AgentCatalog = AGENT_CATALOG,
): RenderedMessage {
  if (plan.fragments.length === 0) throw new Error('A message needs at least one fragment')
  const brand = ctx.brand ?? catalog.brand
  if (!brand) throw new Error('inquiry-agent catalog: no brand name')
  const values: Record<AgentParam, string> = {
    brand,
    venueName: cleanVenueName(ctx.venueName),
  }
  const used: string[] = []
  const lines = plan.fragments.map((key) => {
    const variants = catalog.fragments[key]
    const i = fnv1a(`${ctx.conversationId}:${key}:${ctx.turn}`) % variants.length
    used.push(`${key}#${i}`)
    return variants[i]!.replace(PLACEHOLDER, (_m, p: string) => values[p as AgentParam])
  })
  return { text: lines.join('\n'), fragments: used, catalogVersion: catalog.version }
}
