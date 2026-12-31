import { cardBack, cardFront, type CardArt, type CardInput } from '@scm/card'

/** The card's drawings are files (public/card), so they are in no page's code. */
export const ART: CardArt = {
  mark: (sport) => `<use href="/card/marks.svg#${sport}" width="200" height="200"/>`,
  city: '<use href="/card/city.svg#city" width="1000" height="748"/>',
  logo: '<use href="/card/marks.svg#logo" x="-24" y="-54" width="706" height="136"/>',
}

/** The small drawing of a skill, one file for each sport. */
export const skillArt = (sport: string, skill: string) => `/card/skills/${sport}.svg#${skill}`

/** A card as it goes to the browser: everything but the drawings. */
export type CardView = Omit<CardInput, 'art'>

export const frontOf = (card: CardView) => cardFront({ ...card, art: ART })
export const backOf = (card: CardView) => cardBack({ ...card, art: ART })
