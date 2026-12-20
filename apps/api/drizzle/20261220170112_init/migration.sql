CREATE TYPE "task_status" AS ENUM('ready', 'in_flight', 'succeeded', 'dlq');--> statement-breakpoint
CREATE TABLE "dedupe_keys" (
	"queue" text,
	"key" text,
	"task_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "dedupe_keys_pkey" PRIMARY KEY("queue","key")
);
--> statement-breakpoint
CREATE TABLE "queues" (
	"name" text PRIMARY KEY,
	"max_attempts" integer DEFAULT 10 NOT NULL,
	"backoff_base_ms" integer DEFAULT 1000 NOT NULL,
	"backoff_max_ms" integer DEFAULT 300000 NOT NULL,
	"lease_ms" integer DEFAULT 30000 NOT NULL,
	"dedupe_window_ms" integer DEFAULT 3600000 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "queues_max_attempts_positive" CHECK ("max_attempts" >= 1),
	CONSTRAINT "queues_backoff_base_non_negative" CHECK ("backoff_base_ms" >= 0),
	CONSTRAINT "queues_backoff_max_at_least_base" CHECK ("backoff_max_ms" >= "backoff_base_ms"),
	CONSTRAINT "queues_lease_positive" CHECK ("lease_ms" > 0)
);
--> statement-breakpoint
CREATE TABLE "tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"queue" text NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"status" "task_status" DEFAULT 'ready'::"task_status" NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer NOT NULL,
	"run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_owner" text,
	"lease_until" timestamp with time zone,
	"result" jsonb,
	"last_error" text,
	"dedupe_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"dlq_at" timestamp with time zone,
	CONSTRAINT "tasks_lease_consistent" CHECK (("status" = 'in_flight') = ("lease_until" IS NOT NULL) AND ("status" <> 'in_flight' OR "lease_owner" IS NOT NULL)),
	CONSTRAINT "tasks_attempts_non_negative" CHECK ("attempts" >= 0)
);
--> statement-breakpoint
CREATE INDEX "tasks_claim_idx" ON "tasks" ("queue","run_at","id") WHERE "status" = 'ready';--> statement-breakpoint
CREATE INDEX "tasks_lease_expiry_idx" ON "tasks" ("lease_until") WHERE "status" = 'in_flight';--> statement-breakpoint
CREATE INDEX "tasks_dlq_idx" ON "tasks" ("queue","dlq_at" DESC NULLS LAST,"id" DESC NULLS LAST) WHERE "status" = 'dlq';--> statement-breakpoint
CREATE INDEX "tasks_queue_status_idx" ON "tasks" ("queue","status");--> statement-breakpoint
CREATE INDEX "tasks_recent_idx" ON "tasks" ("queue","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
ALTER TABLE "dedupe_keys" ADD CONSTRAINT "dedupe_keys_queue_queues_name_fkey" FOREIGN KEY ("queue") REFERENCES "queues"("name");--> statement-breakpoint
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_queue_queues_name_fkey" FOREIGN KEY ("queue") REFERENCES "queues"("name");