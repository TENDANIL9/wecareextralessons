CREATE TABLE "attendance" (
	"learner_id" integer,
	"subject" text,
	"date" date,
	"present" boolean NOT NULL,
	CONSTRAINT "attendance_pkey" PRIMARY KEY("learner_id","subject","date")
);
--> statement-breakpoint
CREATE TABLE "group_links" (
	"key" text PRIMARY KEY,
	"url" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "learners" (
	"id" serial PRIMARY KEY,
	"name" text NOT NULL,
	"grade" integer NOT NULL,
	"subjects" text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notices" (
	"id" serial PRIMARY KEY,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "posters" (
	"id" serial PRIMARY KEY,
	"alt" text NOT NULL,
	"file_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "resources" (
	"id" serial PRIMARY KEY,
	"title" text NOT NULL,
	"subject" text NOT NULL,
	"grade" integer NOT NULL,
	"url" text,
	"file_key" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "slots" (
	"grade" integer,
	"subject" text,
	"day" integer,
	"time" text NOT NULL,
	CONSTRAINT "slots_pkey" PRIMARY KEY("grade","subject","day")
);
--> statement-breakpoint
CREATE TABLE "staff" (
	"email" text PRIMARY KEY,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_learner_id_learners_id_fkey" FOREIGN KEY ("learner_id") REFERENCES "learners"("id") ON DELETE CASCADE;