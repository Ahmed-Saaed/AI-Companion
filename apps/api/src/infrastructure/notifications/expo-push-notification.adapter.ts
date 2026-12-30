/**
 * WHY ExpoPushNotificationAdapter USES BATCH CHUNKING AND SEPARATES DeviceNotRegistered:
 * Expo Push API accepts up to 100 messages per HTTP call and returns per-ticket statuses.
 * Returning invalidTokens separately from retryableError lets PushNotificationProcessor
 * prune dead DeviceNotRegistered tokens immediately while BullMQ retries transient 5xx
 * outages with 5s/25s/125s backoff. Expo push tokens are never logged.
 */
import { Expo, type ExpoPushMessage } from 'expo-server-sdk';
import type {
  NotificationPort,
  PushNotificationMessage,
  SendPushNotificationsResult,
} from '../ports/index.js';

export class ExpoPushNotificationAdapter implements NotificationPort {
  private readonly expo: Expo;

  constructor(accessToken?: string) {
    this.expo = new Expo(accessToken ? { accessToken } : {});
  }

  async sendPushNotifications(
    requests: readonly PushNotificationMessage[],
  ): Promise<SendPushNotificationsResult> {
    if (requests.length === 0) {
      return { invalidTokens: [] };
    }

    const invalidTokens = new Set<string>();
    const validMessages: ExpoPushMessage[] = [];
    const tokenOrder: string[] = [];

    for (const req of requests) {
      if (!Expo.isExpoPushToken(req.expoPushToken)) {
        invalidTokens.add(req.expoPushToken);
        continue;
      }
      validMessages.push({
        to: req.expoPushToken,
        sound: 'default',
        title: req.title,
        body: req.body,
        data: { ...req.dataPayload },
        ...(req.channelId ? { channelId: req.channelId } : {}),
      });
      tokenOrder.push(req.expoPushToken);
    }

    if (validMessages.length === 0) {
      return { invalidTokens: Array.from(invalidTokens) };
    }

    const chunks = this.expo.chunkPushNotifications(validMessages);
    let tokenCursor = 0;
    let retryableError: string | undefined;

    for (const chunk of chunks) {
      try {
        const tickets = await this.expo.sendPushNotificationsAsync(chunk);
        tickets.forEach((ticket, idx) => {
          const token = tokenOrder[tokenCursor + idx];
          if (
            token &&
            ticket.status === 'error' &&
            ticket.details?.error === 'DeviceNotRegistered'
          ) {
            invalidTokens.add(token);
          }
        });
      } catch (error) {
        retryableError = error instanceof Error ? error.message : 'Expo push delivery failed';
      }
      tokenCursor += chunk.length;
    }

    return {
      invalidTokens: Array.from(invalidTokens),
      ...(retryableError ? { retryableError } : {}),
    };
  }
}
