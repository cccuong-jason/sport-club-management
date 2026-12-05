import keywords from '../config/keywords.vi.json'
import { alternation, fold } from './text'

/*
 * Small, dependency-free HTML helpers. They do not build a DOM: crawled pages
 * are only read for text, a few meta tags, dates and image links.
 */

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code =
        e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e.toLowerCase()] ?? m
  })
}

/** Visible text of a page, one block per line, without scripts, styles and markup. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<(script|style|noscript|template|svg|iframe)\b[\s\S]*?<\/\1\s*>/gi, ' ')
      .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article|\/table)\b[^>]*>/gi, '\n')
      .replace(/<\/t[dh]\s*>/gi, ' | ')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? '') : null
}

function metaContent(html: string, keys: string[]): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = (attr(tag, 'property') ?? attr(tag, 'name') ?? attr(tag, 'itemprop'))?.toLowerCase()
    if (key && keys.includes(key)) {
      const v = attr(tag, 'content')?.trim()
      if (v) return v
    }
  }
  return null
}

export function pageTitle(html: string): string | null {
  const og = metaContent(html, ['og:site_name', 'og:title'])
  if (og) return og
  const t = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1]
  return t ? decodeEntities(t).replace(/\s+/g, ' ').trim() || null : null
}

function toIso(v: string | null | undefined): string | null {
  if (!v) return null
  const d = new Date(v.trim())
  if (Number.isNaN(d.getTime())) return null
  const y = d.getUTCFullYear()
  if (y < 2000 || d.getTime() > Date.now() + 86_400_000) return null
  return d.toISOString()
}

/**
 * The date a page says it was published or last updated, when it says so:
 * article:published_time / modified meta, JSON-LD datePublished/dateModified,
 * or the first <time datetime>. Null when none is found or it is implausible.
 */
export function detectPublishedAt(html: string): string | null {
  const meta = metaContent(html, [
    'article:published_time',
    'og:published_time',
    'datepublished',
    'date',
    'pubdate',
    'publishdate',
    'article:modified_time',
    'og:updated_time',
    'datemodified',
  ])
  const fromMeta = toIso(meta)
  if (fromMeta) return fromMeta
  const ld = /"date(?:Published|Modified)"\s*:\s*"([^"]+)"/.exec(html)?.[1]
  const fromLd = toIso(ld)
  if (fromLd) return fromLd
  const time = /<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["']/i.exec(html)?.[1]
  return toIso(time)
}

const IMAGE_HINT = new RegExp(alternation(keywords.imageHints))

/**
 * Images that look like price boards: the hint words appear in the src, alt
 * or title. Absolute URLs, unique, at most `limit`.
 */
export function findPriceBoardImages(html: string, baseUrl: string, limit: number): string[] {
  const out: string[] = []
  for (const tag of html.match(/<img\b[^>]*>/gi) ?? []) {
    const src = attr(tag, 'src') ?? attr(tag, 'data-src')
    if (!src || src.startsWith('data:')) continue
    const label = fold(`${src} ${attr(tag, 'alt') ?? ''} ${attr(tag, 'title') ?? ''}`)
    if (!IMAGE_HINT.test(label)) continue
    let abs: string
    try {
      abs = new URL(src, baseUrl).toString()
    } catch {
      continue
    }
    if (!out.includes(abs)) out.push(abs)
    if (out.length >= limit) break
  }
  return out
}

// ---------------------------------------------------------------------------------------
// Element lookup without a DOM: enough for the server-rendered directory pages we parse.

export type ElementQuery = {
  tag?: string
  /** Every class listed must be on the element. */
  cls?: string | string[]
  id?: string | RegExp
  /** An attribute that must be present (any value), or equal to the given value. */
  attr?: [string, string | RegExp | null]
}

const VOID = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'source',
  'track',
  'wbr',
])

function startMatches(tagHtml: string, name: string, q: ElementQuery): boolean {
  if (q.tag && name !== q.tag.toLowerCase()) return false
  if (q.cls) {
    const have = (attr(tagHtml, 'class') ?? '').split(/\s+/)
    for (const c of Array.isArray(q.cls) ? q.cls : [q.cls]) if (!have.includes(c)) return false
  }
  if (q.id !== undefined) {
    const id = attr(tagHtml, 'id')
    if (id === null || (typeof q.id === 'string' ? id !== q.id : !q.id.test(id))) return false
  }
  if (q.attr) {
    const v = attr(tagHtml, q.attr[0])
    if (v === null) return false
    const want = q.attr[1]
    if (want !== null && (typeof want === 'string' ? v !== want : !want.test(v))) return false
  }
  return true
}

/** Comments out of the way: commented-out markup must not match. */
const stripComments = (html: string) =>
  html.replace(/<!--[\s\S]*?-->/g, (m) => ' '.repeat(m.length))

/**
 * Outer HTML of every element matching the query, in document order (nested matches too).
 * The end tag is found by counting nested tags of the same name; an unclosed element ends at
 * the end of the input.
 */
export function findElements(html: string, q: ElementQuery): string[] {
  const src = stripComments(html)
  const out: string[] = []
  const start = /<([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*>/g
  for (const m of src.matchAll(start)) {
    const name = m[1]!.toLowerCase()
    if (!startMatches(m[0], name, q)) continue
    const from = m.index
    if (VOID.has(name) || m[0].endsWith('/>')) {
      out.push(src.slice(from, from + m[0].length))
      continue
    }
    const tags = new RegExp(`<(/?)${name}\\b[^>]*>`, 'gi')
    tags.lastIndex = from + m[0].length
    let depth = 1
    let end = src.length
    for (let t = tags.exec(src); t; t = tags.exec(src)) {
      if (t[0].endsWith('/>')) continue
      depth += t[1] ? -1 : 1
      if (depth === 0) {
        end = t.index + t[0].length
        break
      }
    }
    out.push(src.slice(from, end))
  }
  return out
}

export const findElement = (html: string, q: ElementQuery): string | null =>
  findElements(html, q)[0] ?? null

/** Text of a fragment: markup removed, entities decoded, whitespace collapsed. */
export function innerText(fragment: string | null | undefined): string {
  if (!fragment) return ''
  return htmlToText(fragment)
    .replace(/\s*\n\s*/g, ' ')
    .trim()
}

/** An attribute of the first tag of a fragment. */
export function attrOf(fragment: string | null | undefined, name: string): string | null {
  if (!fragment) return null
  const tag = /<[a-zA-Z][^>]*>/.exec(fragment)?.[0]
  return tag ? attr(tag, name) : null
}

/** Every JSON-LD object on the page (arrays and @graph flattened); invalid blocks are skipped. */
export function jsonLd(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = []
  const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  const push = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(push)
    else if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>
      if (Array.isArray(o['@graph'])) (o['@graph'] as unknown[]).forEach(push)
      else out.push(o)
    }
  }
  for (const m of html.matchAll(re)) {
    try {
      push(JSON.parse(m[1]!.trim()))
    } catch {
      // a broken block on someone's page is not our failure
    }
  }
  return out
}

/** Removes every <script> element (used before storing pages whose scripts carry personal data). */
export const stripScripts = (html: string) =>
  html.replace(/<script\b[\s\S]*?<\/script\s*>/gi, '<script></script>')

/** Absolute http(s) URL, or null. */
export function absoluteUrl(href: string | null | undefined, base: string): string | null {
  if (!href) return null
  try {
    const u = new URL(decodeEntities(href.trim()), base)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}
