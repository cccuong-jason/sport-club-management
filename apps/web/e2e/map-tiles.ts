import type { Page } from '@playwright/test'

/** OpenFreeMap answers with an empty world: valid TileJSON, empty tiles and glyphs. */
export async function stubMapTiles(page: Page) {
  await page.route('https://tiles.openfreemap.org/**', (route) => {
    const url = new URL(route.request().url())
    if (url.pathname === '/planet') {
      return route.fulfill({
        contentType: 'application/json',
        body: JSON.stringify({
          tilejson: '3.0.0',
          tiles: ['https://tiles.openfreemap.org/stub/{z}/{x}/{y}.pbf'],
          minzoom: 0,
          maxzoom: 14,
          vector_layers: [],
        }),
      })
    }
    return route.fulfill({ contentType: 'application/x-protobuf', body: Buffer.alloc(0) })
  })
}
