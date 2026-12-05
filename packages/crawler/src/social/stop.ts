import type { SocialHaltReason, SocialPlatform } from '@scm/contract'
import { CrawlError } from '../errors'
import { htmlToText } from '../html'
import { fold } from '../text'
import { phraseMatcher, STOP_MARKERS, type StopMarkers } from './vocabulary'

/*
 * Stop conditions (ADR 0033 hard limits): a checkpoint, a CAPTCHA, a login wall or a
 * rate-limit page halts the platform. We never try to get past one. Checked on every page
 * load and again after scrolling.
 */

/** Thrown when the platform showed a stop page; the platform is halted before it is thrown. */
export class SocialStopError extends CrawlError {
  constructor(readonly reason: SocialHaltReason) {
    super(`social_stop_${reason}`, false)
    this.name = 'SocialStopError'
  }
}

export const isSocialStop = (e: unknown): e is SocialStopError => e instanceof SocialStopError

/** Checked in this order: the most specific signal names the halt. */
const ORDER: readonly SocialHaltReason[] = ['checkpoint', 'captcha', 'rate_limited', 'login_wall']

type Compiled = {
  url: [SocialHaltReason, string[]][]
  html: [SocialHaltReason, string[]][]
  text: [SocialHaltReason, (folded: string) => boolean][]
}

function compile(m: StopMarkers): Compiled {
  const pick = <T>(rec: Partial<Record<SocialHaltReason, T>>) =>
    ORDER.flatMap((r) => (rec[r] ? [[r, rec[r]] as [SocialHaltReason, T]] : []))
  return {
    url: pick(m.url).map(([r, list]) => [r, list.map((s) => s.toLowerCase())]),
    html: pick(m.html).map(([r, list]) => [r, list.map((s) => s.toLowerCase())]),
    text: pick(m.text).map(([r, list]) => [r, phraseMatcher(list)]),
  }
}

const COMPILED: Record<SocialPlatform, Compiled> = {
  facebook: compile(STOP_MARKERS.facebook),
  tiktok: compile(STOP_MARKERS.tiktok),
}

export type PageSeen = { status: number | null; url: string; html: string }

/** The stop reason a loaded page shows, or null when it is an ordinary page. */
export function detectStop(platform: SocialPlatform, page: PageSeen): SocialHaltReason | null {
  if (page.status === 429) return 'rate_limited'
  const c = COMPILED[platform]
  let path = ''
  try {
    const u = new URL(page.url)
    path = `${u.pathname}${u.search}`.toLowerCase()
  } catch {
    path = page.url.toLowerCase()
  }
  const html = page.html.toLowerCase()
  const text = fold(htmlToText(page.html))
  for (const reason of ORDER) {
    if (c.url.some(([r, list]) => r === reason && list.some((m) => path.includes(m)))) {
      return reason
    }
    if (c.html.some(([r, list]) => r === reason && list.some((m) => html.includes(m)))) {
      return reason
    }
    if (c.text.some(([r, match]) => r === reason && match(text))) return reason
  }
  return null
}
