/** After the last key the banner waits this long, in case the person is still thinking. */
export const THINKS = 8000

/** Tells when somebody starts and stops typing in a form of `area`. */
export function watchTyping(area: Element, tell: (typing: boolean) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let typing = false
  const say = (now: boolean) => {
    if (now !== typing) tell((typing = now))
  }
  const done = () => {
    clearTimeout(timer)
    say(false)
  }
  const typed = () => {
    clearTimeout(timer)
    timer = setTimeout(done, THINKS)
    say(true)
  }
  area.addEventListener('input', typed)
  area.addEventListener('focusout', done)
  return () => {
    clearTimeout(timer)
    area.removeEventListener('input', typed)
    area.removeEventListener('focusout', done)
  }
}
