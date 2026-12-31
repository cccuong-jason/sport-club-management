'use client'

import { Field } from '@/components/play/Field'
import { useRouter } from '@/i18n/routing'

/** More seasons than a row of views has room for. */
export function SeasonPicker({
  label,
  options,
  current,
}: {
  label: string
  options: { id: string; label: string; href: string }[]
  current: string
}) {
  const router = useRouter()
  return (
    <Field
      as="select"
      label={label}
      value={current}
      onChange={(e) => {
        const next = options.find((o) => o.id === e.target.value)
        if (next) router.push(next.href)
      }}
    >
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </Field>
  )
}
