import { LocationGate } from './LocationGate'
import { LocationLine } from './LocationLine'

/** The first visit's question and the quiet line, as one chunk (the Games page).
 * `ask`: not when the address already says where to look, as a shared area does. */
export default function Here({ ask }: { ask: boolean }) {
  return (
    <>
      <LocationLine />
      {ask && <LocationGate />}
    </>
  )
}
