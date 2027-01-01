import { describe, expect, test } from 'vitest'
import {
  buildOpenApiDocument,
  DeviceInput,
  DeviceView,
  MobilePushData,
  NotificationChannelKind,
} from '../src'

/* The installed app (ADR 0082). */

const token = `cXy_1-z:APA91b.${'t'.repeat(130)}`

describe('DeviceInput', () => {
  test('a Firebase token, a platform and a language', () => {
    const input = { platform: 'android', token, locale: 'vi' }
    expect(DeviceInput.parse(input)).toEqual(input)
    expect(DeviceInput.safeParse({ ...input, platform: 'ios', locale: 'en' }).success).toBe(true)
  })

  test.each([
    { platform: 'web' },
    { locale: 'fr' },
    { token: 'short' },
    { token: 't'.repeat(1025) },
    { token: `with space ${token}` },
    { token: `${token}\n` },
    { token: undefined },
  ])('refuses %j', (bad) => {
    expect(
      DeviceInput.safeParse({ platform: 'android', token, locale: 'vi', ...bad }).success,
    ).toBe(false)
  })
})

test('a device view drops a token that slips in', () => {
  const view = {
    id: '01900000-0000-7000-8000-000000000001',
    platform: 'android',
    locale: 'vi',
    createdAt: '2027-01-01T00:00:00.000Z',
  }
  expect(DeviceView.parse({ ...view, token })).toEqual(view)
})

test('push data is strings only, and a game or club id only when there is one', () => {
  const data = { type: 'gameCancelled', notificationId: '01900000-0000-7000-8000-000000000001' }
  expect(MobilePushData.parse(data)).toEqual(data)
  for (const gameId of [7, 'game-7'])
    expect(MobilePushData.safeParse({ ...data, gameId }).success).toBe(false)
  // expo-notifications parses a data key named `body` in a way of its own.
  expect(Object.keys(MobilePushData.shape).sort()).toEqual([
    'clubId',
    'gameId',
    'notificationId',
    'type',
  ])
})

test('the channel and the three routes are in the OpenAPI document', () => {
  expect(NotificationChannelKind.options).toContain('mobile_push')
  const { paths } = buildOpenApiDocument({ title: 'x', version: '0' }) as {
    paths: Record<string, Record<string, { operationId: string; responses: object }>>
  }
  const codes = (path: string, method: string) => Object.keys(paths[path]![method]!.responses)
  expect(codes('/v1/me/devices', 'post')).toEqual(expect.arrayContaining(['200', '201', '400']))
  expect(codes('/v1/me/devices/{deviceId}', 'delete')).toEqual(
    expect.arrayContaining(['204', '404']),
  )
  expect(codes('/v1/me/devices/test', 'post')).toEqual(
    expect.arrayContaining(['200', '409', '429', '503']),
  )
})
