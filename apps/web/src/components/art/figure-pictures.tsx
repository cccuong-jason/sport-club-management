import { Player } from '@/components/brand/Player'
import type { FigurePicture } from '@/components/profile/FigureRadios'
import { FIGURE_CHOICES } from './figures'
import { Drawn } from './Drawn'
import { portrait } from './portrait'

/** Every figure there is to choose, the neutral one first. */
export const figurePictures = (): FigurePicture[] => [
  {
    figure: null,
    kit: 'tomato',
    thing: 'none',
    picture: <Player sport={null} move="stand" worn still />,
  },
  ...FIGURE_CHOICES.map(({ who, ...f }) => ({
    ...f,
    picture: <Drawn one pic={portrait(who)} />,
  })),
]
