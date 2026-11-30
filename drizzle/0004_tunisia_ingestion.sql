CREATE TABLE `import_job_items` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`input_url` text NOT NULL,
	`canonical_url` text DEFAULT '' NOT NULL,
	`platform` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`venue_id` text,
	`dedupe_key` text,
	`governorate` text DEFAULT '' NOT NULL,
	`menu_item_count` integer DEFAULT 0 NOT NULL,
	`result_json` text,
	`diagnostics_json` text DEFAULT '[]' NOT NULL,
	`error` text DEFAULT '' NOT NULL,
	`duration_ms` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `import_jobs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`venue_id`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `import_job_items_job_status` ON `import_job_items` (`job_id`,`status`);--> statement-breakpoint
CREATE INDEX `import_job_items_venue` ON `import_job_items` (`venue_id`);--> statement-breakpoint
CREATE INDEX `import_job_items_dedupe` ON `import_job_items` (`dedupe_key`);--> statement-breakpoint
CREATE TABLE `import_jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`source_type` text DEFAULT 'manual' NOT NULL,
	`governorate` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`processed` integer DEFAULT 0 NOT NULL,
	`succeeded` integer DEFAULT 0 NOT NULL,
	`failed` integer DEFAULT 0 NOT NULL,
	`skipped_duplicates` integer DEFAULT 0 NOT NULL,
	`merged_count` integer DEFAULT 0 NOT NULL,
	`with_menu_count` integer DEFAULT 0 NOT NULL,
	`config_json` text DEFAULT '{}' NOT NULL,
	`summary_json` text DEFAULT '{}' NOT NULL,
	`error` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`completed_at` integer
);
--> statement-breakpoint
CREATE INDEX `import_jobs_status_created` ON `import_jobs` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `import_jobs_owner_created` ON `import_jobs` (`owner`,`created_at`);--> statement-breakpoint
ALTER TABLE `menu` ADD `variants_json` text;--> statement-breakpoint
ALTER TABLE `menu` ADD `confidence` real;--> statement-breakpoint
ALTER TABLE `menu` ADD `sort_order` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `venues` ADD `latitude` real;--> statement-breakpoint
ALTER TABLE `venues` ADD `longitude` real;--> statement-breakpoint
ALTER TABLE `venues` ADD `governorate` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `city` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `place_id` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `maps_cid` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `maps_ftid` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `website_url` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `instagram_url` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `tiktok_url` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `facebook_url` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `rating` real;--> statement-breakpoint
ALTER TABLE `venues` ADD `review_count` integer;--> statement-breakpoint
ALTER TABLE `venues` ADD `hours_json` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `language` text DEFAULT 'fr' NOT NULL;--> statement-breakpoint
ALTER TABLE `venues` ADD `dedupe_key` text;--> statement-breakpoint
ALTER TABLE `venues` ADD `source_metadata_json` text;--> statement-breakpoint
CREATE INDEX `venue_governorate` ON `venues` (`governorate`);--> statement-breakpoint
CREATE INDEX `venue_place_id` ON `venues` (`place_id`);--> statement-breakpoint
CREATE INDEX `venue_dedupe_key` ON `venues` (`dedupe_key`);