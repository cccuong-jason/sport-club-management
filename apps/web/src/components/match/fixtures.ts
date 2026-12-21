import type { MatchCardData } from './data'
import type { NextMatch } from './NextMatchCard'

/*
 * Typed samples for the component gallery only (dev and test builds, COMPONENT_GALLERY=true).
 * They exist to review every card variant, sport and state, including the formats ADR 0053
 * proposes and core does not have yet. Never shown on a real screen.
 */

const H = 3_600_000

type Over = Partial<MatchCardData> & Pick<MatchCardData, 'id' | 'sport'>

export function sample(now: Date, o: Over & { inHours?: number; hours?: number }): MatchCardData {
  // Whole hours, like real kick-offs.
  const startsAt = new Date(Math.ceil((now.getTime() + (o.inHours ?? 72) * H) / H) * H)
  const { inHours: _in, hours: _h, ...rest } = o
  return {
    format: 'team_match',
    pitchType: null,
    hostName: 'FC Thao Dien',
    opponentName: null,
    host: { matches: 14, noShowRate: 0.04, lowSample: false },
    startsAt,
    endsAt: new Date(startsAt.getTime() + (o.hours ?? 1.5) * H),
    postedAt: new Date(now.getTime() - 3 * 24 * H),
    // Team posts close three hours before kick-off (core's acceptBy); games at kick-off.
    closesAt: new Date(
      startsAt.getTime() - ((o.format ?? 'team_match') === 'team_match' ? 3 : 0) * H,
    ),
    venue: {
      name: 'Thao Dien sports park',
      address: 'Thao Dien, Thu Duc',
      location: { lat: 10.803, lng: 106.733 },
      status: 'verified',
    },
    levelMin: 2,
    levelMax: 3,
    slotState: 'open',
    capacity: null,
    slotsFilled: 0,
    neededPositions: [],
    genderMix: null,
    amenities: [],
    feeSplit: 'split_even',
    teamShare: 450_000,
    pricePerPerson: null,
    depositAmount: 200_000,
    fits: null,
    depositPaid: false,
    ...rest,
  }
}

export type GallerySection = { key: string; cards: MatchCardData[] }

