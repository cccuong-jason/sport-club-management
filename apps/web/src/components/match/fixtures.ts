import type { MatchCardData } from './data'
import type { NextMatch } from './NextMatchHero'

/** Gallery games are free to leave for a few more hours (ADR 0053's leave cut-off). */
const LEAVE_FREE = new Date(Date.now() + 6 * 3_600_000).toISOString()

/*
 * Typed samples for the component gallery only (dev and test builds, COMPONENT_GALLERY=true).
 * They show every card and state. Never shown on a real screen.
 */

const H = 3_600_000

type Over = Partial<Omit<MatchCardData, 'venue'>> &
  Pick<MatchCardData, 'id' | 'sport'> & {
    venue?: Partial<MatchCardData['venue']>
    inHours?: number
  }

function sample(now: Date, { inHours = 72, venue, ...o }: Over): MatchCardData {
  // Whole hours, like real kick-offs.
  const startsAt = new Date(Math.ceil((now.getTime() + inHours * H) / H) * H)
  const team = o.format === 'team_match'
  return {
    format: 'open_session',
    pitchType: null,
    hostName: team ? 'Ba Dinh Veterans' : 'Minh',
    note: null,
    hostReliability: { kind: 'rate', percent: 96, hosted: 25 },
    startsAt,
    endsAt: new Date(startsAt.getTime() + 1.5 * H),
    // Team posts close three hours before kick-off (core's acceptBy); games at kick-off.
    closesAt: new Date(startsAt.getTime() - (team ? 3 : 0) * H),
    levelMin: 2,
    levelMax: 4,
    slotState: 'open',
    capacity: team ? null : 10,
    slotsFilled: team ? 0 : 8,
    openPositions: [],
    levelGap: null,
    myPlace: null,
    terms: team
      ? { kind: 'match', shareToken: 'gallery-sample-token', pitchShare: 300_000, deposit: 0 }
      : { kind: 'game', pricePerPerson: 60_000, joinMode: 'instant', leaveFreeUntil: LEAVE_FREE },
    ...o,
    venue: {
      name: 'Hoa Lu pitch',
      address: null,
      district: 'District 1',
      location: { lat: 10.788, lng: 106.702 },
      status: 'verified',
      ...venue,
    },
  }
}

export const galleryCaptain = {
  clubId: '00000000-0000-4000-8000-000000000001',
  name: 'FC Ben Nghe',
}

