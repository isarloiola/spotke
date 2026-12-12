CREATE TYPE "public"."audio_job_status" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."audio_job_type" AS ENUM('stem_and_align', 'vertical_video');--> statement-breakpoint
CREATE TYPE "public"."engagement_platform" AS ENUM('instagram', 'spotify', 'tiktok');--> statement-breakpoint
CREATE TYPE "public"."fingerprint_provider" AS ENUM('acrcloud', 'audd');--> statement-breakpoint
CREATE TYPE "public"."ledger_entry_type" AS ENUM('royalty_credit', 'adjustment', 'payout_debit');--> statement-breakpoint
CREATE TYPE "public"."payout_status" AS ENUM('requested', 'processing', 'paid', 'failed');--> statement-breakpoint
CREATE TYPE "public"."queue_item_status" AS ENUM('pending_approval', 'queued', 'playing', 'completed', 'skipped', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."royalty_cycle_status" AS ENUM('open', 'calculating', 'closed');--> statement-breakpoint
CREATE TYPE "public"."subscription_status" AS ENUM('trial', 'active', 'past_due', 'canceled');--> statement-breakpoint
CREATE TYPE "public"."track_status" AS ENUM('draft', 'processing', 'blocked_copyright', 'ready_for_review', 'published', 'archived');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('composer', 'bar_owner', 'admin');--> statement-breakpoint
CREATE TABLE "audio_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_id" uuid NOT NULL,
	"job_type" "audio_job_type" NOT NULL,
	"status" "audio_job_status" DEFAULT 'queued' NOT NULL,
	"fingerprint_provider" "fingerprint_provider",
	"fingerprint_match" jsonb,
	"error_message" text,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bar_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bar_id" uuid NOT NULL,
	"pairing_code" text,
	"device_token_hash" text NOT NULL,
	"name" text NOT NULL,
	"app_version" text,
	"last_heartbeat_at" timestamp with time zone,
	"cached_tracks_count" integer DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bar_promotions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bar_id" uuid NOT NULL,
	"title" text NOT NULL,
	"image_key" text NOT NULL,
	"display_seconds" integer DEFAULT 10 NOT NULL,
	"schedule_rule" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bar_promotions_display_seconds_check" CHECK ("bar_promotions"."display_seconds" > 0)
);
--> statement-breakpoint
CREATE TABLE "bars" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"city" text,
	"state" text,
	"subscription_status" "subscription_status" DEFAULT 'trial' NOT NULL,
	"asaas_customer_id" text,
	"asaas_subscription_id" text,
	"moderation_mode" boolean DEFAULT false NOT NULL,
	"max_active_requests_per_guest" integer DEFAULT 2 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bars_max_requests_check" CHECK ("bars"."max_active_requests_per_guest" >= 1)
);
--> statement-breakpoint
CREATE TABLE "composer_engagement_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bar_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"target_platform" "engagement_platform" NOT NULL,
	"guest_session_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ledger_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"entry_type" "ledger_entry_type" NOT NULL,
	"amount_cents" bigint NOT NULL,
	"royalty_bar_pool_id" uuid,
	"payout_request_id" uuid,
	"available_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ledger_entries_nonzero_amount_check" CHECK ("ledger_entries"."amount_cents" <> 0)
);
--> statement-breakpoint
CREATE TABLE "payout_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"profile_id" uuid NOT NULL,
	"amount_cents" bigint NOT NULL,
	"status" "payout_status" DEFAULT 'requested' NOT NULL,
	"asaas_transfer_id" text,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"paid_at" timestamp with time zone,
	CONSTRAINT "payout_requests_amount_positive_check" CHECK ("payout_requests"."amount_cents" > 0)
);
--> statement-breakpoint
CREATE TABLE "play_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"client_event_id" uuid NOT NULL,
	"bar_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"queue_item_id" uuid,
	"started_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone NOT NULL,
	"played_ms" integer NOT NULL,
	"is_valid_for_royalty" boolean DEFAULT false NOT NULL,
	"invalidation_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "play_events_played_ms_check" CHECK ("play_events"."played_ms" >= 0)
);
--> statement-breakpoint
CREATE TABLE "profiles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"role" "user_role" DEFAULT 'composer' NOT NULL,
	"display_name" text NOT NULL,
	"artist_slug" text,
	"document_hash" text,
	"pix_key_encrypted" text,
	"social_links" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"is_founding_composer" boolean DEFAULT false NOT NULL,
	"ecad_affiliated" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "queue_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bar_id" uuid NOT NULL,
	"track_id" uuid NOT NULL,
	"guest_session_id" text NOT NULL,
	"singer_name" text NOT NULL,
	"table_label" text,
	"pitch_semitones" integer DEFAULT 0 NOT NULL,
	"status" "queue_item_status" DEFAULT 'queued' NOT NULL,
	"position" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "queue_items_pitch_check" CHECK ("queue_items"."pitch_semitones" >= -4 AND "queue_items"."pitch_semitones" <= 4)
);
--> statement-breakpoint
CREATE TABLE "royalty_bar_pools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"cycle_id" uuid NOT NULL,
	"bar_id" uuid NOT NULL,
	"net_revenue_cents" bigint NOT NULL,
	"pool_rate_bps" integer NOT NULL,
	"pool_total_cents" bigint NOT NULL,
	"valid_plays_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "royalty_bar_pools_nonnegative_check" CHECK ("royalty_bar_pools"."net_revenue_cents" >= 0 AND "royalty_bar_pools"."pool_total_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "royalty_cycles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"competence_month" text NOT NULL,
	"status" "royalty_cycle_status" DEFAULT 'open' NOT NULL,
	"default_pool_rate_bps" integer DEFAULT 3500 NOT NULL,
	"closed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "royalty_cycles_pool_rate_check" CHECK ("royalty_cycles"."default_pool_rate_bps" >= 3000 AND "royalty_cycles"."default_pool_rate_bps" <= 4000)
);
--> statement-breakpoint
CREATE TABLE "track_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_id" uuid NOT NULL,
	"signer_profile_id" uuid NOT NULL,
	"contract_version" text NOT NULL,
	"contract_sha256" text NOT NULL,
	"ecad_association_declared" boolean NOT NULL,
	"one_stop_confirmed" boolean NOT NULL,
	"signed_ip" text NOT NULL,
	"signed_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "track_splits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"track_id" uuid NOT NULL,
	"recipient_profile_id" uuid,
	"invited_email" text,
	"share_bps" integer NOT NULL,
	"accepted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "track_splits_share_bps_check" CHECK ("track_splits"."share_bps" > 0 AND "track_splits"."share_bps" <= 10000)
);
--> statement-breakpoint
CREATE TABLE "tracks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"title" text NOT NULL,
	"artist_display" text NOT NULL,
	"genre" text NOT NULL,
	"is_original" boolean DEFAULT true NOT NULL,
	"duration_ms" integer,
	"lufs_integrated" real,
	"true_peak_dbtp" real,
	"status" "track_status" DEFAULT 'draft' NOT NULL,
	"raw_audio_key" text,
	"instrumental_key" text,
	"vocals_key" text,
	"lyrics_key" text,
	"vertical_video_key" text,
	"catalog_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audio_jobs" ADD CONSTRAINT "audio_jobs_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_devices" ADD CONSTRAINT "bar_devices_bar_id_bars_id_fk" FOREIGN KEY ("bar_id") REFERENCES "public"."bars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bar_promotions" ADD CONSTRAINT "bar_promotions_bar_id_bars_id_fk" FOREIGN KEY ("bar_id") REFERENCES "public"."bars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bars" ADD CONSTRAINT "bars_owner_id_profiles_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "composer_engagement_events" ADD CONSTRAINT "composer_engagement_events_bar_id_bars_id_fk" FOREIGN KEY ("bar_id") REFERENCES "public"."bars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "composer_engagement_events" ADD CONSTRAINT "composer_engagement_events_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_royalty_bar_pool_id_royalty_bar_pools_id_fk" FOREIGN KEY ("royalty_bar_pool_id") REFERENCES "public"."royalty_bar_pools"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_payout_request_id_payout_requests_id_fk" FOREIGN KEY ("payout_request_id") REFERENCES "public"."payout_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_requests" ADD CONSTRAINT "payout_requests_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_events" ADD CONSTRAINT "play_events_bar_id_bars_id_fk" FOREIGN KEY ("bar_id") REFERENCES "public"."bars"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_events" ADD CONSTRAINT "play_events_device_id_bar_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."bar_devices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_events" ADD CONSTRAINT "play_events_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "play_events" ADD CONSTRAINT "play_events_queue_item_id_queue_items_id_fk" FOREIGN KEY ("queue_item_id") REFERENCES "public"."queue_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_items" ADD CONSTRAINT "queue_items_bar_id_bars_id_fk" FOREIGN KEY ("bar_id") REFERENCES "public"."bars"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "queue_items" ADD CONSTRAINT "queue_items_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "royalty_bar_pools" ADD CONSTRAINT "royalty_bar_pools_cycle_id_royalty_cycles_id_fk" FOREIGN KEY ("cycle_id") REFERENCES "public"."royalty_cycles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "royalty_bar_pools" ADD CONSTRAINT "royalty_bar_pools_bar_id_bars_id_fk" FOREIGN KEY ("bar_id") REFERENCES "public"."bars"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_contracts" ADD CONSTRAINT "track_contracts_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_contracts" ADD CONSTRAINT "track_contracts_signer_profile_id_profiles_id_fk" FOREIGN KEY ("signer_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_splits" ADD CONSTRAINT "track_splits_track_id_tracks_id_fk" FOREIGN KEY ("track_id") REFERENCES "public"."tracks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "track_splits" ADD CONSTRAINT "track_splits_recipient_profile_id_profiles_id_fk" FOREIGN KEY ("recipient_profile_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracks" ADD CONSTRAINT "tracks_owner_id_profiles_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."profiles"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audio_jobs_track_created_idx" ON "audio_jobs" USING btree ("track_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "bar_devices_token_hash_uq" ON "bar_devices" USING btree ("device_token_hash");--> statement-breakpoint
CREATE INDEX "bar_devices_bar_id_idx" ON "bar_devices" USING btree ("bar_id");--> statement-breakpoint
CREATE INDEX "bar_devices_pairing_code_idx" ON "bar_devices" USING btree ("pairing_code");--> statement-breakpoint
CREATE INDEX "bar_promotions_bar_active_idx" ON "bar_promotions" USING btree ("bar_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "bars_slug_uq" ON "bars" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "bars_owner_id_idx" ON "bars" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "composer_engagement_track_created_idx" ON "composer_engagement_events" USING btree ("track_id","created_at");--> statement-breakpoint
CREATE INDEX "ledger_entries_profile_available_idx" ON "ledger_entries" USING btree ("profile_id","available_at");--> statement-breakpoint
CREATE INDEX "payout_requests_profile_status_idx" ON "payout_requests" USING btree ("profile_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "play_events_client_event_started_uq" ON "play_events" USING btree ("client_event_id","started_at");--> statement-breakpoint
CREATE INDEX "play_events_bar_track_started_idx" ON "play_events" USING btree ("bar_id","track_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_artist_slug_uq" ON "profiles" USING btree ("artist_slug");--> statement-breakpoint
CREATE INDEX "queue_items_bar_status_pos_idx" ON "queue_items" USING btree ("bar_id","status","position");--> statement-breakpoint
CREATE UNIQUE INDEX "royalty_bar_pools_cycle_bar_uq" ON "royalty_bar_pools" USING btree ("cycle_id","bar_id");--> statement-breakpoint
CREATE UNIQUE INDEX "royalty_cycles_competence_month_uq" ON "royalty_cycles" USING btree ("competence_month");--> statement-breakpoint
CREATE INDEX "track_contracts_track_id_idx" ON "track_contracts" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "track_splits_track_id_idx" ON "track_splits" USING btree ("track_id");--> statement-breakpoint
CREATE INDEX "track_splits_recipient_idx" ON "track_splits" USING btree ("recipient_profile_id");--> statement-breakpoint
CREATE INDEX "tracks_owner_id_idx" ON "tracks" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "tracks_status_catalog_idx" ON "tracks" USING btree ("status","catalog_version");