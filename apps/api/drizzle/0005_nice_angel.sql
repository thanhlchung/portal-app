CREATE TABLE "user_usage" (
	"userId" text PRIMARY KEY NOT NULL,
	"useCount" integer DEFAULT 0 NOT NULL,
	"firstUsedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"lastUsedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user_usage" ADD CONSTRAINT "user_usage_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "user_usage_lastUsedAt_idx" ON "user_usage" USING btree ("lastUsedAt");