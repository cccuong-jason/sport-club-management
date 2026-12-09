import type { PublicPlayerCard } from '@scm/contract'

/*
 * Card image rendering waits for the owner's visual style (ADR 0039). Everything a renderer
 * needs is in PublicPlayerCard; text comes from message keys in the reader's locale.
 */

export type CardImage = {
  contentType: 'image/png' | 'image/jpeg' | 'image/webp'
  bytes: Uint8Array
}

export interface PlayerCardImageRenderer {
  /** Public URL of the card's image (for og:image), or null while there is none. */
  imageUrl(card: Pick<PublicPlayerCard, 'slug' | 'generatedAt'>): string | null
  /** Renders the card; null when this renderer cannot (no style yet). */
  render(
    card: PublicPlayerCard,
    opts: { locale: 'vi' | 'en'; width: number; height: number },
  ): Promise<CardImage | null>
}

/** Until the visual style exists: no image, og:image stays null. */
export const noCardImageRenderer: PlayerCardImageRenderer = {
  imageUrl: () => null,
  render: async () => null,
}
