# CORE MariaDB setup

CORE supports MariaDB 10.11 or later. The database name is `coredb`. Use InnoDB with the standard 16 KiB page size and keep MariaDB on a private network reachable from the app host.

## 1. Create the database

Run the following commands from the application directory. If you are using the source checkout, install dependencies with `npm ci`. The production ZIP includes its dependencies.

For a new installation, import the empty schema with a database administrator account. The client will prompt for its password.

```powershell
mariadb --host=DB_HOST --user=DB_ADMIN --password --default-character-set=utf8mb4 --abort-source-on-error --skip-reconnect --execute="source database/schema.sql"
```

To migrate an existing file-backed deployment, pause writes and run the exporter against a consistent copy of its data directory. This creates schema and data in a single import file.

```powershell
npm run db:export -- --data-dir "C:/path/to/current/data"
mariadb --host=DB_HOST --user=DB_ADMIN --password --default-character-set=utf8mb4 --abort-source-on-error --skip-reconnect --execute="source data/mariadb/coredb.sql"
```

The migration includes private and published reports, incident assignments, department mappings, IR and Service Request analytics, accounts, lockout state, and audit history. Existing passwords remain valid and users sign in again after cutover. Keep the export in private storage because it contains incident data and password hashes. The output is Git-ignored under `data/mariadb/`. To generate another snapshot, pass a new filename with `--output`.

Both import options require a server where the name `coredb` is unused. MariaDB commits each schema statement as it runs. In the full export, data inserts run in a separate transaction. If an import fails, have the database administrator review the partially created database before trying again.

For an existing MariaDB installation, apply [upgrade.sql](upgrade.sql) before using Service Request Analytics and grant the app account access to `sr_reports` as shown below.

## 2. Grant the app account access

Use a dedicated database account. Replace `APP_SERVER_IP` with the address MariaDB sees for the app server and `REPLACE_WITH_A_STRONG_PASSWORD` with a generated password. Configure TLS on MariaDB and use the hostname on its certificate in the app configuration.

Check `SHOW VARIABLES LIKE 'have_ssl'` on the database server to confirm that TLS is enabled. For a manual setup, configure the server certificate and key in a custom MariaDB option file and restart the service. [MariaDB server TLS setup](https://mariadb.com/docs/server/security/encryption/data-in-transit-encryption/data-in-transit-encryption-enabling-tls-on-mariadb-server)

```sql
CREATE USER 'core_app'@'APP_SERVER_IP' IDENTIFIED BY 'REPLACE_WITH_A_STRONG_PASSWORD' REQUIRE SSL;

GRANT SELECT, UPDATE ON coredb.storage_locks TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, UPDATE, DELETE ON coredb.archived_reports TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, UPDATE, DELETE ON coredb.published_reports TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, UPDATE ON coredb.incident_assignments TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, DELETE ON coredb.department_mappings TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, UPDATE ON coredb.sr_reports TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, UPDATE ON coredb.ir_analytics_state TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, DELETE ON coredb.ir_import_batches TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, DELETE ON coredb.ir_tickets TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, UPDATE, DELETE ON coredb.accounts TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT, UPDATE ON coredb.account_credentials TO 'core_app'@'APP_SERVER_IP';
GRANT SELECT, INSERT ON coredb.audit_events TO 'core_app'@'APP_SERVER_IP';
```

## 3. Configure and start CORE

Add these settings to the app host's environment or to the existing `.env.local` next to `package.json`. See `../.env.example` for the full list. Escape literal dollar signs as `\$` in Next.js environment files.

```dotenv
CORE_STORAGE=mariadb
COREDB_HOST=db.example.internal
COREDB_PORT=3307
COREDB_USER=core_app
COREDB_PASSWORD=replace-with-the-database-password
COREDB_TLS=true
```

Set `COREDB_CA_FILE` to the absolute path of a PEM CA certificate if the server uses a private CA. The connector verifies the server's TLS certificate. The default pool size is five connections per application process.

```powershell
npm run db:check
# Fresh database only
npm run setup:admin
npm run build
npm start
```

`db:check` verifies the connection, MariaDB version, tables, and storage locks with the app's credentials. It reports the TLS cipher, whether a super admin has credentials, and archived and published report counts. Run `npm run db:check -- --runtime` from the deployment folder on the Node server to verify that CORE is configured to use MariaDB. The check without `--runtime` also lets you test MariaDB before switching from file storage. With MariaDB enabled, the app surfaces database failures and keeps using the configured database.

The Next.js startup terminal shows a `[CORE] Storage` line for local files, a successful MariaDB connection, or a connection error.

## Upgrade an existing coredb

Run `npm run db:check -- --runtime` from the extracted release on the Node host. If the check reports a missing lock or a missing `failed_sign_in_attempts` column in a previous CORE schema, have the database administrator back up `coredb` and run the additive upgrade below. Existing accounts and report records are preserved. If a different table or column is missing, compare the existing schema with `schema.sql` before applying changes.

```powershell
mariadb --host=DB_HOST --port=DB_PORT --user=DB_ADMIN --password --default-character-set=utf8mb4 --abort-source-on-error --skip-reconnect --execute="source database/upgrade.sql"
```

Run the check again after the upgrade. `database/cascade-delete.sql` can also install the archive-delete trigger for administrators who remove rows directly with SQL. The app handles matched archive and publication deletions in the same transaction. Installing the trigger preserves all existing publications.

## 4. Verify a migration

Compare these counts to the export summary before opening the new deployment for writes.

```sql
SELECT report_type, COUNT(*) FROM coredb.archived_reports GROUP BY report_type;
SELECT report_type, COUNT(*) FROM coredb.published_reports GROUP BY report_type;
SELECT COUNT(*) FROM coredb.incident_assignments;
SELECT COUNT(*) FROM coredb.department_mappings;
SELECT COUNT(*) FROM coredb.ir_analytics_state;
SELECT COUNT(*) FROM coredb.ir_import_batches;
SELECT COUNT(*) FROM coredb.ir_tickets;
SELECT COUNT(*) FROM coredb.accounts;
SELECT COUNT(*) FROM coredb.audit_events;
```

Sign in with an existing account and open an archived report and the public dashboard. Keep the original data directory as a cutover backup and use MariaDB backups for subsequent changes. The old JSON repair scripts operate on file snapshots. If a browser still has its own report archive, sign in from that browser at the deployment origin to sync it into CORE.
