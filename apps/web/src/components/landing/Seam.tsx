import { closePicture } from './art'
import { Picture } from './Picture'

/** A large ball over the line between two sections. Decoration. */
export const Seam = ({ ball }: { ball: 'tennis' | 'football' }) => (
  <div className="lp-seam" data-ball={ball} aria-hidden>
    <Picture art={{ src: closePicture(ball), width: 800, height: 800 }} />
  </div>
)