export function gallerySections(now: Date): GallerySection[] {
  const s = (o: Parameters<typeof sample>[1]) => sample(now, o)
  return [
    {
      key: 'scoreboard',
      cards: [
        s({ id: 'sb-7', sport: 'football', pitchType: 'seven_a_side', inHours: 4, fits: true }),
        s({
          id: 'sb-11',
          sport: 'football',
          pitchType: 'eleven_a_side',
          hostName: 'Ba Dinh Veterans',
          host: { matches: 31, noShowRate: 0.02, lowSample: false },
          venue: {
            name: 'Hang Day stadium annex',
            address: 'Ba Dinh, Hanoi',
            location: { lat: 21.03, lng: 105.84 },
            status: 'owner_claimed',
          },
          inHours: 30,
          levelMin: 3,
          levelMax: 5,
          teamShare: 1_800_000,
          depositAmount: 500_000,
          genderMix: 'men',
          amenities: ['shower', 'parking', 'bibs'],
          fits: false,
        }),
        s({
          id: 'sb-5',
          sport: 'football',
          pitchType: 'five_a_side',
          hostName: 'Ben Nghe United',
          host: { matches: 2, noShowRate: null, lowSample: true },
          postedAt: new Date(now.getTime() - 2 * H),
          inHours: 50,
          levelMin: 1,
          levelMax: 2,
          depositAmount: 0,
          teamShare: 300_000,
        }),
        s({
          id: 'sb-futsal',
          sport: 'futsal',
          pitchType: 'futsal',
          hostName: 'Cau Giay Futsal',
          venue: {
            name: 'Cau Giay indoor hall',
            address: 'Cau Giay, Hanoi',
            location: null,
            status: 'multi_source',
          },
          amenities: ['roof', 'water'],
          genderMix: 'mixed',
          inHours: 120,
        }),
        s({
          id: 'sb-volley',
          sport: 'volleyball',
          hostName: 'Q3 Spikers',
          genderMix: 'women',
          amenities: ['roof'],
          venue: {
            name: 'District 3 sports hall',
            address: 'Vo Van Tan, District 3',
            location: { lat: 10.776, lng: 106.69 },
            status: null,
          },
          feeSplit: 'host_pays',
          teamShare: 0,
          depositAmount: 0,
          inHours: 20,
        }),
        s({
          id: 'sb-basket',
          sport: 'basketball',
          hostName: 'Long Bien Hoops',
          venue: {
            name: 'Long Bien court',
            address: 'Long Bien, Hanoi',
            location: { lat: 21.04, lng: 105.89 },
            status: 'possibly_closed',
          },
          levelMin: 1,
          levelMax: 5,
          inHours: 200,
          feeSplit: 'guest_pays',
          teamShare: 600_000,
        }),
      ],
    },
    {
      key: 'scoreboardStates',
      cards: [
        s({
          id: 'st-locked',
          sport: 'football',
          pitchType: 'seven_a_side',
          slotState: 'locked',
          opponentName: 'Saigon Rangers',
          depositPaid: true,
          fits: null,
          inHours: 26,
        }),
        s({
          id: 'st-cancelled',
          sport: 'football',
          pitchType: 'five_a_side',
          slotState: 'cancelled',
          fits: null,
          inHours: 6,
        }),
        s({
          id: 'st-sparse',
          sport: 'football',
          pitchType: 'seven_a_side',
          hostName: 'Go Vap Friends',
          host: null,
          venue: { name: '', address: null, location: null, status: null },
          levelMin: 1,
          levelMax: 5,
          teamShare: null,
          depositAmount: 0,
          fits: null,
          inHours: 100,
        }),
      ],
    },
    {
      key: 'sides',
      cards: [
        s({
          id: 'sd-bad-1',
          fits: true,
          sport: 'badminton',
          format: 'singles',
          hostName: 'Q3 Shuttlers',
          capacity: 2,
          slotsFilled: 1,
          pricePerPerson: 60_000,
          amenities: ['roof', 'water'],
          venue: {
            name: 'Phu Nhuan badminton hall',
            address: 'Phu Nhuan',
            location: { lat: 10.8, lng: 106.68 },
            status: 'verified',
          },
          inHours: 2,
        }),
        s({
          id: 'sd-bad-2',
          sport: 'badminton',
          format: 'doubles',
          hostName: 'Q3 Shuttlers',
          capacity: 4,
          slotsFilled: 3,
          pricePerPerson: 70_000,
          genderMix: 'mixed',
          inHours: 9,
        }),
        s({
          id: 'sd-pickle',
          sport: 'pickleball',
          format: 'doubles',
          hostName: 'Thao Dien Pickle',
          capacity: 4,
          slotsFilled: 2,
          pricePerPerson: 90_000,
          levelMin: 1,
          levelMax: 2,
          inHours: 40,
        }),
        s({
          id: 'sd-tennis',
          sport: 'tennis',
          format: 'singles',
          hostName: 'Tay Ho Tennis',
          capacity: 2,
          slotsFilled: 2,
          slotState: 'full',
          pricePerPerson: 150_000,
          inHours: 60,
        }),
        s({
          id: 'sd-tt',
          sport: 'table_tennis',
          format: 'doubles',
          hostName: 'Dong Da Paddlers',
          capacity: 4,
          slotsFilled: 1,
          pricePerPerson: null,
          venue: { name: '', address: null, location: null, status: null },
          inHours: 150,
        }),
      ],
    },
    {
      key: 'ticket',
      cards: [
        s({
          id: 'tk-bad',
          fits: true,
          sport: 'badminton',
          format: 'open_session',
          hostName: 'Binh Thanh Badminton',
          capacity: 10,
          slotsFilled: 7,
          pricePerPerson: 80_000,
          genderMix: 'mixed',
          amenities: ['roof', 'parking', 'water'],
          levelMin: 1,
          levelMax: 3,
          inHours: 28,
        }),
        s({
          id: 'tk-pickle-almost',
          closesAt: new Date(now.getTime() + 1.5 * H),
          sport: 'pickleball',
          format: 'open_session',
          hostName: 'Thao Dien Pickle',
          capacity: 8,
          slotsFilled: 7,
          slotState: 'almost_full',
          pricePerPerson: 80_000,
          inHours: 5,
        }),
        s({
          id: 'tk-full',
          sport: 'badminton',
          format: 'open_session',
          hostName: 'Hoan Kiem Smash',
          capacity: 12,
          slotsFilled: 12,
          slotState: 'full',
          pricePerPerson: 70_000,
          inHours: 48,
        }),
        s({
          id: 'tk-wait',
          sport: 'basketball',
          format: 'open_session',
          hostName: 'Long Bien Hoops',
          capacity: 10,
          slotsFilled: 10,
          slotState: 'waitlist',
          pricePerPerson: 50_000,
          inHours: 80,
        }),
        s({
          id: 'tk-volley-fill',
          sport: 'volleyball',
          format: 'fill_in',
          hostName: 'Q3 Spikers',
          capacity: 2,
          slotsFilled: 0,
          pricePerPerson: 40_000,
          genderMix: 'women',
          inHours: 22,
        }),
      ],
    },
    {
      key: 'lineup',
      cards: [
        s({
          id: 'ln-7',
          fits: true,
          sport: 'football',
          format: 'fill_in',
          pitchType: 'seven_a_side',
          hostName: 'FC Ben Nghe',
          capacity: 2,
          neededPositions: ['mf', 'fw'],
          pricePerPerson: 60_000,
          inHours: 10,
        }),
        s({
          id: 'ln-11',
          sport: 'football',
          format: 'fill_in',
          pitchType: 'eleven_a_side',
          hostName: 'Ba Dinh Veterans',
          capacity: 3,
          neededPositions: ['gk', 'df', 'df'],
          pricePerPerson: 80_000,
          inHours: 70,
        }),
        s({
          id: 'ln-futsal',
          sport: 'futsal',
          format: 'fill_in',
          pitchType: 'futsal',
          hostName: 'Cau Giay Futsal',
          capacity: 1,
          neededPositions: ['gk'],
          pricePerPerson: null,
          inHours: 30,
        }),
        s({
          id: 'ln-5',
          sport: 'football',
          format: 'fill_in',
          pitchType: 'five_a_side',
          hostName: 'Go Vap Friends',
          capacity: 2,
          slotsFilled: 1,
          neededPositions: ['fw'],
          pricePerPerson: 50_000,
          inHours: 140,
        }),
      ],
    },
  ]
}

