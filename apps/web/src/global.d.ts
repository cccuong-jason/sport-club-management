import type messages from './messages/en.json'

// Typed message keys: every t('…') call is checked against the English file, and a
// unit test keeps vi.json and en.json on the same key set.
declare module 'next-intl' {
  interface AppConfig {
    Messages: typeof messages
  }
}
