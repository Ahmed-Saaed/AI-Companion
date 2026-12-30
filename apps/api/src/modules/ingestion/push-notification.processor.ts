/**
 * WHY PUSH NOTIFICATIONS RUN IN A SEPARATE QUEUE WITH FRESH DB RE-CHECKS:
 * Book indexing completes before this processor runs. Re-checking documents.status and
 * user_profiles.deleting_at prevents sending alerts for books deleted right after indexing,
 * lock-screen copy never quotes private book passages (only the title truncated to 60 chars),
 * and any push failure never rolls back or marks an indexed book as failed.
 */
import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SYSTEM_LIMITS, trimToCodePoints } from '@ai-companion/shared';
import { and, eq, inArray, isNull, notInArray } from 'drizzle-orm';
import type { ApiEnv } from '../../config/env.schema.js';
import { DatabaseService } from '../../infrastructure/database/database.service.js';
import { documents, pushTokens, userProfiles } from '../../infrastructure/database/schema/index.js';
import {
  NOTIFICATION_PORT,
  type NotificationPort,
  type PushNotificationMessage,
} from '../../infrastructure/ports/index.js';

export interface BookNotificationJobPayload {
  readonly documentId: string;
  readonly spaceId: string;
  readonly ownerUserId: string;
  readonly outcome: 'indexed' | 'failed';
  readonly failureCode: string | null;
}

const ANDROID_BOOK_CHANNEL_ID = 'book-ingestion';

function buildLocalizedBookCopy(
  language: 'en' | 'ar',
  outcome: 'indexed' | 'failed',
  rawTitle: string,
): { readonly title: string; readonly body: string } {
  const safeTitle = trimToCodePoints(rawTitle, SYSTEM_LIMITS.pushTitleMaxChars) || 'Book';
  if (language === 'ar') {
    if (outcome === 'indexed') {
      return {
        title: 'أصبح كتابك جاهزاً',
        body: `تمت فهرسة "${safeTitle}" ويمكنك الآن طرح الأسئلة عليه.`,
      };
    }
    return {
      title: 'تعذّر معالجة الكتاب',
      body: `لم تكتمل معالجة "${safeTitle}". افتح الكتاب لمعرفة التفاصيل.`,
    };
  }

  if (outcome === 'indexed') {
    return {
      title: 'Your book is ready',
      body: `"${safeTitle}" finished indexing and is ready for questions.`,
    };
  }
  return {
    title: 'Book processing failed',
    body: `"${safeTitle}" could not be processed. Tap to view details.`,
  };
}

@Injectable()
export class PushNotificationProcessor {
  private readonly logger = new Logger(PushNotificationProcessor.name);

  constructor(
    private readonly databaseService: DatabaseService,
    private readonly config: ConfigService<ApiEnv, true>,
    @Inject(NOTIFICATION_PORT) private readonly notificationPort: NotificationPort,
  ) {}

  async process(payload: BookNotificationJobPayload): Promise<void> {
    const db = this.databaseService.getDb();

    const [docRow] = await db
      .select({
        id: documents.id,
        title: documents.title,
        originalFilename: documents.originalFilename,
        preferredLanguage: userProfiles.preferredLanguage,
      })
      .from(documents)
      .innerJoin(userProfiles, eq(userProfiles.userId, documents.ownerUserId))
      .where(
        and(
          eq(documents.id, payload.documentId),
          eq(documents.ownerUserId, payload.ownerUserId),
          eq(documents.knowledgeSpaceId, payload.spaceId),
          notInArray(documents.status, ['deleting', 'deleted']),
          isNull(userProfiles.deletingAt),
        ),
      )
      .limit(1);

    if (!docRow) {
      this.logger.log({
        msg: 'skipping book push notification for deleted document or deleting account',
        documentId: payload.documentId,
      });
      return;
    }

    const tokenRows = await db
      .select({ expoPushToken: pushTokens.expoPushToken })
      .from(pushTokens)
      .where(
        and(
          eq(pushTokens.ownerUserId, payload.ownerUserId),
          eq(pushTokens.bookNotificationsEnabled, true),
        ),
      );

    if (tokenRows.length === 0) {
      return;
    }

    const language: 'en' | 'ar' = docRow.preferredLanguage === 'ar' ? 'ar' : 'en';
    const copy = buildLocalizedBookCopy(
      language,
      payload.outcome,
      docRow.title ?? docRow.originalFilename,
    );
    const scheme = this.config.get('MOBILE_DEEP_LINK_SCHEME', { infer: true });
    const deepLinkUrl = `${scheme}://spaces/${payload.spaceId}/documents/${payload.documentId}`;

    const messages: PushNotificationMessage[] = tokenRows.map((row) => ({
      expoPushToken: row.expoPushToken,
      title: copy.title,
      body: copy.body,
      channelId: ANDROID_BOOK_CHANNEL_ID,
      dataPayload: {
        spaceId: payload.spaceId,
        documentId: payload.documentId,
        url: deepLinkUrl,
      },
    }));

    const result = await this.notificationPort.sendPushNotifications(messages);

    if (result.invalidTokens.length > 0) {
      await db
        .delete(pushTokens)
        .where(inArray(pushTokens.expoPushToken, [...result.invalidTokens]));
      this.logger.log({
        msg: 'pruned invalid expo push tokens',
        count: result.invalidTokens.length,
      });
    }

    if (result.retryableError) {
      throw new Error(result.retryableError);
    }
  }
}
