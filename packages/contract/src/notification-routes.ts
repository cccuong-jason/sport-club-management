import { z } from 'zod'
import { Id, Problem } from './common'
import { DeviceInput, DeviceView } from './devices'
import {
  MarkAllReadResponse,
  MyNotificationPage,
  NotificationListQuery,
  NotificationPage,
  NotificationPreferences,
  PushSubscriptionInput,
  PushSubscriptionView,
  PushTestResult,
  UpdateNotificationPreferences,
  VapidKeyResponse,
  VenueFollowList,
  VenueFollowView,
} from './notifications'
import type { RouteDef } from './routes'
import { SmsWebhookAck, SmsWebhookParams, SmsWebhookQuery } from './sms'

const ClubParams = z.object({ clubId: Id })
const NotificationParams = z.object({ clubId: Id, notificationId: Id })
const MyNotificationParams = z.object({ notificationId: Id })
const SubscriptionParams = z.object({ subscriptionId: Id })
const DeviceParams = z.object({ deviceId: Id })
const VenueFollowParams = z.object({ clubId: Id, venueId: Id })

const problem = (description: string) => ({ description, schema: Problem })

const userProblems = {
  400: problem('Validation failed (`validation_failed`, `bad_request`)'),
  401: problem('Not signed in (`unauthenticated`)'),
  500: problem('Unexpected error'),
}
const clubProblems = {
  ...userProblems,
  404: problem('Club or notification not found, or not yours (`not_found`)'),
}

