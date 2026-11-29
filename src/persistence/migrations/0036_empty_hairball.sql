CREATE TABLE "contact_customer_number_sequences" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"last_value" integer NOT NULL,
	CONSTRAINT "contact_customer_number_sequences_last_value_check" CHECK ("contact_customer_number_sequences"."last_value" >= 1)
);
--> statement-breakpoint
CREATE TABLE "invoice_settings" (
	"workspace_id" uuid PRIMARY KEY NOT NULL,
	"logo_storage_key" text,
	"logo_sha256" text,
	"logo_mime" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_settings_logo_check" CHECK (("invoice_settings"."logo_storage_key" is null and "invoice_settings"."logo_sha256" is null and "invoice_settings"."logo_mime" is null) or ("invoice_settings"."logo_storage_key" is not null and "invoice_settings"."logo_sha256" is not null and "invoice_settings"."logo_mime" in ('image/png', 'image/jpeg')))
);
--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "own_customer_number" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "buyer_customer_number" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "logo_storage_key" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "logo_sha256" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "logo_mime" text;--> statement-breakpoint
ALTER TABLE "contact_customer_number_sequences" ADD CONSTRAINT "contact_customer_number_sequences_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_settings" ADD CONSTRAINT "invoice_settings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "contacts_workspace_own_customer_number_key" ON "contacts" USING btree ("workspace_id","own_customer_number") WHERE "contacts"."own_customer_number" is not null;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_logo_check" CHECK (("invoices"."logo_storage_key" is null and "invoices"."logo_sha256" is null and "invoices"."logo_mime" is null) or ("invoices"."logo_storage_key" is not null and "invoices"."logo_sha256" is not null and "invoices"."logo_mime" in ('image/png', 'image/jpeg')));