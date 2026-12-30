# Automated Database Backups & Restore Test

Safora uses a weekly encrypted GitHub Actions backup workflow ([db-backup.yml](../../.github/workflows/db-backup.yml)) designed for **Neon PostgreSQL 18 Free Tier** (minimal CU-hr usage — ~5 seconds per week).

## One-Time Setup (GitHub Secrets)
1. Open your GitHub repository → **Settings → Secrets and variables → Actions → New repository secret**.
2. Add two secrets:
   - **`DATABASE_URL_DIRECT`** — Your Neon **direct** (non-pooler) connection string (same one used for migrations; never commit it).
   - **`BACKUP_ENCRYPTION_KEY`** — A strong random passphrase (save a copy safely in your password manager; you need it to decrypt backups).
3. Go to **Actions → SAFORA Weekly Database Backup → Run workflow** once to test immediately.

*(Backups run automatically every Sunday at `02:30 UTC` / `08:00 IST` and are stored AES-256 encrypted as GitHub Actions artifacts for 30 days.)*

## How to Run a Restore Test (Safe — Never Touches Production)
1. In GitHub **Actions → SAFORA Weekly Database Backup**, open the latest green run and download the `safora-db-backup-<id>` artifact (unzip to get `safora_YYYYMMDD_HHMMSS.dump.gpg`).
2. In **Neon Console → Branches**, create a temporary branch (e.g. `restore-test`) — choose **Blank** or copy schema only if you want to verify cleanly. Copy its **direct** connection string.
3. Decrypt and restore into the **temporary** branch:
   ```bash
   gpg --decrypt --output safora_test.dump safora_YYYYMMDD_HHMMSS.dump.gpg
   pg_restore --clean --if-exists --no-owner --no-acl --dbname="<TEMP_BRANCH_DIRECT_URL>" safora_test.dump
   rm -f safora_test.dump
   ```
4. Verify key tables exist and have expected row counts:
   ```sql
   SELECT 'users' AS tbl, COUNT(*) FROM users
   UNION ALL SELECT 'reports', COUNT(*) FROM reports
   UNION ALL SELECT 'sos_alerts', COUNT(*) FROM sos_alerts;
   ```
5. Delete the temporary `restore-test` branch in Neon once verified.

> **Note:** If your Neon direct URL includes `uselibpqcompat=true` (used by Node's `pg` driver), remove that query parameter when calling `pg_restore` locally (the GitHub Actions workflow strips it automatically for `pg_dump`).
>
> **Security:** Never store decrypted `.dump` files in the repo or share your `BACKUP_ENCRYPTION_KEY`.
