/**
 * The answers open and close in CSS (styles/landing/questions.css). A browser that cannot animate to the height of its
 * content is told how high that is.
 */
export function startQuestions(section: HTMLElement): { stop(): void } {
  if (CSS.supports('interpolate-size', 'allow-keywords')) return { stop() {} }
  const answers = [...section.querySelectorAll<HTMLElement>('details > p')]
  const sizes = new ResizeObserver(() =>
    answers.forEach((p) => p.parentElement!.style.setProperty('--high', `${p.offsetHeight}px`)),
  )
  sizes.observe(section)
  return { stop: () => sizes.disconnect() }
}
