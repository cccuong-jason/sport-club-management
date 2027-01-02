/** Finding the parts of a track in the page (ADR 0092). */

export const TRACK = '.rubber:not([data-rubber-copy])'
export const SLOT = '.rubber-slot'
const CHOSEN = ':is([aria-current], [aria-pressed="true"], [aria-selected="true"], :has(:checked))'

/** The slots somebody can see, in reading order. */
export const slotsOf = (track: Element) =>
  [...track.querySelectorAll<HTMLElement>(SLOT)].filter((s) => s.getClientRects().length > 0)

export const chosenOf = (track: Element) => track.querySelector<HTMLElement>(`${SLOT}${CHOSEN}`)

export const trackOf = (node: EventTarget | null) =>
  node instanceof Element ? node.closest<HTMLElement>(TRACK) : null

/** The same track after the page drew itself again. */
export const nameOf = (track: Element) =>
  (track.getAttribute('aria-label') ?? track.closest('[aria-label]')?.getAttribute('aria-label')) ||
  null

const scrolls = (el: Element, size: 'Width' | 'Height') =>
  el[`scroll${size}`] > el[`client${size}`] + 1 &&
  /auto|scroll/.test(getComputedStyle(el)[size === 'Width' ? 'overflowX' : 'overflowY'])

/** The track, or what it lies in, when that has to be scrolled to see every slot. */
export function scrollerOf(track: HTMLElement) {
  for (const el of [track, track.parentElement])
    if (el && (scrolls(el, 'Width') || scrolls(el, 'Height'))) return el
  return null
}

/** Scrolls a long track, never the page, until the slot is in sight. */
export function reveal(track: HTMLElement, slot: HTMLElement | null, behavior: ScrollBehavior) {
  const scroller = slot && scrollerOf(track)
  if (!scroller) return
  const s = slot.getBoundingClientRect()
  const box = scroller.getBoundingClientRect()
  if (s.left >= box.left && s.right <= box.right && s.top >= box.top && s.bottom <= box.bottom)
    return
  scroller.scrollBy({
    left: scrolls(scroller, 'Width') ? (s.left + s.right - box.left - box.right) / 2 : 0,
    top: scrolls(scroller, 'Height') ? (s.top + s.bottom - box.top - box.bottom) / 2 : 0,
    behavior,
  })
}
