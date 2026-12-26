'use client'

import { ChosenFigure } from '@/components/art/ChosenFigure'
import { figurePictures } from '@/components/art/figure-pictures'
import { FigureRadios } from '@/components/profile/FigureRadios'

/*
 * Choosing a figure with the name (ADR 0065), drawn in the browser: its own chunk, loaded with that
 * question and not before.
 */

const FIGURES = figurePictures()

export default function FigureStep(props: {
  value: number | null
  onChange: (figure: number | null) => void
  legend: string
}) {
  return <FigureRadios figures={FIGURES} {...props} />
}
export { ChosenFigure }
