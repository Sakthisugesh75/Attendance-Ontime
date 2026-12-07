-- Office network: the public internet addresses of a branch office. A request from one counts as being at that office.
ALTER TABLE `Branch` ADD COLUMN `officeIps` VARCHAR(500) NOT NULL DEFAULT '';
