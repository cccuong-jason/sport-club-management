import { LocationGate } from './LocationGate'
import { LocationLine } from './LocationLine'

/** The first visit's question and the quiet line, as one chunk (the Games page). */
export default function Here() {
  return (
    <>
      <LocationLine />
      <LocationGate />
    </>
  )
}
