import { z } from 'zod'
import { Id, Problem } from './common'
import {
  MarkAllReadResponse,
  NotificationListQuery,
  NotificationPage,
  NotificationPreferences,
  PushSubscriptionInput,
  PushSubscriptionView,
  UpdateNotificationPreferences,
  VapidKeyResponse,
  VenueFollowList,
  VenueFollowView,
} from './notifications'
import type { RouteDef } from './routes'

const ClubParams = z.object({ clubId: Id })
const NotificationParams = z.object({ clubId: Id, notificationId: Id })
const SubscriptionParams = z.object({ subscriptionId: Id })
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
