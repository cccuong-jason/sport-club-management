import { ICONS } from '@/components/icons/icons'

const ROUND = 'M8 3H16L21 8V16L16 21H8L3 16V8Z'

/** The ball of each sport on a medal, drawn as the icons are (24 grid, weight 2, cut corners). */
const BALL_SIGNS: Partial<Record<string, string>> = {
  football: ICONS.ball,
  futsal: ICONS.ball,
  basketball: `${ROUND}M3 12H21M12 3V21M6 5L8.5 9V15L6 19M18 5L15.5 9V15L18 19`,
  volleyball: `${ROUND}M12 12L13.5 7L18.5 5.5M12 12L15.6 15.8L14.4 21M12 12L6.9 13.2L3 9.6M15 10.8L21 9.8M11.5 15.2L9.4 20.9M9.5 10L5.6 5.3`,
  badminton:
    'M9 15L4.5 3.5H19.5L15 15ZM9 15V18.5L11 21H13L15 18.5V15M10.8 15L9.5 3.5M13.2 15L14.5 3.5M6.6 9H17.4',
  tennis: `${ROUND}M6 5L9.5 9V15L6 19M18 5L14.5 9V15L18 19`,
  pickleball: `${ROUND}M7.5 8.5H9.7M14.3 8.5H16.5M10.9 12H13.1M7.5 15.5H9.7M14.3 15.5H16.5`,
  table_tennis: 'M7 3H13L17 7V12L13.5 15.5H6.5L3 12V7ZM8.5 15.5V21H11.5V15.5M18 17.5H20.5V20H18Z',
}

/** Matches of all sports together belong to none of them. */
export const matchSign = (sport: string | undefined) => (sport && BALL_SIGNS[sport]) || ICONS.trophy
