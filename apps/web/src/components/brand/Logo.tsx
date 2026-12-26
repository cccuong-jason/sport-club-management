import { cn } from '@/lib/utils'
import { ASK, ASK_DOT, HOOK, HOOK_X, JERSEY, ROOF, WORDMARK, WORDMARK_WIDTH } from './marks'

/*
 * The logo (ADR 0061): the empty jersey and the brand's name, cut and leaning forward; the hook of
 * its last accent is a question mark: who plays? Letters are `currentColor`, so it works on a page,
 * a court and a band. They are fixed art: a change of name (ADR 0012) needs new ones.
 */

const Letters = () => (
  <>
    <g className="logo-letters">
      {WORDMARK.map(({ x, d, roof }) => (
        <g key={x} transform={`translate(${x})`}>
          <path d={d} />
          {roof && <path className="logo-roof" d={ROOF} />}
        </g>
      ))}
    </g>
    <path className="logo-hook" transform={`translate(${HOOK_X})`} d={HOOK} />
  </>
)

/** The jersey and the name. `name` is the brand's name in words, for everyone who cannot see it. */
export function Logo({ name, className }: { name: string; className?: string }) {
  const width = WORDMARK_WIDTH + 172
  return (
    <svg
      role="img"
      aria-label={name}
      viewBox={`-24 -54 ${width} 136`}
      width={width}
      height={136}
      className={cn('logo', className)}
    >
      <g transform="translate(-14 -30) scale(1.14) translate(12 0) skewX(-13)">
        <path className="logo-shirt" d={JERSEY} />
        <path className="logo-ask" d={ASK} />
        <path d={ASK_DOT} />
      </g>
      <g transform="skewX(-15) scale(1 1.12) translate(134 -7)">
        <Letters />
      </g>
    </svg>
  )
}

/** The name alone, as wide as its box: decoration, the logo above already says it. */
export function Wordmark({ className }: { className?: string }) {
  const width = WORDMARK_WIDTH + 30
  return (
    <svg
      aria-hidden
      viewBox={`-20 -54 ${width} 126`}
      width={width}
      height={126}
      className={cn('logo', className)}
    >
      <g transform="skewX(-15) scale(1 1.12) translate(0 -7)">
        <Letters />
      </g>
    </svg>
  )
}
