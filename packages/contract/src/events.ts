import { z } from 'zod'
import { IsoDate, TimeOfDay } from './common'

export const EventType = z.enum(['training', 'match'])
export type EventType = z.infer<typeof EventType>

export const EventInput = z.object({
  title: z.string().trim().min(2).max(120),
  type: EventType,
  /** Calendar date, or a full ISO timestamp from a date picker. */
  date: z.union([IsoDate, z.iso.datetime({ offset: true })]),
  startTime: TimeOfDay,
  endTime: TimeOfDay,
  location: z.string().trim().min(2).max(200),
  seasonId: z.string().optional(),
})
export type EventInput = z.infer<typeof EventInput>

export const RsvpStatus = z.enum(['yes', 'no', 'maybe'])
export type RsvpStatus = z.infer<typeof RsvpStatus>

export const AttendanceStatus = z.enum(['present', 'absent', 'unexpected'])
export type AttendanceStatus = z.infer<typeof AttendanceStatus>
