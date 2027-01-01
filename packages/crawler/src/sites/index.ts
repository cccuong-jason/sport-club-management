import { alodatlichParser } from './alodatlich'
import { datsan247Parser } from './datsan247'
import { ontoParser } from './onto'
import { sportaParser } from './sporta'
import { thegioithethaoParser } from './thegioithethao'
import { toplistParser } from './toplist'
import { pickleballplusParser } from './pickleballplus'
import { zidosportParser } from './zidosport'
import type { SiteParser } from './types'

/** Parsers a registry row may name in `settings.parser`. */
export const SITE_PARSERS: Record<string, SiteParser> = {
  [thegioithethaoParser.id]: thegioithethaoParser,
  [toplistParser.id]: toplistParser,
  [datsan247Parser.id]: datsan247Parser,
  [zidosportParser.id]: zidosportParser,
  [pickleballplusParser.id]: pickleballplusParser,
  [sportaParser.id]: sportaParser,
  [alodatlichParser.id]: alodatlichParser,
  [ontoParser.id]: ontoParser,
}

export * from './types'
export { thegioithethaoParser, cityOptions, listingCards, hasNextPage } from './thegioithethao'
export { toplistParser, articleLinks } from './toplist'
export { datsan247Parser } from './datsan247'
export { zidosportParser, ZIDOSPORT_EXTRACTOR } from './zidosport'
export { pickleballplusParser, PICKLEBALLPLUS_EXTRACTOR } from './pickleballplus'
export { sportaParser, SPORTA_EXTRACTOR } from './sporta'
export { alodatlichParser, ALODATLICH_EXTRACTOR } from './alodatlich'
export { ontoParser, ONTO_EXTRACTOR } from './onto'
export { placeKey, matchesLocality, matchesProvince, provinceNames } from './common'
