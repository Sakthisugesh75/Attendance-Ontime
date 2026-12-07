-- Office networks seen on GPS-checked punches (suggested to HR), and the ones HR chose to ignore.
ALTER TABLE `Branch` ADD COLUMN `ignoredIps` VARCHAR(1000) NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE `OfficeNetworkSighting` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `branchId` INTEGER NOT NULL,
    `network` VARCHAR(64) NOT NULL,
    `employeeId` INTEGER NOT NULL,
    `day` DATE NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `OfficeNetworkSighting_day_idx`(`day`),
    UNIQUE INDEX `OfficeNetworkSighting_branchId_network_employeeId_day_key`(`branchId`, `network`, `employeeId`, `day`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `OfficeNetworkSighting` ADD CONSTRAINT `OfficeNetworkSighting_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
