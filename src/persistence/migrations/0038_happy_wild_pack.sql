ALTER TABLE "documents" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "note_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "note_updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_note_updated_by_user_id_user_id_fk" FOREIGN KEY ("note_updated_by_user_id") REFERENCES "auth"."user"("id") ON DELETE set null ON UPDATE no action;