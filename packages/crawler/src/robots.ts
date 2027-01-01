import { CrawlError } from './errors'
import type { Http } from './http'

/*
 * robots.txt (RFC 9309), the parts that matter for a polite crawler: groups by
 * user-agent, Allow/Disallow with the longest match winning, '*' and '$'
 * patterns. A missing robots.txt (404) allows everything; a server error
 * disallows (the RFC's "assume complete disallow" for 5xx), and so does a site that refuses to
 * show us its robots.txt (401, 403): a refusal is an answer (ADR 0089).
 */

type Rule = { allow: boolean; pattern: string }
export type Robots = { groups: { agents: string[]; rules: Rule[] }[] }

export function parseRobots(text: string): Robots {
  const groups: Robots['groups'] = []
  let current: Robots['groups'][number] | null = null
  let lastWasAgent = false
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.replace(/#.*$/, '').trim()
    const m = /^([A-Za-z-]+)\s*:\s*(.*)$/.exec(line)
    if (!m) continue
    const key = m[1]!.toLowerCase()
    const value = m[2]!.trim()
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [] }
        groups.push(current)
      }
      current.agents.push(value.toLowerCase())
      lastWasAgent = true
      continue
    }
    lastWasAgent = false
    if (!current) continue
    if (key === 'allow' || key === 'disallow') {
      if (key === 'disallow' && value === '') continue // empty Disallow allows all
      current.rules.push({ allow: key === 'allow', pattern: value })
    }
  }
  return { groups }
}

function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const re = body
    .split('*')
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*')
  return new RegExp(`^${re}${anchored ? '$' : ''}`).test(path)
}

/** Whether `agent` (product token, the brand slug + "-crawler") may fetch `pathWithQuery`. */
export function isAllowed(robots: Robots, agent: string, pathWithQuery: string): boolean {
  const token = agent.toLowerCase()
  const specific = robots.groups.filter((g) =>
    g.agents.some((a) => a !== '*' && token.startsWith(a)),
  )
  const group = specific.length ? specific : robots.groups.filter((g) => g.agents.includes('*'))
  const rules = group.flatMap((g) => g.rules)
  let best: Rule | null = null
  for (const r of rules) {
    if (!matches(r.pattern, pathWithQuery)) continue
    if (
      !best ||
      r.pattern.length > best.pattern.length ||
      (r.pattern.length === best.pattern.length && r.allow)
    ) {
      best = r
    }
  }
  return best ? best.allow : true
}

/** robots.txt answers per origin; a refusal or a failure is never kept. */
export type RobotsCache = Map<string, { at: number; robots: Robots | 'deny' }>

/** Fetches and caches robots.txt per origin, for the life of `cache`. */
export function robotsChecker(
  http: Http,
  agent: string,
  ttlMs = 6 * 3_600_000,
  cache: RobotsCache = new Map(),
) {
  return async function assertAllowed(url: string): Promise<void> {
    const u = new URL(url)
    let entry = cache.get(u.origin)
    if (!entry || Date.now() - entry.at > ttlMs) {
      let robots: Robots | 'deny'
      try {
        const res = await http(`${u.origin}/robots.txt`, { countsAsPage: false, maxBytes: 500_000 })
        robots = parseRobots(res.text())
      } catch (e) {
        if (e instanceof CrawlError && e.code === 'not_found') {
          robots = { groups: [] } // no robots.txt: everything allowed
        } else if (e instanceof CrawlError && (e.retryable || e.code === 'upstream_denied')) {
          throw e // a refusal stops the source; the rest is tried again rather than guessed
        } else {
          robots = 'deny'
        }
      }
      entry = { at: Date.now(), robots }
      cache.set(u.origin, entry)
    }
    if (entry.robots === 'deny' || !isAllowed(entry.robots, agent, u.pathname + u.search)) {
      throw new CrawlError('robots_disallowed', false)
    }
  }
}
