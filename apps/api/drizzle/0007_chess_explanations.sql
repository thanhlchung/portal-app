CREATE TABLE "chess_explanation" (
	"key" text PRIMARY KEY NOT NULL,
	"puzzleId" text NOT NULL,
	"kind" text NOT NULL,
	"wrongMove" text,
	"promptVersion" text NOT NULL,
	"explanation" text NOT NULL,
	"source" text NOT NULL,
	"model" text,
	"inputTokens" integer DEFAULT 0 NOT NULL,
	"outputTokens" integer DEFAULT 0 NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "chess_explanation_vote" (
	"key" text NOT NULL,
	"userId" text NOT NULL,
	"vote" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chess_explanation_vote_key_userId_pk" PRIMARY KEY("key","userId")
);
--> statement-breakpoint
CREATE TABLE "chess_llm_usage" (
	"month" text PRIMARY KEY NOT NULL,
	"spendMicros" integer DEFAULT 0 NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	"inputTokens" integer DEFAULT 0 NOT NULL,
	"outputTokens" integer DEFAULT 0 NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "chess_explanation_vote" ADD CONSTRAINT "chess_explanation_vote_key_chess_explanation_key_fk" FOREIGN KEY ("key") REFERENCES "public"."chess_explanation"("key") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chess_explanation_vote" ADD CONSTRAINT "chess_explanation_vote_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chess_explanation_vote_key_idx" ON "chess_explanation_vote" USING btree ("key");