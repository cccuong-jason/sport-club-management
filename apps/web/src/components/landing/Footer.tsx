import { useTranslations } from 'next-intl'
import { ThemeToggle } from './ThemeToggle'

export function Footer() {
  const t = useTranslations('Landing')
  const tShell = useTranslations('Shell')
  const tBrand = useTranslations('Brand')
  return (
    <footer className="mx-auto flex w-full max-w-[86rem] flex-wrap items-center justify-between gap-4 px-4 pb-8 lg:px-7">
      <div>
        <p className="font-heading text-xl">{tBrand('name')}</p>
        <p className="text-muted-foreground">{tBrand('tagline')}</p>
      </div>
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <p>{t('copyright', { brand: tBrand('name') })}</p>
        <ThemeToggle label={tShell('theme.label')} />
      </div>
    </footer>
  )
}
