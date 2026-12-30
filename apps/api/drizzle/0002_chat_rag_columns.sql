ALTER TABLE "conversations" ADD COLUMN "title_is_auto" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "failure_code" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "prompt_version" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "grounding_status" text;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "client_request_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "reply_to_message_id" uuid;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_reply_to_owner_fk" FOREIGN KEY ("reply_to_message_id","owner_user_id") REFERENCES "public"."messages"("id","owner_user_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "messages_owner_client_request_uidx" ON "messages" USING btree ("owner_user_id","client_request_id") WHERE "messages"."client_request_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "messages_reply_to_uidx" ON "messages" USING btree ("reply_to_message_id") WHERE "messages"."reply_to_message_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_failure_code_chk" CHECK ("messages"."failure_code" IS NULL OR "messages"."failure_code" IN ('PROVIDER_UNAVAILABLE', 'GENERATION_TIMEOUT', 'RATE_LIMITED', 'INTERNAL_ERROR', 'BYOK_KEY_REQUIRED', 'INVALID_API_KEY', 'CONTENT_FILTERED', 'EMBEDDING_MODEL_MISMATCH', 'QUOTA_EXHAUSTED'));--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_grounding_status_chk" CHECK ("messages"."grounding_status" IS NULL OR "messages"."grounding_status" IN ('grounded', 'insufficient_evidence'));