/** The three cards of the owner's mock come first in `people` and `team`. */
export function gallerySections(
  now: Date,
): { key: 'people' | 'team' | 'states'; cards: MatchCardData[] }[] {
  const s = (o: Over) => sample(now, o)
  const team = (o: Over) => s({ format: 'team_match', pitchType: 'seven_a_side', ...o })
  return [
    {
      key: 'people',
      cards: [
        s({
          id: 'pp-football',
          sport: 'football',
          note: 'Friendly five-a-side, all for fun',
          hostReliability: { kind: 'never_cancelled', hosted: 8 },
          levelMin: 1,
          levelMax: 3,
          levelGap: 0,
          inHours: 9,
        }),
        s({
          id: 'pp-badminton',
          sport: 'badminton',
          format: 'doubles',
          hostName: 'Lan',
          note: 'Mixed doubles, partners rotate',
          levelGap: -1,
          capacity: 6,
          slotsFilled: 5,
          closesAt: new Date(now.getTime() + 80 * 60_000),
          venue: { name: 'Phu Nhuan sports hall', district: 'Phu Nhuan' },
          inHours: 1.5,
        }),
        s({
          id: 'pp-new-host',
          sport: 'basketball',
          hostName: 'Quang',
          hostReliability: { kind: 'new' },
          capacity: 12,
          slotsFilled: 3,
          levelMin: 1,
          levelMax: 5,
          venue: { status: 'multi_source' },
          inHours: 30,
        }),
        // A sparse row: no venue yet, so no district and no trust mark.
        s({
          id: 'pp-sparse',
          sport: 'volleyball',
          format: 'fill_in',
          capacity: 2,
          slotsFilled: 0,
          venue: { name: '', district: null, location: null, status: null },
          inHours: 100,
        }),
        s({
          id: 'pp-positions',
          sport: 'football',
          format: 'fill_in',
          hostName: 'Hoang',
          capacity: 5,
          slotsFilled: 3,
          openPositions: ['mf', 'fw'],
          levelGap: 2,
          inHours: 50,
        }),
        s({
          id: 'pp-request',
          sport: 'pickleball',
          capacity: 20,
          slotsFilled: 11,
          terms: {
            kind: 'game',
            pricePerPerson: 0,
            joinMode: 'request',
            leaveFreeUntil: LEAVE_FREE,
          },
          venue: { status: 'possibly_closed' },
          inHours: 60,
        }),
      ],
    },
    {
      key: 'team',
      cards: [
        team({
          id: 'tm-7',
          sport: 'football',
          closesAt: new Date(now.getTime() + 3 * H - 1000),
          levelGap: 0,
          venue: { name: 'Tao Dan pitch', district: 'District 3' },
          inHours: 96,
        }),
        team({
          id: 'tm-futsal',
          sport: 'futsal',
          pitchType: 'futsal',
          hostName: 'Cau Giay Futsal',
          hostReliability: { kind: 'new' },
          inHours: 26,
        }),
        team({
          id: 'tm-long',
          sport: 'tennis',
          pitchType: null,
          hostName: 'Saigon South Sunday Morning Friends',
          levelMin: 3,
          levelMax: 3,
          inHours: 48,
        }),
      ],
    },
    {
      key: 'states',
      cards: [
        s({ id: 'st-cancelled', sport: 'football', slotState: 'cancelled' }),
        s({
          id: 'st-joined',
          sport: 'badminton',
          href: '/games/mine',
          myPlace: 'confirmed',
          capacity: 4,
          slotsFilled: 3,
        }),
        s({ id: 'st-offered', sport: 'badminton', href: '/games/mine', myPlace: 'offered' }),
        s({
          id: 'st-requested',
          sport: 'pickleball',
          href: '/games/mine',
          myPlace: 'requested',
          capacity: 4,
          slotsFilled: 2,
        }),
        s({
          id: 'st-waitlisted',
          sport: 'basketball',
          href: '/games/mine',
          myPlace: 'waitlisted',
          slotState: 'waitlist',
          capacity: 6,
          slotsFilled: 6,
        }),
        // The smallest and the largest game core allows, and an odd number.
        s({ id: 'st-two', sport: 'tennis', format: 'singles', capacity: 2, slotsFilled: 1 }),
        s({ id: 'st-fourteen', sport: 'football', capacity: 14, slotsFilled: 9 }),
        s({ id: 'st-twenty-two', sport: 'football', capacity: 22, slotsFilled: 15 }),
        s({ id: 'st-unknown', sport: 'basketball', capacity: null, slotsFilled: 5 }),
        s({ id: 'st-odd', sport: 'volleyball', capacity: 13, slotsFilled: 4 }),
        s({ id: 'st-forty', sport: 'futsal', capacity: 40, slotsFilled: 23 }),
        s({ id: 'st-full', sport: 'table_tennis', slotState: 'full', slotsFilled: 10 }),
        s({ id: 'st-locked', sport: 'other', slotState: 'locked' }),
        team({ id: 'st-team-locked', sport: 'football', slotState: 'locked' }),
      ],
    },
  ]
}

/** Home's compact cards. */
export function compactSamples(now: Date): MatchCardData[] {
  const s = (o: Over) => sample(now, { levelGap: 0, ...o })
  return [
    s({ id: 'cp-1', sport: 'football', note: 'Friendly, all for fun', inHours: 9 }),
    s({
      id: 'cp-2',
      sport: 'badminton',
      format: 'doubles',
      note: 'Mixed doubles, partners rotate',
      closesAt: new Date(now.getTime() + 80 * 60_000),
      venue: { district: 'Phu Nhuan' },
      inHours: 1.5,
    }),
    s({
      id: 'cp-3',
      sport: 'tennis',
      note: 'A long title that needs its two lines and then some more words than fit',
      venue: {
        district: null,
        address: '14 A Very Long Street Name, Ward 12, Binh Thanh District',
      },
      inHours: 12,
    }),
  ]
}