/**
 * Long titles in a narrow column, like the side column of a game's own page (26rem at desktop):
 * the stage title takes two lines there instead of losing its words.
 */
export function narrowSamples(now: Date): MatchCardData[] {
  const s = (o: Parameters<typeof sample>[1]) => sample(now, o)
  return [
    s({
      id: 'nr-ticket',
      sport: 'badminton',
      format: 'open_session',
      hostName: 'Thu Duc Evening Badminton Club',
      capacity: 10,
      slotsFilled: 6,
      pricePerPerson: 80_000,
      inHours: 30,
    }),
    s({
      id: 'nr-lineup',
      sport: 'football',
      format: 'fill_in',
      pitchType: 'seven_a_side',
      hostName: 'Saigon South Sunday Morning Friends',
      capacity: 2,
      neededPositions: ['df', 'fw'],
      pricePerPerson: 60_000,
      inHours: 52,
    }),
    s({
      id: 'nr-scoreboard',
      fits: true,
      sport: 'football',
      pitchType: 'seven_a_side',
      hostName: 'Saigon South Sunday Morning Friends',
      inHours: 76,
    }),
  ]
}

/**
 * Cards at the edge of the wide layout (exactly 28rem): the stage columns are tightest there,
 * so a level range with its pips must still fit under "waiting for an opponent".
 */
export function edgeSamples(now: Date): MatchCardData[] {
  const s = (o: Parameters<typeof sample>[1]) => sample(now, o)
  return [
    s({
      id: 'eg-scoreboard',
      sport: 'football',
      hostName: 'Ba Dinh Veterans',
      levelMin: 3,
      levelMax: 5,
      inHours: 30,
    }),
    s({
      id: 'eg-scoreboard-fits',
      sport: 'basketball',
      hostName: 'Long Bien Hoops',
      levelMin: 2,
      levelMax: 3,
      fits: true,
      inHours: 54,
    }),
  ]
}

/** Home's next-match card: an agreed match five days away, on a verified venue. */
export function nextMatchSample(now: Date): NextMatch {
  return {
    ownTeam: 'FC Ben Nghe',
    opponent: 'FC Thao Dien',
    startsAt: new Date(Math.ceil((now.getTime() + 5 * 24 * H) / H) * H),
    sport: 'football',
    pitchType: 'seven_a_side',
    venue: 'Hoa Lu pitch',
    venueAddress: 'District 1',
    venueStatus: 'verified',
    statusLabel: '',
  }
}

/** Home's compact cards: a team match that fits, one closing soon, and a per-player game. */
export function compactSamples(now: Date): MatchCardData[] {
  const s = (o: Parameters<typeof sample>[1]) => sample(now, o)
  return [
    s({
      id: 'cp-tennis',
      sport: 'tennis',
      hostName: 'Saigon Tennis Club',
      teamShare: 150_000,
      levelMin: 2,
      levelMax: 4,
      fits: true,
      postedAt: new Date(now.getTime() - 2 * H),
      inHours: 30,
    }),
    s({
      id: 'cp-futsal',
      sport: 'futsal',
      pitchType: 'futsal',
      hostName: 'Cau Giay Futsal',
      teamShare: 225_000,
      levelMin: 1,
      levelMax: 3,
      venue: {
        name: 'Cau Giay hall',
        address: 'Cau Giay, Hanoi',
        location: { lat: 21.03, lng: 105.79 },
        status: 'verified',
      },
      inHours: 4.5,
    }),
    s({
      id: 'cp-badminton',
      sport: 'badminton',
      format: 'open_session',
      hostName: 'Binh Thanh Badminton',
      capacity: 10,
      slotsFilled: 8,
      pricePerPerson: 80_000,
      inHours: 52,
    }),
  ]
}
