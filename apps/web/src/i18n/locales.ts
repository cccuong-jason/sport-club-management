import { defineRouting } from 'next-intl/routing'

/** The app's languages, apart from the navigation helpers: those bring client code with them. */
export const routing = defineRouting({
  locales: ['vi', 'en'],
  defaultLocale: 'vi',
})
