-- Sandwich rule per leave type (off by default), and a copy on each request so a later change never rewrites past leave.
ALTER TABLE `LeaveType` ADD COLUMN `sandwichWeeklyOffs` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `sandwichHolidays` BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE `AttendanceRequest` ADD COLUMN `sandwichWeeklyOffs` BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN `sandwichHolidays` BOOLEAN NOT NULL DEFAULT false;
