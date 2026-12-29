CORE test server deployment
===========================

Use the existing IIS /core application and Node.js 20 or newer. Verify
the ZIP with Get-FileHash .\CORE-Test-IIS.zip -Algorithm SHA256 before
extraction. Compare with the sender's .sha256 file. Extract into a fresh
short path and keep the old release for rollback. No npm install is needed.
Run node verify.cjs from the extracted root before making any changes.
It checks all packaged files against the included SHA-256 manifest.
Keep the entire release outside the web root. Only expose iis\site via IIS.
The server needs IIS Static Content, URL Rewrite, ARR and its HTTPS binding.
Start Node from the release root. The source folder is for rebuilding only.

1. Confirm the test MariaDB endpoint with the DBA. Older files specify
   192.168.225.25 and the IIS guide previously called that production.
   Use the approved test host. Configure the Node service environment or
   create a protected .env.local beside server.js using .env.example.
   Process environment values override files. Check for old overrides.
   Use CORE_STORAGE=mariadb, COREDB_PORT=3307 and COREDB_NAME=coredb
   unless the DBA specifies otherwise. PORT=3308 is for the Node listener.
   Use the test app account, required TLS settings and trusted CA.
   No passwords, account records or reports ship with this ZIP.

2. Run these read-only checks on the Node host as the service identity,
   using its environment. Substitute the approved database host and port.

       Test-NetConnection <DB-host> -Port 3307
       node database/check.cjs --runtime

   * Failed TCP or timeout. Check routing, firewall access from the app
     host, and the MariaDB listener and port with the DBA.
   * Access denied. Check the test service credentials and grants for
     the app host. Certificate failure requires the correct CA and hostname.
   * Check the printed target, super admin status and table checks.
     Missing accounts require the correct database or approved provisioning.
     A missing failed_sign_in_attempts column, sr_reports table or lock
     requires DBA review of database/upgrade.sql after backup. The SQL files
     target coredb. Never run schema.sql over an existing database.
   * For a brand-new test database, the DBA can review database/schema.sql
     and the grants in source/database/README.md. Only on an approved empty
     installation with CORE_STORAGE=mariadb and the correct target confirmed,
     run node scripts/setup-admin.mjs once. Store its generated password
     securely. Recheck node database/check.cjs --runtime before cutover.

3. Once the checks pass, start node server.js in this folder via the
   existing service manager. Restart the service after settings change.
   Confirm http://127.0.0.1:3308/core and /core/api/reports/weekly on the
   same listener. Expect HTTP 200 and success=true from the report API.
   Review iis/README.txt if IIS needs setup. Preserve the original Host
   header and the /core prefix. Point only the IIS app at iis/site.

4. Sign in over HTTPS at /core/sign-in with an approved test account.
   A guest session check can return 200 while MariaDB is unreachable.
   For a failing POST to /core/api/auth/session, inspect the response.
   403 Invalid request origin indicates an IIS Host header problem.
   503 can indicate unavailable database access or missing super admin.
   Stop after an incorrect password to avoid lockout. For more detail run
   node iis/collect-diagnostics.cjs https://sdstestwebapp.equicom.com/core
   on that host. Share only sanitized errors. Never send .env files.

If verification fails, restore the previous service path and IIS target.
No database changes are performed by extraction or the read-only checks.

Optional rebuild on a Windows build host, from the source folder only

    npm ci
    $env:NEXT_PUBLIC_BASE_PATH = '/core'
    npm run build
    node scripts/package-iis.cjs

Use a clean source folder without local secrets. The ZIP and its checksum
are written under source\build. Use the compiled root for normal deployment.
