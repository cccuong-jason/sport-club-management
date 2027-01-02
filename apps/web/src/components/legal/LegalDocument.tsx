import '@/styles/legal.css'
import type { Metadata } from 'next'
import { getLocale, getTranslations } from 'next-intl/server'
import { connection } from 'next/server'
import { notFound } from 'next/navigation'
import type { ReactNode } from 'react'
import { Logo } from '@/components/brand/Logo'
import { Icon } from '@/components/icons/Icon'
import { routing } from '@/i18n/locales'
import { formatDate } from '@/lib/format'
import {
  DATA_KINDS,
  LEGAL_SECTIONS,
  LEGAL_VALUES,
  legalState,
  type LegalPage,
  type LegalValues,
} from '@/lib/legal'

const FACTS = ['what', 'why', 'who', 'stay'] as const

export async function legalMetadata(page: LegalPage, locale: string): Promise<Metadata> {
  // The switch for a review is read when a page is asked for, not when it is built.
  await connection()
  const [t, tBrand] = await Promise.all([
    getTranslations({ locale, namespace: `Legal.${page}` }),
    getTranslations({ locale, namespace: 'Brand' }),
  ])
  const state = legalState()
  if (state === 'hidden') notFound()
  return {
    title: t('title'),
    description: t('lead', { brand: tBrand('name') }),
    robots: state === 'public' ? undefined : { index: false, follow: false },
    alternates: {
      canonical: `/${locale}/${page}`,
      languages: Object.fromEntries(routing.locales.map((l) => [l, `/${l}/${page}`])),
    },
  }
}

/**
 * The privacy page and the terms (ADR 0096; styles/legal.css): a list of the parts, then each part with
 * its one summary line first. Every sentence rests on the table of facts in the pull request that
 * added it: a change to what is stored, shown or sent changes the page too.
 */
export async function LegalDocument({
  page,
  values = LEGAL_VALUES,
}: {
  page: LegalPage
  values?: LegalValues
}) {
  await connection()
  const state = legalState(values)
  if (state === 'hidden') notFound()
  const [t, tBrand, tLanguage, locale] = await Promise.all([
    getTranslations('Legal'),
    getTranslations('Brand'),
    getTranslations('Shell.language'),
    getLocale(),
  ])
  const brand = tBrand('name')
  const contact = values.contactEmail
  const link = (path: string) =>
    function LegalLink(words: ReactNode) {
      return <a href={path}>{words}</a>
    }
  const told = {
    brand,
    responsible: values.responsible ?? t('open.responsible'),
    age: values.minimumAge ?? t('open.minimumAge'),
    mail: () => (contact ? <a href={`mailto:${contact}`}>{contact}</a> : t('open.contactEmail')),
    b: (words: ReactNode) => <b>{words}</b>,
    privacy: link(`/${locale}/privacy`),
    rights: link(`/${locale}/privacy#rights`),
    venue: link(`/${locale}/privacy#venue`),
    account: link(`/${locale}/profile/account`),
    profile: link(`/${locale}/profile/edit`),
    remove: link(`/${locale}/profile/account/delete`),
  }
  /** The keys come from LEGAL_SECTIONS; a test holds them and the messages together. */
  const say = (key: string) => t.rich(`${page}.${key}` as never, told as never) as ReactNode
  const other = routing.locales.find((l) => l !== locale)!
  const sections = LEGAL_SECTIONS[page]

  return (
    <div className="legal">
      <header>
        <a href={`/${locale}`} aria-label={t('home')}>
          <Logo name={brand} />
        </a>
        <a href={`/${other}/${page}`} lang={other} hrefLang={other}>
          {tLanguage(other)}
        </a>
      </header>
      <main id="main">
        {state === 'draft' && (
          <p role="note" className="legal-draft">
            {t('draft')}
          </p>
        )}
        <h1>{say('title')}</h1>
        <p className="lead">{say('lead')}</p>
        <p className="legal-date">
          {t('updated', {
            date: values.effectiveFrom
              ? formatDate(values.effectiveFrom, locale)
              : t('open.effectiveFrom'),
          })}
        </p>
        <nav aria-labelledby="contents">
          <h2 id="contents">{t('toc')}</h2>
          <ol>
            {sections.map(({ id }) => (
              <li key={id}>
                <a href={`#${id}`}>{say(`sections.${id}.title`)}</a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="panels">
          {sections.map(({ id, text, list }) => (
            <section key={id} id={id} className="panel" aria-labelledby={`${id}-title`}>
              <h2 id={`${id}-title`}>{say(`sections.${id}.title`)}</h2>
              <p className="legal-short">{say(`sections.${id}.short`)}</p>
              {text.map((k) => (
                <p key={k}>{say(`sections.${id}.text.${k}`)}</p>
              ))}
              {list && (
                <ul>
                  {list.map((k) => (
                    <li key={k}>{say(`sections.${id}.text.${k}`)}</li>
                  ))}
                </ul>
              )}
              {page === 'privacy' && id === 'data' && (
                <div className="legal-kinds">
                  {DATA_KINDS.map((kind) => (
                    <section key={kind} aria-labelledby={`data-${kind}`}>
                      <h3 id={`data-${kind}`}>{say(`sections.data.rows.${kind}.name`)}</h3>
                      <dl>
                        {FACTS.map((fact) => (
                          <div key={fact}>
                            <dt>{t(`column.${fact}`)}</dt>
                            <dd>{say(`sections.data.rows.${kind}.${fact}`)}</dd>
                          </div>
                        ))}
                      </dl>
                    </section>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
        <nav aria-label={t('links')} className="legal-next">
          <a href={`/${locale}/${page === 'privacy' ? 'terms' : 'privacy'}`}>
            {t(page === 'privacy' ? 'terms.title' : 'privacy.title')}
            <Icon name="right" />
          </a>
        </nav>
      </main>
    </div>
  )
}
