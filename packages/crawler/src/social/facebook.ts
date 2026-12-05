import { sha256Hex } from '../candidates'
import { decodeEntities } from '../html'
import type { ParsedSocialPage, SocialItem } from './document'
import { attr, first, find, hasAncestor, parseHtml, textOf, type El } from './dom'
import { venueNameHint } from './names'
import { isFacebookProfileHref, scrubText } from './pii'
import { groupUrl, pageUrl, type SocialTarget } from './targets'

/*
 * Facebook pages as the browser renders them (ADR 0033). Read structurally, so that what we
 * never want is never read:
 * - a post is a top-level element with role="article" (comments are nested articles: skipped);
 * - its text is only its message container (data-ad-preview / data-ad-comet-preview =
 *   "message"); headers with the author's name and avatar are outside it and never read;
 * - inside the message, links to people (mentions) are dropped with their text;
 * - post ids come from post links and become canonical URLs we build ourselves.
 * The about tab is the venue's own text (role="main", without articles).
 */

const isArticle = (el: El) => attr(el, 'role') === 'article'
const isMessage = (el: El) =>
  attr(el, 'data-ad-preview') === 'message' || attr(el, 'data-ad-comet-preview') === 'message'
const dropFromMessage = (el: El) => {
  if (el.tagName === 'a') {
    const href = attr(el, 'href')
    return href !== null && isFacebookProfileHref(href)
  }
  return isArticle(el)
}

function meta(doc: ReturnType<typeof parseHtml>, property: string): string | null {
  const el = first(
    doc,
    (e) => e.tagName === 'meta' && (attr(e, 'property') ?? attr(e, 'name')) === property,
  )
  const v = el ? attr(el, 'content') : null
  return v ? decodeEntities(v).trim() || null : null
}

/** The Page name: og:title (without the " | Facebook" suffix), else the first h1. */
function pageNameOf(doc: ReturnType<typeof parseHtml>): string | null {
  const og = meta(doc, 'og:title')
  if (og) return og.replace(/\s*\|\s*Facebook\s*$/i, '').trim() || null
  const h1 = first(doc, (e) => e.tagName === 'h1')
  return h1 ? textOf(h1).split('\n')[0] || null : null
}

function postTime(article: El): string | null {
  const abbr = first(
    article,
    (e) => e.tagName === 'abbr' && attr(e, 'data-utime') !== null,
    isArticle,
  )
  const utime = abbr ? Number(attr(abbr, 'data-utime')) : NaN
  if (Number.isFinite(utime) && utime > 946_684_800) return new Date(utime * 1000).toISOString()
  const time = first(
    article,
    (e) => e.tagName === 'time' && attr(e, 'datetime') !== null,
    isArticle,
  )
  const t = time ? Date.parse(attr(time, 'datetime')!) : NaN
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

const GROUP_POST = /\/groups\/[^/?#]+\/(?:posts|permalink)\/(\d{5,25})/
const PAGE_POST = /\/[^/?#]+\/posts\/([A-Za-z0-9]{5,80})/
const STORY = /[?&]story_fbid=([A-Za-z0-9]{5,80})/

function postId(article: El, kind: 'group' | 'page'): string | null {
  const links = find(article, (e) => e.tagName === 'a' && attr(e, 'href') !== null, isArticle)
  for (const a of links) {
    const href = attr(a, 'href')!
    const m = kind === 'group' ? GROUP_POST.exec(href) : (PAGE_POST.exec(href) ?? STORY.exec(href))
    if (m) return m[1]!
  }
  return null
}

/** Top-level articles: role=article elements not inside another article. */
function topArticles(doc: ReturnType<typeof parseHtml>): El[] {
  return find(doc, (e) => isArticle(e) && !hasAncestor(e, isArticle), isArticle)
}

export function parseFacebook(
  html: string,
  target: Pick<SocialTarget, 'kind' | 'ref'>,
  view: string,
): ParsedSocialPage {
  const doc = parseHtml(html)
  const skipped: string[] = []
  const items: SocialItem[] = []
  const isGroup = target.kind === 'fb_group'
  const pageName = isGroup ? null : pageNameOf(doc)
  const venueUrl = isGroup ? null : pageUrl(target)

  if (!isGroup && view === 'about') {
    const main =
      first(doc, (e) => attr(e, 'role') === 'main') ?? first(doc, (e) => e.tagName === 'body')
    const text = main ? scrubText(textOf(main, dropFromMessage)) : ''
    if (text) {
      items.push({
        ref: `${venueUrl}/about`,
        kind: 'page_about',
        publishedAt: null,
        text,
        venueOwned: true,
        venueUrl,
        title: pageName,
      })
    } else skipped.push('social_parse_empty')
    return { pageName, readable: true, items, skipped }
  }

  const articles = topArticles(doc)
  const feed = first(doc, (e) => attr(e, 'role') === 'feed')
  const readable = !isGroup || feed !== null || articles.length > 0
  for (const article of articles) {
    const message = first(article, isMessage, isArticle)
    if (!message) {
      skipped.push('social_no_message')
      continue
    }
    const text = scrubText(textOf(message, dropFromMessage))
    if (!text) {
      skipped.push('social_no_message')
      continue
    }
    const id = postId(article, isGroup ? 'group' : 'page') ?? `h${sha256Hex(text).slice(0, 16)}`
    const base = isGroup ? groupUrl(target) : venueUrl!
    items.push({
      ref: `${base}/posts/${id}`,
      kind: isGroup ? 'group_post' : 'page_post',
      publishedAt: postTime(article),
      text,
      venueOwned: !isGroup,
      venueUrl,
      title: isGroup ? venueNameHint(text) : pageName,
    })
  }
  if (readable && articles.length === 0) skipped.push('social_parse_empty')
  return { pageName, readable, items, skipped }
}
