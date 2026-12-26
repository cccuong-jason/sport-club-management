'use client'

import { useOptimistic, useTransition } from 'react'
import { saveFigure } from '@/app/[locale]/(main)/profile/actions'
import { useActionToast } from '@/hooks/use-action'
import { FigureRadios, type FigurePicture } from './FigureRadios'

/** Choosing is saving; a choice the server refuses falls back to the one before. */
export function FigurePicker({
  figures,
  chosen,
  legend,
}: {
  figures: readonly FigurePicture[]
  chosen: number | null
  legend: string
}) {
  const show = useActionToast()
  const [, start] = useTransition()
  const [value, setValue] = useOptimistic(chosen)
  return (
    <FigureRadios
      figures={figures}
      value={value}
      legend={legend}
      onChange={(figure) =>
        start(async () => {
          setValue(figure)
          show(
            await saveFigure(figure).catch(() => ({ success: false, code: 'unexpected' }) as const),
          )
        })
      }
    />
  )
}
