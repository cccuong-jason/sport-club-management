# 0075. Facts stand upright, in a face of their own

- Status: Proposed (owner approved the comparison, 31 Dec 2026)
- Date: 2026-12-31
- Builds on: ADR 0059 (the visual system), 0066 (the picker card), 0070 (profile pages)
- Amended by: [0081](0081-the-landing-is-a-changing-room-and-a-lit-city.md) (the landing's display face leaned as a whole), until [0087](0087-the-common-flat-style-stands-upright.md) set it upright

## Context

Times, names, small numbers and labels were slanted or set in the heaviest weight side by side. With several of them on one
screen nothing led, and small slanted figures were hard to read. Vietnamese marks made it worse.

## Decision

- **Three roles.** Nunito 800/900 (`--font-num`): headings, names and the big number. Be Vietnam Pro (`--font-body`): paragraphs,
  buttons, fields, empty states. The new `--font-info`, 500 and 600: labels and values of facts, second lines of a game
  row, counts, table cells, notes about data, small stats on a card.
- Labels are 15 px, values 17 px, and nothing is under 12 px. Dense cards go down to 14/16. `.info-label`, `.info-value`,
  `.info-table`, or `font-info` for the face alone.
- **At most one slanted text on a screen or card:** its biggest number, or its title when it has no number. On the profile card
  the number leans and the name stands; on the other profile pages the name leans.
- The logo, the cuts of courts, and icons of navigation and actions keep their lean. An icon beside a fact is upright
  (`<Icon upright>`).
- `e2e/facts.spec.ts` measures both rules on the main pages.

## The face

IBM Plex Sans Condensed, SIL OFL 1.1, cut to Latin and Vietnamese with the dong sign and served by us. "Plex" is a reserved font
name: a changed file may not carry it, and a subset is a changed file. So the files and the CSS call it **Info Condensed**, and
the licence text beside them names the original. The mobile app uses the same name.

## Consequences

- Two more font files, 16.3 KB each, loaded after the text is on screen (`swap`, with a fallback of the same width). `-ext`
  files, 8.4 KB each, load only for letters outside Latin and Vietnamese. No JavaScript.
- A condensed face at 17 px is about as wide as the old one at 15 px, so tables and cards keep their columns.
