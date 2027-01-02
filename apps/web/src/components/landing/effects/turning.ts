import { turnSheet } from '../art'

/* A ball turns in 16 pictures (one sheet per sport), with a little CSS turn between two of them. */

const FRAMES = 16
const STEP = (Math.PI * 2) / FRAMES

const sheets = new Map<string, Promise<string>>()
/** The sheet of a sport, once it can be drawn without a gap. */
export function sheetOf(sport: string, small: boolean): Promise<string> {
  const src = turnSheet(sport, small)
  let ready = sheets.get(src)
  if (!ready) {
    const image = new Image()
    image.src = src
    ready = image.decode().then(() => src)
    // Asked for again after a failure.
    ready.catch(() => sheets.delete(src))
    sheets.set(src, ready)
  }
  return ready
}

/** Which picture of the sheet, as a background position, and what is left to turn. */
export function turned(angle: number, size: number): { position: string; rest: number } {
  const whole = Math.PI * 2
  const a = ((angle % whole) + whole) % whole
  const near = Math.round(a / STEP)
  const frame = near % FRAMES
  return {
    position: `${-(frame % 4) * size}px ${-(frame >> 2) * size}px`,
    rest: a - near * STEP,
  }
}