export const notificationRoutes = {
  listNotifications: {
    method: 'get',
    path: '/v1/clubs/{clubId}/notifications',
    operationId: 'listNotifications',
    summary: "The caller's notifications in this club, newest first, with the unread count",
    tags: ['notifications'],
    auth: 'user',
    params: ClubParams,
    query: NotificationListQuery,
    responses: { 200: { description: 'A page', schema: NotificationPage }, ...clubProblems },
  },
  markNotificationRead: {
    method: 'post',
    path: '/v1/clubs/{clubId}/notifications/{notificationId}/read',
    operationId: 'markNotificationRead',
    summary: 'Mark one of the caller’s notifications read (idempotent)',
    tags: ['notifications'],
    auth: 'user',
    params: NotificationParams,
    responses: { 204: { description: 'Read' }, ...clubProblems },
  },
  markAllNotificationsRead: {
    method: 'post',
    path: '/v1/clubs/{clubId}/notifications/read-all',
    operationId: 'markAllNotificationsRead',
    summary: "Mark all of the caller's notifications in this club read (idempotent)",
    tags: ['notifications'],
    auth: 'user',
    params: ClubParams,
    responses: {
      200: { description: 'How many changed', schema: MarkAllReadResponse },
      ...clubProblems,
    },
  },
  listMyNotifications: {
    method: 'get',
    path: '/v1/me/notifications',
    operationId: 'listMyNotifications',
    summary:
      "All of the caller's notifications, their own (games) and those of every club they are in, newest first, with the unread count",
    tags: ['notifications'],
    auth: 'user',
    query: NotificationListQuery,
    responses: { 200: { description: 'A page', schema: MyNotificationPage }, ...userProblems },
  },
  markMyNotificationRead: {
    method: 'post',
    path: '/v1/me/notifications/{notificationId}/read',
    operationId: 'markMyNotificationRead',
    summary: 'Mark one of the caller’s notifications read, with or without a club (idempotent)',
    tags: ['notifications'],
    auth: 'user',
    params: MyNotificationParams,
    responses: {
      204: { description: 'Read' },
      404: problem('Not found or not yours (`not_found`)'),
      ...userProblems,
    },
  },
  markAllMyNotificationsRead: {
    method: 'post',
    path: '/v1/me/notifications/read-all',
    operationId: 'markAllMyNotificationsRead',
    summary: "Mark all of the caller's notifications read, with and without a club (idempotent)",
    tags: ['notifications'],
    auth: 'user',
    responses: {
      200: { description: 'How many changed', schema: MarkAllReadResponse },
      ...userProblems,
    },
  },
  acknowledgeMyNotification: {
    method: 'post',
    path: '/v1/me/notifications/{notificationId}/receipt',
    operationId: 'acknowledgeMyNotification',
    summary: 'The push was shown on a device: a pending SMS fallback is skipped (idempotent)',
    tags: ['notifications'],
    auth: 'user',
    params: MyNotificationParams,
    responses: {
      204: { description: 'Recorded' },
      404: problem('Not found or not yours (`not_found`)'),
      ...userProblems,
    },
  },
  getNotificationPreferences: {
    method: 'get',
    path: '/v1/me/notification-preferences',
    operationId: 'getNotificationPreferences',
    summary: 'Channels per category, quiet hours and digest setting (defaults when never set)',
    tags: ['notifications'],
    auth: 'user',
    responses: {
      200: { description: 'Preferences', schema: NotificationPreferences },
      ...userProblems,
    },
  },
  updateNotificationPreferences: {
    method: 'put',
    path: '/v1/me/notification-preferences',
    operationId: 'updateNotificationPreferences',
    summary: 'Change preferences; only the listed category/channel pairs change',
    tags: ['notifications'],
    auth: 'user',
    body: UpdateNotificationPreferences,
    responses: {
      200: { description: 'Preferences after the change', schema: NotificationPreferences },
      409: problem('`version` is stale (`preferences_version_conflict`)'),
      ...userProblems,
    },
  },
  registerPushSubscription: {
    method: 'post',
    path: '/v1/me/push-subscriptions',
    operationId: 'registerPushSubscription',
    summary: 'Register a web push subscription; registering the same endpoint again is a no-op',
    tags: ['notifications'],
    auth: 'user',
    body: PushSubscriptionInput,
    responses: {
      201: { description: 'Registered', schema: PushSubscriptionView },
      200: { description: 'Already registered (replay)', schema: PushSubscriptionView },
      ...userProblems,
    },
  },
  unregisterPushSubscription: {
    method: 'delete',
    path: '/v1/me/push-subscriptions/{subscriptionId}',
    operationId: 'unregisterPushSubscription',
    summary: 'Remove one of the caller’s push subscriptions',
    tags: ['notifications'],
    auth: 'user',
    params: SubscriptionParams,
    responses: {
      204: { description: 'Removed' },
      404: problem('Not found or not yours (`not_found`)'),
      ...userProblems,
    },
  },
  sendTestPush: {
    method: 'post',
    path: '/v1/me/push-subscriptions/test',
    operationId: 'sendTestPush',
    summary: "Send a test notification to every one of the caller's browsers now",
    tags: ['notifications'],
    auth: 'user',
    responses: {
      200: { description: 'What the push services answered', schema: PushTestResult },
      409: problem('The caller has no push subscription (`no_push_subscription`)'),
      429: problem('Too many test pushes (`too_many_requests`)'),
      503: problem('Web push is not configured (`channel_not_configured`)'),
      ...userProblems,
    },
  },
  registerDevice: {
    method: 'post',
    path: '/v1/me/devices',
    operationId: 'registerDevice',
    summary:
      'Register the installed app for push; send it again on every start and when the token or language changes',
    tags: ['notifications'],
    auth: 'user',
    body: DeviceInput,
    responses: {
      201: { description: 'Registered for the caller', schema: DeviceView },
      200: { description: 'Already registered; seen again', schema: DeviceView },
      ...userProblems,
    },
  },
  unregisterDevice: {
    method: 'delete',
    path: '/v1/me/devices/{deviceId}',
    operationId: 'unregisterDevice',
    summary: 'Remove one of the caller’s devices (on sign-out)',
    tags: ['notifications'],
    auth: 'user',
    params: DeviceParams,
    responses: {
      204: { description: 'Removed' },
      404: problem('Not found or not yours (`not_found`)'),
      ...userProblems,
    },
  },
  sendDeviceTestPush: {
    method: 'post',
    path: '/v1/me/devices/test',
    operationId: 'sendDeviceTestPush',
    summary: "Send a test notification to every one of the caller's devices now",
    tags: ['notifications'],
    auth: 'user',
    responses: {
      200: { description: 'What the push service answered', schema: PushTestResult },
      409: problem('The caller has no device (`no_push_subscription`)'),
      429: problem('Too many test pushes, browsers included (`too_many_requests`)'),
      503: problem('No push service for any of the devices yet (`channel_not_configured`)'),
      ...userProblems,
    },
  },
  acknowledgeNotification: {
    method: 'post',
    path: '/v1/clubs/{clubId}/notifications/{notificationId}/receipt',
    operationId: 'acknowledgeNotification',
    summary:
      'The service worker or the app showed this notification (idempotent); a pending SMS fallback is skipped',
    tags: ['notifications'],
    auth: 'user',
    params: NotificationParams,
    responses: { 204: { description: 'Recorded' }, ...clubProblems },
  },
  smsDeliveryReport: {
    method: 'get',
    path: '/v1/webhooks/sms/{provider}',
    operationId: 'smsDeliveryReport',
    summary:
      'SMS delivery report callback (eSMS calls it with GET and query params; shared token in the query), idempotent per report',
    tags: ['notifications'],
    auth: 'none',
    params: SmsWebhookParams,
    query: SmsWebhookQuery,
    responses: {
      200: {
        description: 'Recorded (replays are counted, not applied twice)',
        schema: SmsWebhookAck,
      },
      400: problem('Not a delivery report of this provider (`webhook_malformed`)'),
      401: problem('Missing or wrong token (`webhook_unauthorized`)'),
      404: problem('Not the configured provider (`not_found`)'),
      503: problem('SMS is not configured (`sms_not_configured`)'),
      500: problem('Unexpected error'),
    },
  },
  getVapidPublicKey: {
    method: 'get',
    path: '/v1/push/vapid-public-key',
    operationId: 'getVapidPublicKey',
    summary: 'Application server key for web push subscriptions',
    tags: ['notifications'],
    auth: 'none',
    responses: {
      200: { description: 'Key, or null when not configured', schema: VapidKeyResponse },
      500: problem('Unexpected error'),
    },
  },
  listVenueFollows: {
    method: 'get',
    path: '/v1/clubs/{clubId}/venue-follows',
    operationId: 'listVenueFollows',
    summary: 'Venues this club follows (status changes are notified to its members)',
    tags: ['notifications'],
    auth: 'user',
    params: ClubParams,
    responses: { 200: { description: 'Follows', schema: VenueFollowList }, ...clubProblems },
  },
  followVenue: {
    method: 'put',
    path: '/v1/clubs/{clubId}/venue-follows/{venueId}',
    operationId: 'followVenue',
    summary: 'Follow a venue as a club (admin; idempotent)',
    tags: ['notifications'],
    auth: 'user',
    params: VenueFollowParams,
    responses: {
      200: { description: 'Following', schema: VenueFollowView },
      403: problem('Club admin role required (`forbidden`)'),
      ...clubProblems,
      404: problem('Club or venue not found (`not_found`)'),
    },
  },
  unfollowVenue: {
    method: 'delete',
    path: '/v1/clubs/{clubId}/venue-follows/{venueId}',
    operationId: 'unfollowVenue',
    summary: 'Stop following a venue (admin)',
    tags: ['notifications'],
    auth: 'user',
    params: VenueFollowParams,
    responses: {
      204: { description: 'Not following any more' },
      403: problem('Club admin role required (`forbidden`)'),
      ...clubProblems,
      404: problem('Club not found, or the club does not follow it (`not_following`)'),
    },
  },
} satisfies Record<string, RouteDef>
