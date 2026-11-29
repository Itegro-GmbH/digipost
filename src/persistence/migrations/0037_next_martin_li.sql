ALTER TABLE "workspaces" ADD COLUMN "company_managing_directors" text;--> statement-breakpoint
ALTER TABLE "invoice_settings" ADD COLUMN "template" text DEFAULT 'classic' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_settings" ADD COLUMN "accent_color" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "template_id" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "template_version" integer;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "template_accent_color" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "template_seller" jsonb;--> statement-breakpoint
ALTER TABLE "invoice_settings" ADD CONSTRAINT "invoice_settings_template_check" CHECK ("invoice_settings"."template" in ('classic', 'hell'));--> statement-breakpoint
ALTER TABLE "invoice_settings" ADD CONSTRAINT "invoice_settings_accent_color_check" CHECK ("invoice_settings"."accent_color" is null or "invoice_settings"."accent_color" ~ '^#[0-9a-f]{6}$');--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_template_id_check" CHECK ("invoices"."template_id" is null or "invoices"."template_id" in ('classic', 'hell'));--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_template_check" CHECK ((("invoices"."template_id" is null or "invoices"."template_id" = 'classic') and "invoices"."template_version" is null and "invoices"."template_accent_color" is null and "invoices"."template_seller" is null) or ("invoices"."template_id" = 'hell' and "invoices"."template_version" is not null and "invoices"."template_version" >= 1 and "invoices"."template_accent_color" is not null and "invoices"."template_accent_color" ~ '^#[0-9a-f]{6}$' and "invoices"."template_seller" is not null));