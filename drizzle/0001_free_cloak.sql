CREATE TABLE `service_requests` (
	`id` text PRIMARY KEY NOT NULL,
	`venue` text NOT NULL,
	`reservation` text NOT NULL,
	`kind` text NOT NULL,
	`created_at` integer NOT NULL,
	`handled_at` integer,
	FOREIGN KEY (`venue`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`reservation`) REFERENCES `reservations`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `service_venue` ON `service_requests` (`venue`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `service_pending_kind` ON `service_requests` (`reservation`,`kind`) WHERE "service_requests"."handled_at" IS NULL;--> statement-breakpoint
CREATE TABLE `waitlist_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`venue` text NOT NULL,
	`date` text NOT NULL,
	`name` text NOT NULL,
	`phone` text NOT NULL,
	`party` integer NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`venue`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `waitlist_venue_date` ON `waitlist_entries` (`venue`,`date`,`created_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `waitlist_active_phone` ON `waitlist_entries` (`venue`,`date`,`phone`) WHERE "waitlist_entries"."status" IN ('waiting','contacted');--> statement-breakpoint
ALTER TABLE `menu` ADD `available` integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE `menu` ADD `tags` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `venues` ADD `design` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `venues` ADD `qr_service` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `venues` ADD `waitlist` integer DEFAULT 0 NOT NULL;