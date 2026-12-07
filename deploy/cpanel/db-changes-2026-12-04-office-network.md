# Database changes · 04 Dec 2026 · Office Wi-Fi

This change lets a branch list its office network's public internet addresses (Settings →
Branches → Office Wi-Fi). Anyone whose request comes from one of them counts as at that office:
they can punch without GPS, and office-only roles get their full access. This is how desktops and
laptops on the office Wi-Fi work. Phones off the Wi-Fi keep using their location.

It also keeps the list current: when phones punch inside an office by GPS from a network that isn't
listed (because the internet provider changed the office's address), admins get a bell notification
and Settings → Branches offers it with **Add** and **Ignore**. Nothing is added without an admin.

It adds two empty columns and one new table. Nothing changes until someone fills in a branch's addresses.

| Table | New column / table | What it holds |
|---|---|---|
| `Branch` | `officeIps` | The office network's public addresses, one per line (empty for every existing branch) |
| `Branch` | `ignoredIps` | Suggested networks an admin chose to ignore |
| `OfficeNetworkSighting` | new table | Which network GPS-checked punches came from, per branch, person and day (cleared after 7 days by the nightly close-day job) |

Run it **after** the 03 Dec office-only change (`db-changes-2026-12-03-office-only.md`).

**Take a backup first**, from Settings → Backup → Download or from phpMyAdmin → Export.

## Run in phpMyAdmin

1. Open cPanel → **phpMyAdmin** and select the attendance database.
2. Open the **SQL** tab, paste the whole block below and click **Go**.

Keep the capital letters exactly as written. Linux hosting treats table names as case-sensitive.

```sql
-- Office network: the public internet addresses of a branch office. A request from one counts as being at that office.
ALTER TABLE `Branch` ADD COLUMN `officeIps` VARCHAR(500) NOT NULL DEFAULT '';

-- Office networks seen on GPS-checked punches (suggested to HR), and the ones HR chose to ignore.
ALTER TABLE `Branch` ADD COLUMN `ignoredIps` VARCHAR(1000) NOT NULL DEFAULT '';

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

ALTER TABLE `OfficeNetworkSighting` ADD CONSTRAINT `OfficeNetworkSighting_branchId_fkey` FOREIGN KEY (`branchId`) REFERENCES `Branch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Record both changes, so the app's migration history matches.
INSERT INTO `_prisma_migrations`
  (`id`, `checksum`, `finished_at`, `migration_name`, `logs`, `rolled_back_at`, `started_at`, `applied_steps_count`)
VALUES
  (UUID(), '44024f0d642cd837946cdee3fb3a5a377cd2ea1e2106c7a59d53a3d91a672f60', NOW(3),
   '20261204100000_branch_office_network', NULL, NULL, NOW(3), 1),
  (UUID(), '2b38a081ead752367452798a42ac16f68eef6eaa0e1ac20c7b52661aba870ea5', NOW(3),
   '20261204110000_office_network_sightings', NULL, NULL, NOW(3), 1);
```

Upload the new code and run this at the same time: the new code reads this column when anyone
punches, so punching shows an error until both are in place.

If you deploy with `npx prisma migrate deploy` on the server, skip this file. That command runs
`prisma/migrations/20261204100000_branch_office_network/` and `20261204110000_office_network_sightings/` by itself.

## After deploying

1. Connect a computer to the **office Wi-Fi**, open Settings → Branches and edit the branch.
2. Under **Office Wi-Fi** it shows *Your network right now*. Click **Add this network**, then **Save branch**.
   On IPv6 (an address with colons) it adds the office's `…::/64` network, which covers every computer there.
3. Check that it's the office's own: on mobile data, the same page must show a *different* network.
4. If the office also uses IPv4, it may be shared with other customers of your provider (CGNAT). Prefer the
   IPv6 network, and add the IPv4 address only if your provider confirms it's a static IP for you alone.

Most broadband plans change the address now and then. When that happens, desktops can't punch until
the new one is added; the first GPS-checked phone punches that morning bring it up as a suggestion.

The address comes from `X-Forwarded-For`, so `TRUSTED_PROXY_HOPS` in `.env` must be right (1 on
cPanel). If the address shown is your server's own or `127.0.0.1`, that setting is wrong.
