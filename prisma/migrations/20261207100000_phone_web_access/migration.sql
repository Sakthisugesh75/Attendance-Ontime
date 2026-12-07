-- Phone browser access: a switch on roles. Off = on an Android phone, use the app (no website sign-in).
ALTER TABLE `AccessRole` ADD COLUMN `phoneWeb` BOOLEAN NOT NULL DEFAULT true;
