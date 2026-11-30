CREATE TABLE `menu` (
	`id` text PRIMARY KEY NOT NULL,
	`venue` text NOT NULL,
	`name` text NOT NULL,
	`category` text NOT NULL,
	`details` text DEFAULT '' NOT NULL,
	`price` integer NOT NULL,
	FOREIGN KEY (`venue`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `menu_venue` ON `menu` (`venue`);--> statement-breakpoint
CREATE TABLE `reservations` (
	`id` text PRIMARY KEY NOT NULL,
	`venue` text NOT NULL,
	`table_id` text NOT NULL,
	`date` text NOT NULL,
	`start` integer NOT NULL,
	`end` integer NOT NULL,
	`party` integer NOT NULL,
	`name` text NOT NULL,
	`contact` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'confirmed' NOT NULL,
	`channel` text DEFAULT 'website' NOT NULL,
	FOREIGN KEY (`venue`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`table_id`) REFERENCES `venue_tables`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `booking_table_date` ON `reservations` (`venue`,`date`,`table_id`);--> statement-breakpoint
CREATE TABLE `venue_tables` (
	`id` text PRIMARY KEY NOT NULL,
	`venue` text NOT NULL,
	`name` text NOT NULL,
	`area` text DEFAULT 'Dining room' NOT NULL,
	`seats` integer NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	FOREIGN KEY (`venue`) REFERENCES `venues`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tables_venue` ON `venue_tables` (`venue`);--> statement-breakpoint
CREATE TABLE `venues` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`source` text DEFAULT '' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`address` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`photo` text DEFAULT '' NOT NULL,
	`currency` text DEFAULT 'TND' NOT NULL,
	`timezone` text DEFAULT 'Africa/Tunis' NOT NULL,
	`theme` text DEFAULT 'olive' NOT NULL,
	`days` text DEFAULT '1,2,3,4,5,6' NOT NULL,
	`open` integer DEFAULT 720 NOT NULL,
	`close` integer DEFAULT 1320 NOT NULL,
	`duration` integer DEFAULT 90 NOT NULL,
	`booking` integer DEFAULT 1 NOT NULL,
	`published` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `venue_slug` ON `venues` (`slug`);--> statement-breakpoint
CREATE INDEX `venue_owner` ON `venues` (`owner`);