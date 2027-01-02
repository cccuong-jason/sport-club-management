import type { ReactNode } from 'react'
import { closePicture } from './art'
import { Picture } from './Picture'

/** A large ball over the line between two sections. Decoration. */
export const Seam = ({ ball }: { ball: 'tennis' | 'football' | 'basketball' }) => (
  <div className="lp-seam" data-ball={ball} aria-hidden>
    <Picture art={{ src: closePicture(ball), width: 800, height: 800 }} />
  </div>
)

/**
 * The next section's ground is painted over the section before it, so no section ends in a straight line (ADR 0091;
 * styles/landing/edges.css). `to`: the section that follows. `children`: what crosses the line.
 */
export const Edge = ({ to, children }: { to: string; children?: ReactNode }) => (
  <div className="lp-edge" data-to={to} aria-hidden>
    {children}
  </div>
)