/** The hero: to answer, answered, closed without directions, and a game. */
export function nextMatchSamples(now: Date): NextMatch[] {
  const at = (days: number) => new Date(Math.ceil((now.getTime() + days * 24 * H) / H) * H)
  const venue: NextMatch['venue'] = {
    name: 'Hoa Lu pitch',
    location: { lat: 10.788, lng: 106.702 },
    status: 'verified',
  }
  const match = {
    kind: 'match',
    startsAt: at(4),
    sport: 'football',
    venue,
    statusLabel: '',
    attendance: null,
    organiserNote: null,
    ownTeam: 'FC Ben Nghe',
    opponent: 'Tan Dinh United',
    sideSize: 7,
  } satisfies NextMatch
  // Not a real match: answering in the gallery is refused, and the card goes back.
  const answers = {
    clubId: galleryCaptain.clubId,
    matchId: '00000000-0000-4000-8000-000000000002',
    going: 6,
    open: true,
  }
  return [
    {
      ...match,
      attendance: { ...answers, mine: 'pending' },
      organiserNote: 'Wear white, pay for the pitch on the day',
    },
    { ...match, attendance: { ...answers, mine: 'going', going: 7 } },
    {
      ...match,
      attendance: { ...answers, mine: 'going', going: 7, open: false },
      venue: { ...venue, location: null, status: null },
    },
    {
      kind: 'game',
      startsAt: at(0.3),
      sport: 'badminton',
      venue,
      statusLabel: '',
      attendance: null,
      organiserNote: null,
      title: 'Mixed doubles, partners rotate',
      hostName: 'Lan',
      taken: 5,
      capacity: 6,
      plays: true,
      hosts: false,
    },
  ]
}

/** Every kind of line-up on the court card (ADR 0079). */
export function courtSamples(now: Date): MatchCardData[] {
  const s = (o: Over) => sample(now, o)
  return [
    s({
      id: 'court-positions',
      sport: 'football',
      format: 'fill_in',
      capacity: 5,
      slotsFilled: 3,
      openPositions: ['mf', 'fw'],
      positions: [
        { position: 'gk', taken: 1, capacity: 1 },
        { position: 'df', taken: 2, capacity: 2 },
        { position: 'mf', taken: 0, capacity: 1 },
        { position: 'fw', taken: 0, capacity: 1 },
      ],
      inHours: 9,
    }),
    s({
      id: 'court-doubles',
      sport: 'badminton',
      format: 'doubles',
      capacity: 4,
      slotsFilled: 3,
      sides: [
        { taken: 2, capacity: 2 },
        { taken: 1, capacity: 2 },
      ],
      levelMin: 3,
      levelMax: 3,
      levelGap: 0,
    }),
    s({
      id: 'court-session',
      sport: 'basketball',
      capacity: 14,
      slotsFilled: 9,
      levelMin: 1,
      levelMax: 5,
    }),
    s({
      id: 'court-cancelled',
      sport: 'pickleball',
      capacity: 8,
      slotsFilled: 5,
      slotState: 'cancelled',
    }),
    s({
      id: 'court-groups',
      sport: 'futsal',
      format: 'fill_in',
      capacity: 12,
      slotsFilled: 5,
      openPositions: ['df', 'mf', 'fw'],
      positions: [
        { position: 'gk', taken: 1, capacity: 1 },
        { position: 'df', taken: 2, capacity: 5 },
        { position: 'mf', taken: 2, capacity: 4 },
        { position: 'fw', taken: 0, capacity: 2 },
      ],
      levelMin: 4,
      levelMax: 5,
      levelGap: 1,
    }),
    s({
      id: 'court-teams',
      sport: 'football',
      format: 'team_match',
      pitchType: 'seven_a_side',
    }),
    s({
      id: 'court-joined',
      sport: 'tennis',
      format: 'singles',
      capacity: 2,
      slotsFilled: 1,
      myPlace: 'confirmed',
    }),
    s({
      id: 'court-volleyball',
      sport: 'volleyball',
      capacity: 24,
      slotsFilled: 24,
      slotState: 'full',
    }),
  ]
}
