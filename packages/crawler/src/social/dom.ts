import { parse, type DefaultTreeAdapterTypes as T } from 'parse5'

/*
 * A few read-only DOM helpers over parse5 (spec-compliant HTML parsing) for the social
 * parsers. They never execute anything: rendered HTML from the browser is only read.
 */

export type El = T.Element
type Node = T.ChildNode | T.Document

export const parseHtml = (html: string): T.Document => parse(html)

const isElement = (n: unknown): n is El =>
  typeof n === 'object' && n !== null && 'tagName' in n && 'attrs' in n

export function attr(el: El, name: string): string | null {
  return el.attrs.find((a) => a.name === name)?.value ?? null
}

function children(n: Node): T.ChildNode[] {
  if (isElement(n) && n.tagName === 'template') return (n as T.Template).content.childNodes
  return 'childNodes' in n ? n.childNodes : []
}

/** Elements under `root` in document order, not descending into elements `skip` accepts. */
export function elements(root: Node, skip?: (el: El) => boolean): El[] {
  const out: El[] = []
  const stack: Node[] = [...children(root)].reverse()
  while (stack.length) {
    const n = stack.pop()!
    if (!isElement(n)) continue
    out.push(n)
    if (skip?.(n)) continue
    stack.push(...[...children(n)].reverse())
  }
  return out
}

export function find(root: Node, pred: (el: El) => boolean, skip?: (el: El) => boolean) {
  return elements(root, skip).filter(pred)
}

export function first(root: Node, pred: (el: El) => boolean, skip?: (el: El) => boolean) {
  return elements(root, skip).find(pred) ?? null
}

/** True when an ancestor of `el` (not `el` itself) matches, up to (not including) `stop`. */
export function hasAncestor(el: El, pred: (el: El) => boolean, stop?: Node | null): boolean {
  let p = el.parentNode
  while (p && p !== stop) {
    if (isElement(p) && pred(p)) return true
    p = 'parentNode' in p ? p.parentNode : null
  }
  return false
}

const BLOCK = new Set([
  'address',
  'article',
  'blockquote',
  'br',
  'dd',
  'div',
  'dl',
  'dt',
  'figcaption',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'tbody',
  'td',
  'th',
  'tr',
  'ul',
])
const HIDDEN = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'img', 'video'])

/**
 * Visible text of `root`, one block per line. `dropElement` removes an element and its text
 * (mentions of people, nested comments).
 */
export function textOf(root: Node, dropElement?: (el: El) => boolean): string {
  const parts: string[] = []
  const visit = (n: Node) => {
    for (const c of children(n)) {
      if (c.nodeName === '#text') {
        parts.push((c as T.TextNode).value.replace(/\s+/g, ' '))
        continue
      }
      if (!isElement(c) || HIDDEN.has(c.tagName) || dropElement?.(c)) continue
      const block = BLOCK.has(c.tagName)
      if (block) parts.push('\n')
      visit(c)
      if (block) parts.push('\n')
    }
  }
  visit(root)
  return parts
    .join('')
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .join('\n')
}

/** Raw text content of a script element (JSON page data). */
export function scriptText(el: El): string {
  return el.childNodes
    .filter((c) => c.nodeName === '#text')
    .map((c) => (c as T.TextNode).value)
    .join('')
}
