import { Moon, Sun } from 'lucide-react'
import { getTranslations } from 'next-intl/server'
import { Logo } from '@/components/brand/Logo'
import { ThemeToggle } from './ThemeToggle'

export async function Footer() {
  const t = await getTranslations('Landing')
  const tShell = await getTranslations('Shell')
  const tBrand = await getTranslations('Brand')
  return (
    <footer className="mx-auto flex w-full max-w-[86rem] flex-wrap items-center justify-between gap-4 px-4 pb-8 lg:px-7">
      <div>
        <Logo name={tBrand('name')} />
        <p className="mt-2 text-muted-foreground">{tBrand('tagline')}</p>
      </div>
      <div className="flex items-center gap-4 text-sm text-muted-foreground">
        <p>{t('copyright', { brand: tBrand('name') })}</p>
        <ThemeToggle label={tShell('theme.label')}>
          <Sun aria-hidden className="hidden size-5 dark:block" />
          <Moon aria-hidden className="size-5 dark:hidden" />
        </ThemeToggle>
      </div>
    </footer>
  )
}
