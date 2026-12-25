import { Art } from '@/components/art/Art'
import type { Shown } from '@/components/art/shown'
import type { LevelId } from '@/lib/finder'

/**
 * From a first game to a hard one: four people, each doing what that is like (lacing up, waving to a
 * friend, a soft shot, a smash). What they do is the level; who does it says nothing about it, so no
 * build, age or disability stands for "beginner" or "strong".
 */
export const LEVEL_PICTURES = {
  1: { act: 'laces', who: ['striker'] },
  2: { act: 'wave', who: ['student'] },
  3: { act: 'dink', who: ['friend'] },
  4: { act: 'spike', who: ['smasher'] },
} as const satisfies Record<LevelId, Shown>

export function LevelPicture({ level }: { level: LevelId }) {
  return <Art {...LEVEL_PICTURES[level]} still className="level-picture" />
}
