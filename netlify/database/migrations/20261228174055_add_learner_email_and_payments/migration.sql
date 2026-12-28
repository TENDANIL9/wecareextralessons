CREATE TABLE "payments" (
	"learner_id" integer,
	"month" integer,
	"file_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payments_pkey" PRIMARY KEY("learner_id","month")
);
--> statement-breakpoint
ALTER TABLE "learners" ADD COLUMN "email" text;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_learner_id_learners_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "learners"("id") ON DELETE CASCADE;