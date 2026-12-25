/*
 * The app's icons: one weight (2 on a 24 grid), cut corners instead of round ones, and the brand's
 * lean. What the interface itself needs (arrows, check, close) stands straight and plain. An icon
 * that can be chosen has a filled state with real holes, so it works on any ground.
 */

type Pt = readonly [number, number]
const f1 = (v: number) => String(Math.round(v * 100) / 100)
const poly = (pts: readonly Pt[]) => `M${pts.map(([x, y]) => `${f1(x)} ${f1(y)}`).join('L')}Z`

/** A line as a hole: its outline, `w` wide, with mitred corners. */
function hole(pts: readonly Pt[], w = 3.6): string {
  const side = (list: readonly Pt[]) =>
    list.map((p, i): Pt => {
      const n = (a: Pt, b: Pt): Pt => {
        const l = Math.hypot(b[0] - a[0], b[1] - a[1])
        return [-(b[1] - a[1]) / l, (b[0] - a[0]) / l]
      }
      const a = i > 0 ? n(list[i - 1]!, p) : n(p, list[i + 1]!)
      const b = i < list.length - 1 ? n(p, list[i + 1]!) : a
      const k = (w / 2) * (2 / ((a[0] + b[0]) ** 2 + (a[1] + b[1]) ** 2))
      return [p[0] + (a[0] + b[0]) * k, p[1] + (a[1] + b[1]) * k]
    })
  return poly([...side(pts), ...side([...pts].reverse())])
}

const DISC = 'M8 3H16L21 8V16L16 21H8L3 16V8Z'
const HEAD = 'M10 3H14L16.5 5.5V8.5L14 11H10L7.5 8.5V5.5Z'

type Icon = {
  /** The outline, drawn with a stroke of 2. */
  o: string
  /** The filled state, also outlined with 2 so both have one size. */
  f?: string
  /** What stays a line in the filled state. */
  l?: string
  /** Stands straight. */
  plain?: true
}

