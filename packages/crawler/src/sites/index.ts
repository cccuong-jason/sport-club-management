import { datsan247Parser } from './datsan247'
import { thegioithethaoParser } from './thegioithethao'
import { toplistParser } from './toplist'
import type { SiteParser } from './types'

/** Parsers a registry row may name in `settings.parser`. */
export const SITE_PARSERS: Record<string, SiteParser> = {
  [thegioithethaoParser.id]: thegioithethaoParser,
  [toplistParser.id]: toplistParser,
  [datsan247Parser.id]: datsan247Parser,
}

export * from './types'
export { thegioithethaoParser, cityOptions, listingCards, hasNextPage } from './thegioithethao'
export { toplistParser, articleLinks } from './toplist'
export { datsan247Parser } from './datsan247'
export { placeKey, matchesLocality, matchesProvince, provinceNames } from './common'
