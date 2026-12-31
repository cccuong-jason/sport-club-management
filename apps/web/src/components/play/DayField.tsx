'use client'

import { useTranslations } from 'next-intl'
import { useEffect, useState } from 'react'
import { parseDay, writeDay } from '@/lib/play-time'
import { Field } from './Field'

/** The chosen day as dd/mm/yyyy, for those who would rather type it. */
export function DayField({
  value,
  onChange,
  min,
  max,
  label,
}: {
  value: string | null
  onChange: (day: string) => void
  min?: string
  max?: string
  label?: string
}) {
  const t = useTranslations('Calendar')
  const written = value ? writeDay(value) : ''
  const [text, setText] = useState(written)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setText(written)
    setError(null)
  }, [written])

  const settle = () => {
    if (text.trim() === written) return setError(null)
    const day = parseDay(text)
    if (!day) return setError(t('typeError'))
    if ((min && day < min) || (max && day > max))
      return setError(t('rangeError', { from: writeDay(min ?? day), to: writeDay(max ?? day) }))
    setError(null)
    onChange(day)
    setText(writeDay(day))
  }
  return (
    <Field
      label={label ?? t('typeLabel')}
      value={text}
      inputMode="numeric"
      autoComplete="off"
      placeholder={t('typePlaceholder')}
      error={error}
      onChange={(e) => setText(e.target.value)}
      onBlur={settle}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return
        e.preventDefault()
        settle()
      }}
    />
  )
}
