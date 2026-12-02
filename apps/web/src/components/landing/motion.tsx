/**
 * Static stand-in for framer-motion on the landing page.
 *
 * DESIGN.md: public pages use CSS/View Transitions only, no animation runtime.
 * The landing sections were written against framer-motion; this shim keeps
 * their markup and drops the motion props, so they render static (and fast)
 * until each section gets its CSS reveal. Nothing outside components/landing
 * may import it.
 */
import {
  Fragment,
  createElement,
  forwardRef,
  type ComponentPropsWithRef,
  type ForwardRefExoticComponent,
  type JSX,
  type ReactNode,
} from 'react'

export type Variants = Record<string, unknown>
export type MotionValue<T> = { get(): T; set(v: T): void }

type MotionProps = {
  initial?: unknown
  animate?: unknown
  exit?: unknown
  transition?: unknown
  variants?: unknown
  whileInView?: unknown
  whileHover?: unknown
  whileTap?: unknown
  viewport?: unknown
  layout?: unknown
  layoutId?: string
  style?: Record<string, unknown>
}

type Tag = keyof JSX.IntrinsicElements
type MotionComponent<K extends Tag> = ForwardRefExoticComponent<
  Omit<ComponentPropsWithRef<K>, 'style'> & MotionProps
>

const MOTION_KEYS = new Set([
  'initial',
  'animate',
  'exit',
  'transition',
  'variants',
  'whileInView',
  'whileHover',
  'whileTap',
  'viewport',
  'layout',
  'layoutId',
])
const TRANSFORM_KEYS = new Set([
  'x',
  'y',
  'z',
  'scale',
  'scaleX',
  'scaleY',
  'rotate',
  'rotateX',
  'rotateY',
  'rotateZ',
])

function cleanStyle(style: Record<string, unknown> | undefined) {
  if (!style) return undefined
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(style)) {
    if (TRANSFORM_KEYS.has(k) || (v !== null && typeof v === 'object')) continue
    out[k] = v
  }
  return out
}

const cache = new Map<string, MotionComponent<Tag>>()

function component(tag: string): MotionComponent<Tag> {
  let c = cache.get(tag)
  if (!c) {
    c = forwardRef<Element, Record<string, unknown>>(function Static(props, ref) {
      const rest: Record<string, unknown> = { ref }
      for (const [k, v] of Object.entries(props)) {
        if (k === 'style') rest.style = cleanStyle(v as Record<string, unknown>)
        else if (!MOTION_KEYS.has(k)) rest[k] = v
      }
      return createElement(tag, rest)
    }) as unknown as MotionComponent<Tag>
    c.displayName = `static.${tag}`
    cache.set(tag, c)
  }
  return c
}

export const motion = new Proxy({} as { [K in Tag]: MotionComponent<K> }, {
  get: (_target, tag: string) => component(tag),
})

export function AnimatePresence({
  children,
}: {
  children?: ReactNode
  mode?: string
  initial?: boolean
}) {
  return createElement(Fragment, null, children)
}

export function useMotionValue<T>(initial: T): MotionValue<T> {
  return { get: () => initial, set: () => undefined }
}

export function useSpring<T>(value: T, _config?: unknown): T {
  return value
}

export function useScroll(_opts?: unknown): { scrollYProgress: MotionValue<number> } {
  return { scrollYProgress: { get: () => 0, set: () => undefined } }
}

export function useTransform<T>(_value: unknown, _input: unknown, output: T[]): T {
  return output[0] as T
}
