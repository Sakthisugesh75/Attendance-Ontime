-- Two-step approvals: the team lead's approval is kept while the request waits for an admin.
ALTER TABLE `AttendanceRequest` ADD COLUMN `firstApproverId` INTEGER NULL,
    ADD COLUMN `firstApprovedAt` DATETIME(3) NULL,
    ADD COLUMN `firstComment` VARCHAR(500) NULL;

ALTER TABLE `AttendanceRequest` ADD CONSTRAINT `AttendanceRequest_firstApproverId_fkey` FOREIGN KEY (`firstApproverId`) REFERENCES `User`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
