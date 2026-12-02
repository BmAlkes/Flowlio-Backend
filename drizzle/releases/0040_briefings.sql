CREATE TABLE "briefing_forms" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"title" text NOT NULL,
	"slug" text NOT NULL,
	"intro" text DEFAULT '' NOT NULL,
	"steps" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"destination" text DEFAULT 'lead' NOT NULL,
	"notify_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "briefing_forms_destination_check" CHECK ("briefing_forms"."destination" in ('lead','project')),
	CONSTRAINT "briefing_forms_status_check" CHECK ("briefing_forms"."status" in ('draft','published'))
);
--> statement-breakpoint
CREATE TABLE "briefing_responses" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"form_id" text NOT NULL,
	"contact_name" text NOT NULL,
	"contact_email" text NOT NULL,
	"contact_phone" text,
	"answers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"files" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"lead_id" text,
	"project_id" text,
	"status" text DEFAULT 'new' NOT NULL,
	"consent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "briefing_responses_status_check" CHECK ("briefing_responses"."status" in ('new','lead','project','archived'))
);
--> statement-breakpoint
ALTER TABLE "briefing_forms" ADD CONSTRAINT "briefing_forms_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefing_forms" ADD CONSTRAINT "briefing_forms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefing_responses" ADD CONSTRAINT "briefing_responses_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefing_responses" ADD CONSTRAINT "briefing_responses_form_id_briefing_forms_id_fk" FOREIGN KEY ("form_id") REFERENCES "public"."briefing_forms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefing_responses" ADD CONSTRAINT "briefing_responses_lead_id_clients_id_fk" FOREIGN KEY ("lead_id") REFERENCES "public"."clients"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "briefing_responses" ADD CONSTRAINT "briefing_responses_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "briefing_forms_slug_idx" ON "briefing_forms" USING btree ("organization_id","slug");--> statement-breakpoint
CREATE INDEX "briefing_responses_form_idx" ON "briefing_responses" USING btree ("form_id","created_at");--> statement-breakpoint
CREATE INDEX "briefing_responses_org_idx" ON "briefing_responses" USING btree ("organization_id");