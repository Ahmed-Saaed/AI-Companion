ALTER TABLE "push_tokens" ADD COLUMN "book_notifications_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "author" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "chapter_count" integer;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "storage_accounted" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD COLUMN "progress_percent" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_chapter_count_chk" CHECK ("documents"."chapter_count" IS NULL OR "documents"."chapter_count" >= 1);--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_progress_percent_chk" CHECK ("ingestion_jobs"."progress_percent" BETWEEN 0 AND 100);--> statement-breakpoint
UPDATE "documents" SET "storage_accounted" = true WHERE "status" <> 'deleted' AND EXISTS (SELECT 1 FROM "ingestion_jobs" WHERE "ingestion_jobs"."document_id" = "documents"."id");
