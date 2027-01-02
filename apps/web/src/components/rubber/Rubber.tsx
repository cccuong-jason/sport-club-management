import type { ComponentPropsWithoutRef, ElementType } from 'react'

/** On every link, button or label of a track, also as its class: what can be chosen. */
export const RUBBER_SLOT = 'rubber-slot'

/**
 * The track of tabs or of one choice (ADR 0093): a row, column or grid whose chosen slot is green, and whose
 * thumb stretches from the old slot to the new one. Only markup, so a server component can draw it. What is
 * in it stays what it is: links with `aria-current`, buttons with `aria-pressed` or `aria-selected`, or labels around
 * radios, each with the class `RUBBER_SLOT`. The thumb at rest is CSS alone (styles/rubber.css), so it is in place before any code;
 * `RubberMotion` in the layout moves it. Not for several answers, a calendar or an on/off switch.
 */
export function RubberTrack<As extends ElementType = 'div'>({
  as,
  className,
  touch,
  ...rest
}: {
  as?: As
  /** The way a finger may drag the thumb. Leave it out for a grid or a row that scrolls: there a finger scrolls. */
  touch?: 'x' | 'y'
} & Omit<ComponentPropsWithoutRef<As>, 'as' | 'touch'>) {
  const Tag: ElementType = as ?? 'div'
  return (
    <Tag
      {...rest}
      className={`rubber ${className ?? ''}`}

      data-rubber-touch={touch}
    />
  )
}
