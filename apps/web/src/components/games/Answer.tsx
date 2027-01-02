import { useTranslations } from 'next-intl'
import type { ReactNode } from 'react'
import { Icon } from '@/components/icons/Icon'
import type { IconId } from '@/components/icons/icons'

/** One line of the last step: what was answered, and the way back to it. */
export function Answer({
  icon,
  label,
  value,
  onEdit,
}: {
  icon: IconId | ReactNode
  label: string
  value: string
  onEdit: () => void
}) {
  const t = useTranslations('GameForm')
  return (
    <li>
      {typeof icon === 'string' ? <Icon name={icon as IconId} upright /> : icon}
      <p>
        <small>{label}</small>
        <b>{value}</b>
      </p>
      <button type="button" aria-label={t('editWhat', { what: label })} onClick={onEdit}>
        {t('edit')}
      </button>
    </li>
  )
}
