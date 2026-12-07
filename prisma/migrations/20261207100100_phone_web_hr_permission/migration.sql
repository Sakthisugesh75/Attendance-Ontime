-- "Phone app rules" (mobile.manage): the built-in HR role may choose which roles must use the app on a phone.
UPDATE `AccessRole` SET `permissions` = JSON_ARRAY_APPEND(`permissions`, '$', 'mobile.manage') WHERE `systemKey` = 'HR' AND NOT JSON_CONTAINS(`permissions`, '"mobile.manage"');
