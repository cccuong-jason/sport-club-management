'use client'

import { motion } from './motion'
import { Button } from '@/components/ui/button'
import Link from 'next/link'
import { Menu } from 'lucide-react'
import { ModeToggle } from '@/components/mode-toggle'
import { useTranslations } from 'next-intl'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'

export function LandingHeader({ userId }: { userId: string | null }) {
  const t = useTranslations('Landing.Header')
  const tBrand = useTranslations('Brand')

  return (
    <motion.header
      initial={{ y: -100 }}
      animate={{ y: 0 }}
      transition={{ duration: 0.6, type: 'spring', bounce: 0.2 }}
      className="fixed top-0 w-full z-50 transition-all duration-300 backdrop-blur-md bg-white/80 dark:bg-zinc-950/80 border-b border-zinc-200/50 dark:border-zinc-800/50"
    >
      <div className="container mx-auto px-6 h-20 flex items-center justify-between">
        {/* Logo */}
        <Link href="/" className="flex items-center gap-2 group">
          <span className="text-3xl font-black tracking-tighter text-zinc-900 dark:text-white font-heading group-hover:text-primary transition-colors">
            {tBrand('name')}
          </span>
        </Link>

        {/* Desktop Navigation - Pill Shape */}
        <nav className="hidden lg:flex items-center justify-center absolute left-1/2 -translate-x-1/2 bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-full px-8 py-3">
          <ul className="flex items-center gap-10 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            <li>
              <Link
                href="#how-it-works"
                className="hover:text-zinc-900 dark:hover:text-white transition-colors"
              >
                {t('howItWorks')}
              </Link>
            </li>
            <li>
              <Link
                href="#features"
                className="hover:text-zinc-900 dark:hover:text-white transition-colors"
              >
                {t('features')}
              </Link>
            </li>
          </ul>
        </nav>

        {/* Right Side Actions */}
        <div className="hidden lg:flex items-center gap-4">
          <LanguageSwitcher />
          <ModeToggle />
          {userId ? (
            <Button
              asChild
              className="bg-primary text-primary-foreground hover:bg-primary/90 font-bold px-6 rounded-none uppercase tracking-wider text-sm transition-colors border border-transparent hover:border-zinc-200"
            >
              <Link href="/dashboard">{t('dashboard')}</Link>
            </Button>
          ) : (
            <UnauthenticatedCta label={t('getStarted')} />
          )}
        </div>

        {/* Mobile Menu */}
        <div className="lg:hidden flex items-center gap-2">
          <LanguageSwitcher />
          <ModeToggle />
          <details className="group relative">
            <summary
              className="flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-md hover:bg-muted [&::-webkit-details-marker]:hidden"
              aria-label="Menu"
            >
              <Menu className="h-6 w-6" aria-hidden />
            </summary>
            <div className="fixed inset-x-0 top-16 z-50 flex flex-col justify-between gap-8 border-b bg-background p-6 shadow-float">
              <nav className="mt-12">
                <ul className="flex flex-col gap-6 text-2xl font-black tracking-tighter uppercase text-zinc-600 dark:text-zinc-400 font-heading">
                  <li>
                    <Link
                      href="#how-it-works"
                      className="text-zinc-900 dark:text-white hover:text-primary dark:hover:text-primary transition-colors block"
                    >
                      {t('howItWorks')}
                    </Link>
                  </li>
                  <li>
                    <Link
                      href="#features"
                      className="text-zinc-900 dark:text-white hover:text-primary dark:hover:text-primary transition-colors block"
                    >
                      {t('features')}
                    </Link>
                  </li>
                </ul>
              </nav>

              <div className="pb-8">
                {userId ? (
                  <Button
                    asChild
                    size="lg"
                    className="w-full bg-primary text-black hover:bg-white font-bold rounded-none uppercase tracking-wider text-lg transition-colors border border-transparent hover:border-zinc-200"
                  >
                    <Link href="/dashboard">{t('dashboard')}</Link>
                  </Button>
                ) : (
                  <UnauthenticatedCta label={t('getStarted')} size="lg" fullWidth />
                )}
              </div>
            </div>
          </details>
        </div>
      </div>
    </motion.header>
  )
}

function UnauthenticatedCta({
  label,
  size,
  fullWidth = false,
}: {
  label: string
  size?: 'default' | 'lg'
  fullWidth?: boolean
}) {
  const className = `${fullWidth ? 'w-full ' : ''}bg-primary text-primary-foreground hover:bg-primary/90 font-bold rounded-none uppercase tracking-wider ${size === 'lg' ? 'px-6 text-lg ' : 'px-6 text-sm '}transition-colors border border-transparent hover:border-zinc-200`

  return (
    <Button asChild size={size} className={className}>
      <Link href="/sign-in">{label}</Link>
    </Button>
  )
}
