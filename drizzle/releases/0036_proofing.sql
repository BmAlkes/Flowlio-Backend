CREATE TABLE "proof_comments" (
	"id" text PRIMARY KEY NOT NULL,
	"review_id" text NOT NULL,
	"version_id" text NOT NULL,
	"parent_id" text,
	"number" integer,
	"x" numeric(7, 6),
	"y" numeric(7, 6),
	"page" integer DEFAULT 1 NOT NULL,
	"body" text NOT NULL,
	"author_id" text,
	"author_kind" text NOT NULL,
	"visibility" text DEFAULT 'client' NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"resolved_by" text,
	"resolved_at" timestamp with time zone,
	"task_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proof_comments_author_kind_check" CHECK ("proof_comments"."author_kind" in ('member','client')),
	CONSTRAINT "proof_comments_visibility_check" CHECK ("proof_comments"."visibility" in ('internal','client')),
	CONSTRAINT "proof_comments_status_check" CHECK ("proof_comments"."status" in ('open','resolved')),
	CONSTRAINT "proof_comments_pin_check" CHECK (("proof_comments"."parent_id" is null) = ("proof_comments"."x" is not null and "proof_comments"."y" is not null and "proof_comments"."number" is not null))
);
--> statement-breakpoint
CREATE TABLE "proof_reviews" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"project_id" text NOT NULL,
	"task_id" text,
	"title" text NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" text,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proof_reviews_status_check" CHECK ("proof_reviews"."status" in ('draft','sent','approved','changes'))
);
--> statement-breakpoint
CREATE TABLE "proof_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"review_id" text NOT NULL,
	"number" integer NOT NULL,
	"file_url" text NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"page_count" integer DEFAULT 1 NOT NULL,
	"uploaded_by" text,
	"decision" text,
	"decided_by" text,
	"decided_at" timestamp with time zone,
	"decision_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "proof_versions_decision_check" CHECK ("proof_versions"."decision" is null or "proof_versions"."decision" in ('approved','changes'))
);
--> statement-breakpoint
ALTER TABLE "proof_comments" ADD CONSTRAINT "proof_comments_review_id_proof_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."proof_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_comments" ADD CONSTRAINT "proof_comments_version_id_proof_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."proof_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_comments" ADD CONSTRAINT "proof_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_comments" ADD CONSTRAINT "proof_comments_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_comments" ADD CONSTRAINT "proof_comments_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_reviews" ADD CONSTRAINT "proof_reviews_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_reviews" ADD CONSTRAINT "proof_reviews_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_reviews" ADD CONSTRAINT "proof_reviews_task_id_tasks_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."tasks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_reviews" ADD CONSTRAINT "proof_reviews_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_versions" ADD CONSTRAINT "proof_versions_review_id_proof_reviews_id_fk" FOREIGN KEY ("review_id") REFERENCES "public"."proof_reviews"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_versions" ADD CONSTRAINT "proof_versions_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "proof_versions" ADD CONSTRAINT "proof_versions_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "proof_comments_review_idx" ON "proof_comments" USING btree ("review_id","created_at");--> statement-breakpoint
CREATE INDEX "proof_comments_parent_idx" ON "proof_comments" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "proof_reviews_org_idx" ON "proof_reviews" USING btree ("organization_id","updated_at");--> statement-breakpoint
CREATE INDEX "proof_reviews_project_idx" ON "proof_reviews" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "proof_reviews_task_idx" ON "proof_reviews" USING btree ("task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "proof_versions_number_idx" ON "proof_versions" USING btree ("review_id","number");--> statement-breakpoint
ALTER TABLE "proof_comments" ADD CONSTRAINT "proof_comments_parent_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."proof_comments"("id") ON DELETE cascade ON UPDATE no action;
