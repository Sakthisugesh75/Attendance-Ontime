-- Phone browser rule per department and per person (empty = follow the department, then the role).
ALTER TABLE `Department` ADD COLUMN `phoneWeb` BOOLEAN NULL;
ALTER TABLE `Employee` ADD COLUMN `phoneWeb` BOOLEAN NULL;