export const ICONS = {
  search: {
    o: 'M7.5 3H13.5L18 7.5V13L13.5 17.5H7.5L3 13V7.5ZM15.8 15.3L21.5 21',
    f: `M7.5 3H13.5L18 7.5V13L13.5 17.5H7.5L3 13V7.5Z${poly([
      [5.8, 12.4],
      [5.8, 8.6],
      [8.6, 5.8],
      [12.4, 5.8],
      [12.4, 9.2],
      [10, 9.2],
      [9.2, 10],
      [9.2, 12.4],
    ])}`,
    l: 'M15.8 15.3L21.5 21',
  },
  place: {
    o: 'M12 21.5L5 13V7L9 3H15L19 7V13ZM10 8H14V12H10Z',
    f: 'M12 21.5L5 13V7L9 3H15L19 7V13ZM9 7H15V13H9Z',
  },
  day: {
    o: 'M3.5 5H20.5V17L17 20.5H3.5ZM3.5 10H20.5M8 2V7M16 2V7',
    f: `M3.5 5H20.5V17L17 20.5H3.5Z${poly([
      [5.5, 9.3],
      [18.5, 9.3],
      [18.5, 13],
      [5.5, 13],
    ])}`,
    l: 'M8 2V7M16 2V7',
  },
  time: {
    o: `${DISC}M12 7V12.5L16 14.5`,
    f: `${DISC}${hole([
      [12, 5.6],
      [12, 12.5],
      [17, 15],
    ])}`,
  },
  person: { o: `${HEAD}M4 21V18L8 14.5H16L20 18V21Z`, f: `${HEAD}M4 21V18L8 14.5H16L20 18V21Z` },
  people: {
    o: 'M8 4H11L13.5 6.5V8.5L11 11H8L5.5 8.5V6.5ZM2.5 20.5V17.5L6 14.5H13L16.5 17.5V20.5ZM15.5 4H16.5L19 6.5V8.5L16.8 10.7M18.5 14.5L21.8 17.5V20.5H19.5',
    f: 'M8 4H11L13.5 6.5V8.5L11 11H8L5.5 8.5V6.5ZM2.5 20.5V17.5L6 14.5H13L16.5 17.5V20.5Z',
    l: 'M15.5 4H16.5L19 6.5V8.5L16.8 10.7M18.5 14.5L21.8 17.5V20.5H19.5',
  },
  team: {
    o: 'M4 3.5H20V13L12 21.5L4 13ZM4 13L15 3.5M8.5 17.3L20 7.5',
    f: `M4 3.5H20V13L12 21.5L4 13Z${poly([
      [6, 13.4],
      [18, 4.6],
      [18, 10.2],
      [9.4, 17],
    ])}`,
  },
  level: {
    o: 'M3 20.5V15H8V20.5ZM9.5 20.5V9.5H14.5V20.5ZM16 20.5V3.5H21V20.5Z',
    f: 'M3 20.5V15H8V20.5ZM9.8 20.5V9.5H14.2V20.5ZM16 20.5V3.5H21V20.5Z',
  },
  wallet: {
    o: 'M3 7.5H21V20H3ZM3 7.5L16.5 3.5V7.5M21 11.7H15.5V15.8H21',
    f: `M3 7.5H21V20H3Z${poly([
      [14.5, 11.5],
      [20.4, 11.5],
      [20.4, 16],
      [14.5, 16],
    ])}`,
    l: 'M3 7.5L16.5 3.5V7.5',
  },
  bell: {
    o: 'M3.5 18L6 14.5V9L9.5 5H14.5L18 9V14.5L20.5 18ZM12 2V5M9.5 21.5H14.5',
    f: 'M3.5 18L6 14.5V9L9.5 5H14.5L18 9V14.5L20.5 18Z',
    l: 'M12 2V5M9.5 21.5H14.5',
  },
  trophy: {
    o: 'M7 3H17V10L14 14H10L7 10ZM7 5H3V8.5L7 11M17 5H21V8.5L17 11M12 14V18M6.5 21H17.5M9 18H15',
    f: 'M7 3H17V10L14 14H10L7 10ZM8 18H16L17.5 21H6.5Z',
    l: 'M7 5H3V8.5L7 11M17 5H21V8.5L17 11M12 14V18',
  },
  medal: {
    o: 'M9 9H15L18.5 12.5V17.5L15 21H9L5.5 17.5V12.5ZM9 9L5.5 2.5H18.5L15 9M12 13V17',
    f: `M9 9H15L18.5 12.5V17.5L15 21H9L5.5 17.5V12.5Z${hole([
      [12, 12],
      [12, 18],
    ])}`,
    l: 'M9 9L5.5 2.5H18.5L15 9',
  },
  directions: { o: 'M21 3L3 10.5L10.5 13.5L13.5 21Z', f: 'M21 3L3 10.5L10.5 13.5L13.5 21Z' },
  nearMe: {
    o: 'M9 5.5H15L18.5 9V15L15 18.5H9L5.5 15V9ZM12 1.5V5.5M12 18.5V22.5M1.5 12H5.5M18.5 12H22.5M11 11H13V13H11Z',
    f: `M9 5.5H15L18.5 9V15L15 18.5H9L5.5 15V9Z${poly([
      [9, 9],
      [15, 9],
      [15, 15],
      [9, 15],
    ])}`,
    l: 'M12 1.5V5.5M12 18.5V22.5M1.5 12H5.5M18.5 12H22.5',
  },
  join: {
    o: 'M8 3H12L14.5 5.5V8.5L12 11H8L5.5 8.5V5.5ZM2 21V18L6 14.5H13L16 17V21ZM19 7V14M15.5 10.5H22.5',
    f: 'M8 3H12L14.5 5.5V8.5L12 11H8L5.5 8.5V5.5ZM2 21V18L6 14.5H13L16 17V21Z',
    l: 'M19 6.5V14.5M15.5 10.5H22.5',
  },
  leave: { o: 'M12.5 3.5H4V20.5H12.5M9 12H20M15.5 7L20.5 12L15.5 17' },
  wait: {
    o: 'M5 3H19M5 21H19M7 3V8L11 12L7 16V21M17 3V8L13 12L17 16V21',
    f: 'M7 3H17V8L13 12L17 16V21H7V16L11 12L7 8Z',
    l: 'M5 3H19M5 21H19',
  },
  cancelled: {
    o: `${DISC}M8.8 8.8L15.2 15.2M15.2 8.8L8.8 15.2`,
    f: `${DISC}M9.2 6.8L12 9.6L14.8 6.8L17.2 9.2L14.4 12L17.2 14.8L14.8 17.2L12 14.4L9.2 17.2L6.8 14.8L9.6 12L6.8 9.2Z`,
  },
  confirmed: {
    o: `${DISC}M7.8 12.2L11 15.4L16.4 9`,
    f: `${DISC}${hole([
      [6.4, 11.2],
      [11, 15.6],
      [17.4, 8],
    ])}`,
  },
  settings: {
    o: 'M3 7.5H12M17 7.5H21M3 16.5H7M12 16.5H21M12 4.5H17V10.5H12ZM7 13.5H12V19.5H7Z',
    f: 'M12 4.5H17V10.5H12ZM7 13.5H12V19.5H7Z',
    l: 'M3 7.5H12M17 7.5H21M3 16.5H7M12 16.5H21',
  },
  share: { o: 'M12 15.5V3.5M7.5 7.5L12 3L16.5 7.5M8 11H4V21H20V11H16' },
  edit: {
    o: 'M3.5 20.5L5 15L16.5 3.5L20.5 7.5L9 19ZM13.5 6.5L17.5 10.5',
    f: `M3.5 20.5L5 15L16.5 3.5L20.5 7.5L9 19Z`,
  },
  lock: {
    o: 'M4.5 11H19.5V18L16.5 21H4.5ZM8 11V6L10.5 3H13.5L16 6V11',
    f: `M4.5 11H19.5V18L16.5 21H4.5Z${hole([
      [12, 13.2],
      [12, 18.6],
    ])}`,
    l: 'M8 11V6L10.5 3H13.5L16 6V11',
  },
  warning: {
    o: 'M12 3L21.5 20.5H2.5ZM12 9V14.5M12 16.2V18.4',
    f: `M12 3L21.5 20.5H2.5Z${hole(
      [
        [12, 8],
        [12, 14.6],
      ],
      3.4,
    )}${hole(
      [
        [12, 15.8],
        [12, 19.2],
      ],
      3.4,
    )}`,
  },
  help: { o: `${DISC}M9 9.8V8.5L10.5 7H13.5L15 8.5V10.2L12 12.4V14M12 15.6V17.6` },
  host: {
    o: 'M3 18V12.5L7 7H13L17 11.5V14.5L22 17V18.5H3ZM3 14.5H17M10 7V4.5',
    f: `M3 18.5V12.5L7 7H13L17 11.5V14.5L22 17V18.5Z${hole(
      [
        [4, 14.6],
        [16, 14.6],
      ],
      3.4,
    )}`,
    l: 'M10 7V4.5',
  },
  news: {
    o: 'M3.5 9L16 4V19L3.5 14ZM7 15.5V20.5H11V17M19.5 8.5V14.5',
    f: 'M3.5 9L16 4V19L3.5 14Z',
    l: 'M7 15.5V20.5H11V17M19.5 8.5V14.5',
  },
  receipt: {
    o: 'M5 3H19V21L15.5 18.5L12 21L8.5 18.5L5 21ZM8.5 8H15.5M8.5 12.5H15.5',
    f: `M5 3H19V21L15.5 18.5L12 21L8.5 18.5L5 21Z${hole(
      [
        [7.4, 8],
        [16.6, 8],
      ],
      3.4,
    )}${hole(
      [
        [7.4, 12.8],
        [16.6, 12.8],
      ],
      3.4,
    )}`,
  },
  swap: { o: 'M4 8H20M15.5 3.5L20 8L15.5 12.5M20 16H4M8.5 11.5L4 16L8.5 20.5' },
  sun: {
    o: 'M10 7.5H14L16.5 10V14L14 16.5H10L7.5 14V10ZM12 1.5V4.5M12 19.5V22.5M1.5 12H4.5M19.5 12H22.5M4.6 4.6L6.6 6.6M17.4 17.4L19.4 19.4M4.6 19.4L6.6 17.4M17.4 6.6L19.4 4.6',
  },
  moon: {
    o: 'M13.5 3L7.5 5L4 10V15L8.5 20.5H15L20.5 16L14.5 15.5L11 11.5V7Z',
    f: 'M13.5 3L7.5 5L4 10V15L8.5 20.5H15L20.5 16L14.5 15.5L11 11.5V7Z',
  },

  check: { plain: true, o: 'M4 12.5L9.5 18L20 6.5' },
  close: { plain: true, o: 'M5 5L19 19M19 5L5 19' },
  plus: { plain: true, o: 'M12 4V20M4 12H20' },
  minus: { plain: true, o: 'M4 12H20' },
  back: { plain: true, o: 'M20 12H5M11 5.5L4.5 12L11 18.5' },
  forward: { plain: true, o: 'M4 12H19M13 5.5L19.5 12L13 18.5' },
  right: { plain: true, o: 'M9 5L16 12L9 19' },
  left: { plain: true, o: 'M15 5L8 12L15 19' },
  down: { plain: true, o: 'M5 9L12 16L19 9' },
  up: { plain: true, o: 'M5 15L12 8L19 15' },
  out: { plain: true, o: 'M7 17L17 7M8.5 6.5H17.5V15.5' },
  menu: { plain: true, o: 'M3 6H21M3 12H21M3 18H21' },
  more: { plain: true, o: 'M3.5 12H6.5M10.5 12H13.5M17.5 12H20.5' },
} satisfies Record<string, Icon>
export type IconId = keyof typeof ICONS

/** The lean, about the middle of the grid; the drawing gets a little narrower to stay inside. */
const LEAN = 'translate(12 12) skewX(-7) scale(.94 1) translate(-12 -12)'

export function iconSvg(id: IconId, { filled = false, size = 24 } = {}): string {
  const icon: Icon = ICONS[id]
  const on = filled && icon.f
  const inside = on
    ? `<path d="${icon.f}" fill="currentColor" fill-rule="evenodd"/>${icon.l ? `<path d="${icon.l}"/>` : ''}`
    : `<path d="${icon.o}"/>`
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><g${icon.plain ? '' : ` transform="${LEAN}"`}>${inside}</g></svg>`
}
