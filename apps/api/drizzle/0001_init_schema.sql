CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "push_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"expo_push_token" text NOT NULL,
	"platform" text NOT NULL,
	"daily_reminder_enabled" boolean DEFAULT false NOT NULL,
	"daily_reminder_hour_utc" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "push_tokens_expo_push_token_unique" UNIQUE("expo_push_token"),
	CONSTRAINT "push_tokens_platform_chk" CHECK ("push_tokens"."platform" IN ('android', 'ios')),
	CONSTRAINT "push_tokens_reminder_hour_chk" CHECK ("push_tokens"."daily_reminder_hour_utc" IS NULL OR ("push_tokens"."daily_reminder_hour_utc" BETWEEN 0 AND 23)),
	CONSTRAINT "push_tokens_reminder_enabled_requires_hour_chk" CHECK ("push_tokens"."daily_reminder_enabled" = false OR "push_tokens"."daily_reminder_hour_utc" IS NOT NULL)
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "user_api_keys" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"provider" text NOT NULL,
	"last4" text NOT NULL,
	"health_status" text DEFAULT 'active' NOT NULL,
	"personal_daily_token_cap" bigint,
	"personal_monthly_token_cap" bigint,
	"master_key_version" text NOT NULL,
	"wrapped_dek_base64" text NOT NULL,
	"dek_wrap_iv_base64" text NOT NULL,
	"dek_wrap_auth_tag_base64" text NOT NULL,
	"ciphertext_base64" text NOT NULL,
	"payload_iv_base64" text NOT NULL,
	"payload_auth_tag_base64" text NOT NULL,
	"last_validated_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_api_keys_provider_chk" CHECK ("user_api_keys"."provider" IN ('openai', 'google-gemini')),
	CONSTRAINT "user_api_keys_health_status_chk" CHECK ("user_api_keys"."health_status" IN ('active', 'invalid', 'revoked')),
	CONSTRAINT "user_api_keys_daily_cap_chk" CHECK ("user_api_keys"."personal_daily_token_cap" IS NULL OR "user_api_keys"."personal_daily_token_cap" >= 0),
	CONSTRAINT "user_api_keys_monthly_cap_chk" CHECK ("user_api_keys"."personal_monthly_token_cap" IS NULL OR "user_api_keys"."personal_monthly_token_cap" >= 0)
);
--> statement-breakpoint
CREATE TABLE "user_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"preferred_language" text DEFAULT 'en' NOT NULL,
	"active_quota_mode" text DEFAULT 'byok' NOT NULL,
	"byok_consent_accepted_at" timestamp with time zone,
	"deleting_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_profiles_preferred_language_chk" CHECK ("user_profiles"."preferred_language" IN ('en', 'ar')),
	CONSTRAINT "user_profiles_active_quota_mode_chk" CHECK ("user_profiles"."active_quota_mode" IN ('managed', 'byok'))
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "knowledge_spaces" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"embedding_provider" text NOT NULL,
	"embedding_model" text NOT NULL,
	"target_embedding_provider" text,
	"target_embedding_model" text,
	"reindex_status" text DEFAULT 'idle' NOT NULL,
	"archived_at" timestamp with time zone,
	"deleting_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_spaces_id_owner_uq" UNIQUE("id","owner_user_id"),
	CONSTRAINT "knowledge_spaces_embedding_pair_chk" CHECK (("knowledge_spaces"."embedding_provider" = 'openai' AND "knowledge_spaces"."embedding_model" = 'text-embedding-3-small') OR ("knowledge_spaces"."embedding_provider" = 'google-gemini' AND "knowledge_spaces"."embedding_model" = 'gemini-embedding-001')),
	CONSTRAINT "knowledge_spaces_target_embedding_pair_chk" CHECK (("knowledge_spaces"."target_embedding_provider" IS NULL AND "knowledge_spaces"."target_embedding_model" IS NULL) OR ("knowledge_spaces"."target_embedding_provider" = 'openai' AND "knowledge_spaces"."target_embedding_model" = 'text-embedding-3-small') OR ("knowledge_spaces"."target_embedding_provider" = 'google-gemini' AND "knowledge_spaces"."target_embedding_model" = 'gemini-embedding-001')),
	CONSTRAINT "knowledge_spaces_reindex_status_chk" CHECK ("knowledge_spaces"."reindex_status" IN ('idle', 'reindexing', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "document_chunk_embeddings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"chunk_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"knowledge_space_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"embedding_provider" text NOT NULL,
	"embedding_model" text NOT NULL,
	"embedding" vector(1536) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_chunk_embeddings_chunk_model_uq" UNIQUE("chunk_id","embedding_model"),
	CONSTRAINT "document_chunk_embeddings_model_pair_chk" CHECK (("document_chunk_embeddings"."embedding_provider" = 'openai' AND "document_chunk_embeddings"."embedding_model" = 'text-embedding-3-small') OR ("document_chunk_embeddings"."embedding_provider" = 'google-gemini' AND "document_chunk_embeddings"."embedding_model" = 'gemini-embedding-001'))
);
--> statement-breakpoint
CREATE TABLE "document_chunks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"knowledge_space_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"ordinal" integer NOT NULL,
	"content" text NOT NULL,
	"normalized_content" text NOT NULL,
	"search_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('arabic', normalized_content), 'A') || setweight(to_tsvector('english', content), 'B')) STORED,
	"token_count" integer NOT NULL,
	"page_number" integer,
	"section_path" text,
	"char_start" integer,
	"char_end" integer,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_chunks_doc_ordinal_uq" UNIQUE("document_id","ordinal"),
	CONSTRAINT "document_chunks_id_owner_uq" UNIQUE("id","owner_user_id"),
	CONSTRAINT "document_chunks_ordinal_chk" CHECK ("document_chunks"."ordinal" >= 0),
	CONSTRAINT "document_chunks_token_count_chk" CHECK ("document_chunks"."token_count" >= 0),
	CONSTRAINT "document_chunks_page_number_chk" CHECK ("document_chunks"."page_number" IS NULL OR "document_chunks"."page_number" >= 1),
	CONSTRAINT "document_chunks_char_start_chk" CHECK ("document_chunks"."char_start" IS NULL OR "document_chunks"."char_start" >= 0),
	CONSTRAINT "document_chunks_char_end_chk" CHECK ("document_chunks"."char_end" IS NULL OR ("document_chunks"."char_start" IS NOT NULL AND "document_chunks"."char_end" >= "document_chunks"."char_start"))
);
--> statement-breakpoint
CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"knowledge_space_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"original_filename" text NOT NULL,
	"normalized_filename" text NOT NULL,
	"format" text NOT NULL,
	"mime_type" text NOT NULL,
	"byte_size" bigint NOT NULL,
	"object_storage_key" text NOT NULL,
	"content_hash" text NOT NULL,
	"status" text DEFAULT 'uploaded' NOT NULL,
	"page_count" integer,
	"language" text,
	"failure_code" text,
	"indexed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_object_storage_key_unique" UNIQUE("object_storage_key"),
	CONSTRAINT "documents_id_space_owner_uq" UNIQUE("id","knowledge_space_id","owner_user_id"),
	CONSTRAINT "documents_format_chk" CHECK ("documents"."format" IN ('txt', 'md', 'pdf', 'epub')),
	CONSTRAINT "documents_byte_size_chk" CHECK ("documents"."byte_size" > 0 AND "documents"."byte_size" <= 52428800),
	CONSTRAINT "documents_status_chk" CHECK ("documents"."status" IN ('uploaded', 'queued', 'extracting', 'chunking', 'embedding', 'indexed', 'failed', 'deleting', 'deleted')),
	CONSTRAINT "documents_page_count_chk" CHECK ("documents"."page_count" IS NULL OR ("documents"."page_count" BETWEEN 1 AND 800)),
	CONSTRAINT "documents_language_chk" CHECK ("documents"."language" IS NULL OR "documents"."language" IN ('en', 'ar', 'mixed'))
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"knowledge_space_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"title" text NOT NULL,
	"archived_at" timestamp with time zone,
	"deleting_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_id_owner_uq" UNIQUE("id","owner_user_id")
);
--> statement-breakpoint
CREATE TABLE "message_citations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"assistant_message_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"chunk_id" uuid NOT NULL,
	"rank" smallint NOT NULL,
	"quote_start" integer,
	"quote_end" integer,
	"relevance_score" real,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_citations_message_rank_uq" UNIQUE("assistant_message_id","rank"),
	CONSTRAINT "message_citations_rank_chk" CHECK ("message_citations"."rank" >= 1),
	CONSTRAINT "message_citations_quote_start_chk" CHECK ("message_citations"."quote_start" IS NULL OR "message_citations"."quote_start" >= 0),
	CONSTRAINT "message_citations_quote_end_chk" CHECK ("message_citations"."quote_end" IS NULL OR ("message_citations"."quote_start" IS NOT NULL AND "message_citations"."quote_end" >= "message_citations"."quote_start"))
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"conversation_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"role" text NOT NULL,
	"content" text NOT NULL,
	"status" text DEFAULT 'completed' NOT NULL,
	"generation_id" uuid,
	"model_provider" text,
	"model_name" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"latency_ms" integer,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "messages_generation_id_unique" UNIQUE("generation_id"),
	CONSTRAINT "messages_id_owner_uq" UNIQUE("id","owner_user_id"),
	CONSTRAINT "messages_role_chk" CHECK ("messages"."role" IN ('user', 'assistant')),
	CONSTRAINT "messages_status_chk" CHECK ("messages"."status" IN ('pending', 'streaming', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "messages_input_tokens_chk" CHECK ("messages"."input_tokens" IS NULL OR "messages"."input_tokens" >= 0),
	CONSTRAINT "messages_output_tokens_chk" CHECK ("messages"."output_tokens" IS NULL OR "messages"."output_tokens" >= 0),
	CONSTRAINT "messages_latency_ms_chk" CHECK ("messages"."latency_ms" IS NULL OR "messages"."latency_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "flashcard_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"flashcard_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"rating" smallint NOT NULL,
	"reviewed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"elapsed_days" real NOT NULL,
	"scheduled_days" real NOT NULL,
	"previous_state" text NOT NULL,
	"next_state" text NOT NULL,
	"duration_ms" integer,
	CONSTRAINT "flashcard_reviews_rating_chk" CHECK ("flashcard_reviews"."rating" BETWEEN 1 AND 4),
	CONSTRAINT "flashcard_reviews_elapsed_days_chk" CHECK ("flashcard_reviews"."elapsed_days" >= 0),
	CONSTRAINT "flashcard_reviews_scheduled_days_chk" CHECK ("flashcard_reviews"."scheduled_days" >= 0),
	CONSTRAINT "flashcard_reviews_previous_state_chk" CHECK ("flashcard_reviews"."previous_state" IN ('new', 'learning', 'review', 'relearning')),
	CONSTRAINT "flashcard_reviews_next_state_chk" CHECK ("flashcard_reviews"."next_state" IN ('new', 'learning', 'review', 'relearning')),
	CONSTRAINT "flashcard_reviews_duration_ms_chk" CHECK ("flashcard_reviews"."duration_ms" IS NULL OR "flashcard_reviews"."duration_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "flashcards" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"knowledge_space_id" uuid NOT NULL,
	"source_document_id" uuid,
	"source_chunk_id" uuid,
	"source_takeaway_id" uuid,
	"source_saved_item_id" uuid,
	"front_prompt" text NOT NULL,
	"back_answer" text NOT NULL,
	"fsrs_state" text DEFAULT 'new' NOT NULL,
	"stability" real DEFAULT 0 NOT NULL,
	"difficulty" real DEFAULT 0 NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_reviewed_at" timestamp with time zone,
	"reps" integer DEFAULT 0 NOT NULL,
	"lapses" integer DEFAULT 0 NOT NULL,
	"suspended_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "flashcards_id_owner_uq" UNIQUE("id","owner_user_id"),
	CONSTRAINT "flashcards_fsrs_state_chk" CHECK ("flashcards"."fsrs_state" IN ('new', 'learning', 'review', 'relearning')),
	CONSTRAINT "flashcards_stability_chk" CHECK ("flashcards"."stability" >= 0),
	CONSTRAINT "flashcards_difficulty_chk" CHECK ("flashcards"."difficulty" >= 0),
	CONSTRAINT "flashcards_reps_chk" CHECK ("flashcards"."reps" >= 0),
	CONSTRAINT "flashcards_lapses_chk" CHECK ("flashcards"."lapses" >= 0)
);
--> statement-breakpoint
CREATE TABLE "saved_items" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"knowledge_space_id" uuid,
	"source_message_id" uuid,
	"source_takeaway_id" uuid,
	"source_document_id" uuid,
	"source_chunk_id" uuid,
	"title" text NOT NULL,
	"excerpt_markdown" text NOT NULL,
	"user_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "takeaway_citations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"takeaway_id" uuid NOT NULL,
	"document_id" uuid NOT NULL,
	"chunk_id" uuid NOT NULL,
	"rank" smallint NOT NULL,
	"quote_start" integer,
	"quote_end" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "takeaway_citations_takeaway_rank_uq" UNIQUE("takeaway_id","rank"),
	CONSTRAINT "takeaway_citations_rank_chk" CHECK ("takeaway_citations"."rank" >= 1),
	CONSTRAINT "takeaway_citations_quote_start_chk" CHECK ("takeaway_citations"."quote_start" IS NULL OR "takeaway_citations"."quote_start" >= 0),
	CONSTRAINT "takeaway_citations_quote_end_chk" CHECK ("takeaway_citations"."quote_end" IS NULL OR ("takeaway_citations"."quote_start" IS NOT NULL AND "takeaway_citations"."quote_end" >= "takeaway_citations"."quote_start"))
);
--> statement-breakpoint
CREATE TABLE "takeaways" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"knowledge_space_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"title" text NOT NULL,
	"chapter_or_topic" text,
	"summary_markdown" text NOT NULL,
	"language" text NOT NULL,
	"model_provider" text NOT NULL,
	"model_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "takeaways_id_owner_uq" UNIQUE("id","owner_user_id"),
	CONSTRAINT "takeaways_language_chk" CHECK ("takeaways"."language" IN ('en', 'ar'))
);
--> statement-breakpoint
CREATE TABLE "quota_balances" (
	"owner_user_id" text PRIMARY KEY NOT NULL,
	"managed_micro_usd_remaining" bigint DEFAULT 0 NOT NULL,
	"managed_micro_usd_reserved" bigint DEFAULT 0 NOT NULL,
	"managed_micro_usd_spent" bigint DEFAULT 0 NOT NULL,
	"storage_bytes_used" bigint DEFAULT 0 NOT NULL,
	"storage_bytes_limit" bigint DEFAULT 52428800 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quota_balances_remaining_non_neg_chk" CHECK ("quota_balances"."managed_micro_usd_remaining" >= 0),
	CONSTRAINT "quota_balances_reserved_non_neg_chk" CHECK ("quota_balances"."managed_micro_usd_reserved" >= 0),
	CONSTRAINT "quota_balances_spent_non_neg_chk" CHECK ("quota_balances"."managed_micro_usd_spent" >= 0),
	CONSTRAINT "quota_balances_storage_used_non_neg_chk" CHECK ("quota_balances"."storage_bytes_used" >= 0),
	CONSTRAINT "quota_balances_storage_limit_pos_chk" CHECK ("quota_balances"."storage_bytes_limit" > 0),
	CONSTRAINT "quota_balances_reservation_headroom_chk" CHECK ("quota_balances"."managed_micro_usd_remaining" >= "quota_balances"."managed_micro_usd_reserved")
);
--> statement-breakpoint
CREATE TABLE "quota_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"entry_type" text DEFAULT 'grant' NOT NULL,
	"source" text NOT NULL,
	"product_id" text NOT NULL,
	"purchase_token_hash" text,
	"order_id" text,
	"micro_usd_delta" bigint NOT NULL,
	"storage_bytes_delta" bigint DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "quota_grants_entry_type_chk" CHECK ("quota_grants"."entry_type" IN ('grant', 'revoke')),
	CONSTRAINT "quota_grants_source_chk" CHECK ("quota_grants"."source" IN ('paid_starter', 'google_play_bundle'))
);
--> statement-breakpoint
CREATE TABLE "usage_ledger" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"operation" text NOT NULL,
	"quota_mode" text NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"reference_id" uuid,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"estimated_micro_usd" bigint DEFAULT 0 NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "usage_ledger_idempotency_key_unique" UNIQUE("idempotency_key"),
	CONSTRAINT "usage_ledger_operation_chk" CHECK ("usage_ledger"."operation" IN ('embedding', 'chat', 'takeaway', 'flashcard_generation')),
	CONSTRAINT "usage_ledger_quota_mode_chk" CHECK ("usage_ledger"."quota_mode" IN ('managed', 'byok')),
	CONSTRAINT "usage_ledger_input_tokens_chk" CHECK ("usage_ledger"."input_tokens" >= 0),
	CONSTRAINT "usage_ledger_output_tokens_chk" CHECK ("usage_ledger"."output_tokens" >= 0),
	CONSTRAINT "usage_ledger_estimated_micro_usd_chk" CHECK ("usage_ledger"."estimated_micro_usd" >= 0)
);
--> statement-breakpoint
CREATE TABLE "deletion_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"r2_purged_at" timestamp with time zone,
	"vectors_purged_at" timestamp with time zone,
	"cache_purged_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"deadline_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "deletion_jobs_target_uq" UNIQUE("target_type","target_id"),
	CONSTRAINT "deletion_jobs_target_type_chk" CHECK ("deletion_jobs"."target_type" IN ('document', 'space', 'account')),
	CONSTRAINT "deletion_jobs_status_chk" CHECK ("deletion_jobs"."status" IN ('queued', 'running', 'completed', 'failed')),
	CONSTRAINT "deletion_jobs_attempts_chk" CHECK ("deletion_jobs"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ingestion_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"knowledge_space_id" uuid NOT NULL,
	"owner_user_id" text NOT NULL,
	"job_type" text DEFAULT 'ingest' NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error_code" text,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ingestion_jobs_job_type_chk" CHECK ("ingestion_jobs"."job_type" IN ('ingest', 'reindex')),
	CONSTRAINT "ingestion_jobs_status_chk" CHECK ("ingestion_jobs"."status" IN ('queued', 'running', 'completed', 'failed', 'cancelled')),
	CONSTRAINT "ingestion_jobs_attempts_chk" CHECK ("ingestion_jobs"."attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "outbox_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" text NOT NULL,
	"topic" text NOT NULL,
	"deduplication_job_id" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"last_error_code" text,
	"available_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_by" text,
	"locked_until" timestamp with time zone,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_jobs_deduplication_job_id_unique" UNIQUE("deduplication_job_id"),
	CONSTRAINT "outbox_jobs_topic_chk" CHECK ("outbox_jobs"."topic" IN ('document.ingest', 'space.reindex', 'resource.hard-purge', 'notification.push')),
	CONSTRAINT "outbox_jobs_dedup_no_colon_chk" CHECK (position(':' in "outbox_jobs"."deduplication_job_id") = 0),
	CONSTRAINT "outbox_jobs_status_chk" CHECK ("outbox_jobs"."status" IN ('pending', 'leased', 'published', 'failed')),
	CONSTRAINT "outbox_jobs_attempts_chk" CHECK ("outbox_jobs"."attempts" >= 0),
	CONSTRAINT "outbox_jobs_max_attempts_chk" CHECK ("outbox_jobs"."max_attempts" >= 1)
);
--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "push_tokens" ADD CONSTRAINT "push_tokens_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_api_keys" ADD CONSTRAINT "user_api_keys_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_profiles" ADD CONSTRAINT "user_profiles_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_spaces" ADD CONSTRAINT "knowledge_spaces_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunk_embeddings" ADD CONSTRAINT "document_chunk_embeddings_chunk_owner_fk" FOREIGN KEY ("chunk_id","owner_user_id") REFERENCES "public"."document_chunks"("id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunk_embeddings" ADD CONSTRAINT "document_chunk_embeddings_doc_space_owner_fk" FOREIGN KEY ("document_id","knowledge_space_id","owner_user_id") REFERENCES "public"."documents"("id","knowledge_space_id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_chunks" ADD CONSTRAINT "document_chunks_doc_space_owner_fk" FOREIGN KEY ("document_id","knowledge_space_id","owner_user_id") REFERENCES "public"."documents"("id","knowledge_space_id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_space_owner_fk" FOREIGN KEY ("knowledge_space_id","owner_user_id") REFERENCES "public"."knowledge_spaces"("id","owner_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_space_owner_fk" FOREIGN KEY ("knowledge_space_id","owner_user_id") REFERENCES "public"."knowledge_spaces"("id","owner_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "message_citations_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "message_citations_message_owner_fk" FOREIGN KEY ("assistant_message_id","owner_user_id") REFERENCES "public"."messages"("id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_citations" ADD CONSTRAINT "message_citations_chunk_owner_fk" FOREIGN KEY ("chunk_id","owner_user_id") REFERENCES "public"."document_chunks"("id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_owner_fk" FOREIGN KEY ("conversation_id","owner_user_id") REFERENCES "public"."conversations"("id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcard_reviews" ADD CONSTRAINT "flashcard_reviews_flashcard_owner_fk" FOREIGN KEY ("flashcard_id","owner_user_id") REFERENCES "public"."flashcards"("id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcards" ADD CONSTRAINT "flashcards_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcards" ADD CONSTRAINT "flashcards_source_chunk_id_document_chunks_id_fk" FOREIGN KEY ("source_chunk_id") REFERENCES "public"."document_chunks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcards" ADD CONSTRAINT "flashcards_source_takeaway_id_takeaways_id_fk" FOREIGN KEY ("source_takeaway_id") REFERENCES "public"."takeaways"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcards" ADD CONSTRAINT "flashcards_source_saved_item_id_saved_items_id_fk" FOREIGN KEY ("source_saved_item_id") REFERENCES "public"."saved_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "flashcards" ADD CONSTRAINT "flashcards_space_owner_fk" FOREIGN KEY ("knowledge_space_id","owner_user_id") REFERENCES "public"."knowledge_spaces"("id","owner_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_items" ADD CONSTRAINT "saved_items_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_items" ADD CONSTRAINT "saved_items_source_message_id_messages_id_fk" FOREIGN KEY ("source_message_id") REFERENCES "public"."messages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_items" ADD CONSTRAINT "saved_items_source_takeaway_id_takeaways_id_fk" FOREIGN KEY ("source_takeaway_id") REFERENCES "public"."takeaways"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_items" ADD CONSTRAINT "saved_items_source_document_id_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_items" ADD CONSTRAINT "saved_items_source_chunk_id_document_chunks_id_fk" FOREIGN KEY ("source_chunk_id") REFERENCES "public"."document_chunks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "saved_items" ADD CONSTRAINT "saved_items_space_owner_fk" FOREIGN KEY ("knowledge_space_id","owner_user_id") REFERENCES "public"."knowledge_spaces"("id","owner_user_id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "takeaway_citations" ADD CONSTRAINT "takeaway_citations_document_id_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."documents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "takeaway_citations" ADD CONSTRAINT "takeaway_citations_takeaway_owner_fk" FOREIGN KEY ("takeaway_id","owner_user_id") REFERENCES "public"."takeaways"("id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "takeaway_citations" ADD CONSTRAINT "takeaway_citations_chunk_owner_fk" FOREIGN KEY ("chunk_id","owner_user_id") REFERENCES "public"."document_chunks"("id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "takeaways" ADD CONSTRAINT "takeaways_doc_space_owner_fk" FOREIGN KEY ("document_id","knowledge_space_id","owner_user_id") REFERENCES "public"."documents"("id","knowledge_space_id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quota_balances" ADD CONSTRAINT "quota_balances_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quota_grants" ADD CONSTRAINT "quota_grants_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_ledger" ADD CONSTRAINT "usage_ledger_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ingestion_jobs" ADD CONSTRAINT "ingestion_jobs_doc_space_owner_fk" FOREIGN KEY ("document_id","knowledge_space_id","owner_user_id") REFERENCES "public"."documents"("id","knowledge_space_id","owner_user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_jobs" ADD CONSTRAINT "outbox_jobs_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "account" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "account_provider_account_uidx" ON "account" USING btree ("provider_id","account_id");--> statement-breakpoint
CREATE INDEX "push_tokens_owner_user_id_idx" ON "push_tokens" USING btree ("owner_user_id");--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "session" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "user_api_keys_active_owner_provider_uidx" ON "user_api_keys" USING btree ("owner_user_id","provider") WHERE "user_api_keys"."health_status" = 'active';--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
CREATE INDEX "knowledge_spaces_owner_archived_created_idx" ON "knowledge_spaces" USING btree ("owner_user_id","archived_at","created_at" desc);--> statement-breakpoint
CREATE INDEX "document_chunk_embeddings_owner_space_model_idx" ON "document_chunk_embeddings" USING btree ("owner_user_id","knowledge_space_id","embedding_model");--> statement-breakpoint
CREATE INDEX "document_chunk_embeddings_openai_hnsw_idx" ON "document_chunk_embeddings" USING hnsw ("embedding" vector_cosine_ops) WITH (m=16,ef_construction=64) WHERE "document_chunk_embeddings"."embedding_model" = 'text-embedding-3-small';--> statement-breakpoint
CREATE INDEX "document_chunk_embeddings_gemini_hnsw_idx" ON "document_chunk_embeddings" USING hnsw ("embedding" vector_cosine_ops) WITH (m=16,ef_construction=64) WHERE "document_chunk_embeddings"."embedding_model" = 'gemini-embedding-001';--> statement-breakpoint
CREATE INDEX "document_chunks_search_vector_gin_idx" ON "document_chunks" USING gin ("search_vector");--> statement-breakpoint
CREATE INDEX "document_chunks_owner_space_doc_idx" ON "document_chunks" USING btree ("owner_user_id","knowledge_space_id","document_id");--> statement-breakpoint
CREATE INDEX "documents_owner_space_status_created_idx" ON "documents" USING btree ("owner_user_id","knowledge_space_id","status","created_at" desc);--> statement-breakpoint
CREATE INDEX "documents_space_content_hash_idx" ON "documents" USING btree ("knowledge_space_id","content_hash");--> statement-breakpoint
CREATE INDEX "conversations_owner_space_updated_idx" ON "conversations" USING btree ("owner_user_id","knowledge_space_id","updated_at" desc);--> statement-breakpoint
CREATE INDEX "message_citations_owner_message_idx" ON "message_citations" USING btree ("owner_user_id","assistant_message_id");--> statement-breakpoint
CREATE INDEX "messages_conversation_created_id_idx" ON "messages" USING btree ("conversation_id","created_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX "messages_owner_created_idx" ON "messages" USING btree ("owner_user_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "flashcard_reviews_owner_card_reviewed_idx" ON "flashcard_reviews" USING btree ("owner_user_id","flashcard_id","reviewed_at" desc);--> statement-breakpoint
CREATE INDEX "flashcards_owner_suspended_due_idx" ON "flashcards" USING btree ("owner_user_id","suspended_at","due_at");--> statement-breakpoint
CREATE INDEX "saved_items_owner_created_id_idx" ON "saved_items" USING btree ("owner_user_id","created_at" desc,"id" desc);--> statement-breakpoint
CREATE INDEX "takeaway_citations_owner_takeaway_idx" ON "takeaway_citations" USING btree ("owner_user_id","takeaway_id");--> statement-breakpoint
CREATE INDEX "takeaways_owner_space_doc_idx" ON "takeaways" USING btree ("owner_user_id","knowledge_space_id","document_id");--> statement-breakpoint
CREATE UNIQUE INDEX "quota_grants_token_entry_type_uidx" ON "quota_grants" USING btree ("purchase_token_hash","entry_type") WHERE "quota_grants"."purchase_token_hash" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "quota_grants_owner_granted_idx" ON "quota_grants" USING btree ("owner_user_id","granted_at" desc);--> statement-breakpoint
CREATE INDEX "usage_ledger_owner_created_idx" ON "usage_ledger" USING btree ("owner_user_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "deletion_jobs_owner_created_idx" ON "deletion_jobs" USING btree ("owner_user_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "deletion_jobs_status_deadline_idx" ON "deletion_jobs" USING btree ("status","deadline_at");--> statement-breakpoint
CREATE INDEX "ingestion_jobs_owner_created_idx" ON "ingestion_jobs" USING btree ("owner_user_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "ingestion_jobs_doc_created_idx" ON "ingestion_jobs" USING btree ("document_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "outbox_jobs_owner_created_idx" ON "outbox_jobs" USING btree ("owner_user_id","created_at" desc);--> statement-breakpoint
CREATE INDEX "outbox_jobs_pending_available_idx" ON "outbox_jobs" USING btree ("available_at") WHERE "outbox_jobs"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "outbox_jobs_leased_locked_until_idx" ON "outbox_jobs" USING btree ("locked_until") WHERE "outbox_jobs"."status" = 'leased';