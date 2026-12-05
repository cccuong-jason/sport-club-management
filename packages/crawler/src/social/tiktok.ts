import type { ParsedSocialPage, SocialItem } from './document'
import { attr, find, parseHtml, scriptText } from './dom'
import { looksLikeVenueAccount } from './names'
import { scrubText } from './pii'
import { profileUrl, type SocialTarget } from './targets'

/*
 * TikTok pages (ADR 0033): only the page data the HTML already carries
 * (__UNIVERSAL_DATA_FOR_REHYDRATION__ or SIGI_STATE). We read accounts (handle, nickname, bio)
 * and items (caption, on-screen text stickers, time); videos are never downloaded and
 * TikTok's private APIs are never called. Items and bios of accounts that do not look like a
 * venue are dropped before anything is stored; for a configured profile the owner has vetted
 * the account. Private accounts are skipped.
 */

type Account = { handle: string; nickname: string | null; bio: string | null; private: boolean }
type Item = {
  id: string
  caption: string
  stickers: string[]
  createTime: number | null
  author: Account | string
}

const PAGE_DATA = new Set(['__UNIVERSAL_DATA_FOR_REHYDRATION__', 'SIGI_STATE'])
const MAX_DEPTH = 12

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)

function account(v: unknown): Account | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const handle = str(o.uniqueId)
  if (!handle || !/^[A-Za-z0-9._]{2,24}$/.test(handle)) return null
  return {
    handle,
    nickname: str(o.nickname),
    bio: str(o.signature),
    private: o.privateAccount === true || o.secret === true,
  }
}

function stickers(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  return v.flatMap((s) => {
    const texts = (s as { stickerText?: unknown })?.stickerText
    return Array.isArray(texts) ? texts.filter((t): t is string => typeof t === 'string') : []
  })
}

function item(v: unknown): Item | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const id = typeof o.id === 'string' ? o.id : null
  if (!id || !/^\d{6,25}$/.test(id) || typeof o.desc !== 'string') return null
  const author = typeof o.author === 'string' ? o.author : account(o.author)
  if (!author) return null
  const t = Number(o.createTime)
  return {
    id,
    caption: o.desc,
    stickers: stickers(o.stickersOnItem),
    createTime: Number.isFinite(t) && t > 946_684_800 ? t : null,
    author,
  }
}

/** Walks the page data for accounts and items, wherever the page nests them. */
function collect(data: unknown) {
  const accounts = new Map<string, Account>()
  const items = new Map<string, Item>()
  // Item authors are often partial copies of the account: merge, never lose a field.
  const keep = (a: Account) => {
    const key = a.handle.toLowerCase()
    const prev = accounts.get(key)
    accounts.set(key, {
      handle: a.handle,
      nickname: a.nickname ?? prev?.nickname ?? null,
      // The longer bio wins: item authors may carry a shortened copy.
      bio: (a.bio?.length ?? 0) >= (prev?.bio?.length ?? 0) ? a.bio : (prev?.bio ?? null),
      private: a.private || (prev?.private ?? false),
    })
  }
  const walk = (v: unknown, depth: number) => {
    if (depth > MAX_DEPTH || !v || typeof v !== 'object') return
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1)
      return
    }
    const it = item(v)
    if (it) {
      items.set(it.id, it)
      if (typeof it.author !== 'string') keep(it.author)
      return
    }
    const acc = account(v)
    if (acc && ('signature' in v || 'nickname' in v)) keep(acc)
    for (const x of Object.values(v)) walk(x, depth + 1)
  }
  walk(data, 0)
  return { accounts, items }
}

export function parseTiktok(
  html: string,
  target: Pick<SocialTarget, 'kind' | 'ref'>,
): ParsedSocialPage {
  const doc = parseHtml(html)
  const skipped: string[] = []
  const scripts = find(doc, (e) => e.tagName === 'script' && PAGE_DATA.has(attr(e, 'id') ?? ''))
  const found = { accounts: new Map<string, Account>(), items: new Map<string, Item>() }
  for (const s of scripts) {
    let data: unknown
    try {
      data = JSON.parse(scriptText(s)) as unknown
    } catch {
      skipped.push('social_page_data_invalid')
      continue
    }
    const c = collect(data)
    for (const [k, a] of c.accounts) found.accounts.set(k, a)
    for (const [k, i] of c.items) found.items.set(k, i)
  }

  const profile = target.kind === 'tiktok_profile' ? target.ref.toLowerCase() : null
  const vetted = (a: Account) =>
    !a.private && (a.handle.toLowerCase() === profile || (!profile && looksLikeVenueAccount(a)))
  const items: SocialItem[] = []

  const owner = profile ? found.accounts.get(profile) : undefined
  if (owner && vetted(owner) && owner.bio) {
    const text = scrubText(owner.bio)
    if (text) {
      items.push({
        ref: profileUrl(owner.handle),
        kind: 'tiktok_profile',
        publishedAt: null,
        text,
        venueOwned: true,
        venueUrl: profileUrl(owner.handle),
        title: owner.nickname,
      })
    }
  }
  for (const it of found.items.values()) {
    const author =
      typeof it.author === 'string' ? found.accounts.get(it.author.toLowerCase()) : it.author
    if (!author || !vetted(author)) {
      skipped.push('social_not_venue_account')
      continue
    }
    const text = scrubText([it.caption, ...it.stickers].join('\n'))
    if (!text) {
      skipped.push('social_no_message')
      continue
    }
    items.push({
      ref: `${profileUrl(author.handle)}/video/${it.id}`,
      kind: 'tiktok_video',
      publishedAt: it.createTime ? new Date(it.createTime * 1000).toISOString() : null,
      text,
      venueOwned: true,
      venueUrl: profileUrl(author.handle),
      title: author.nickname,
    })
  }
  if (scripts.length === 0 || items.length === 0) skipped.push('social_parse_empty')
  return { pageName: owner?.nickname ?? null, readable: true, items, skipped }
}
