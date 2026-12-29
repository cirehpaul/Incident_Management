const { loadCoreEnvironment, openCoreConnection } = require('./connection.cjs');

async function main() {
  const runtime = process.argv.includes('--runtime');
  if (runtime) process.env.NODE_ENV = 'production';
  loadCoreEnvironment();
  const storage = process.env.CORE_STORAGE || 'file';
  if (storage === 'file') {
    if (runtime) {
      throw new Error('CORE is configured for local files. Set CORE_STORAGE=mariadb to use MariaDB.');
    }
    console.log('CORE is configured for local files. Checking the MariaDB settings separately.');
  }

  const port = process.env.COREDB_PORT ?? '3307';
  console.log(`MariaDB target: ${process.env.COREDB_HOST || '(unset)'}:${port}/${process.env.COREDB_NAME || 'coredb'}`);
  if (port === (process.env.PORT || '3308')) {
    console.warn('Database and Node ports match. Confirm the DB listener. CORE IIS normally uses COREDB_PORT=3307 and PORT=3308.');
  }
  const { connection } = await openCoreConnection({
    ...process.env,
    CORE_STORAGE: storage === 'file' ? 'mariadb' : storage,
  });
  try {
    const [tls] = await connection.query("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
    const cipher = tls?.Value;
    if (process.env.COREDB_TLS === 'true' && !cipher) {
      throw new Error('MariaDB did not negotiate TLS for this connection.');
    }
    const [server] = await connection.query('SELECT VERSION() AS version, DATABASE() AS database_name');
    const version = /^(\d+)\.(\d+)/.exec(server.version);
    if (!server.version.includes('MariaDB') || !version || Number(version[1]) < 10 ||
        (Number(version[1]) === 10 && Number(version[2]) < 4)) {
      throw new Error('CORE requires MariaDB 10.4 or later.');
    }
    console.log(`Connected to ${server.database_name} on ${server.version}.`);
    console.log(cipher ? `Transport: TLS (${cipher}).` : 'Transport: unencrypted.');
    const columnsByTable = {
      accounts: 'account_id, username, display_name, role, super_admin_slot',
      account_credentials: 'account_id, password_salt, password_hash, session_key, failed_sign_in_attempts',
      archived_reports: 'report_type, report_id, period, title, saved_at, source_order, payload',
      published_reports: 'report_type, report_id, period, title, saved_at, server_saved_at, source_order, payload',
      incident_assignments: 'request_id, department, responsible_or_dependency, recent_update, updated_at, updated_by, payload',
      department_mappings: 'department, allowed_teams, is_override',
      sr_reports: 'report_id, title, imported_at, published_at, record_count, payload',
      ir_analytics_state: 'singleton, server_saved_at, metadata',
      ir_import_batches: 'batch_id, imported_at, source_order, payload',
      ir_tickets: 'row_key, batch_id, ir_id, ticket_id, status_category, source_order, payload',
      audit_events: 'event_id, occurred_at, action, outcome, actor_username, target_type, target_id, source_order, payload',
    };
    for (const [table, columns] of Object.entries(columnsByTable)) {
      try {
        await connection.query(`SELECT ${columns} FROM ${table} LIMIT 0`);
      } catch (error) {
        throw new Error(`Cannot read the expected columns in ${table} (${error.code ?? 'unknown error'}).`);
      }
      if (table === 'account_credentials') {
        const [accounts] = await connection.query(`SELECT COUNT(*) AS sign_in_accounts,
          COUNT(a.super_admin_slot) AS super_admins
          FROM accounts a JOIN account_credentials c ON c.account_id = a.account_id`);
        console.log(`Accounts with credentials: ${accounts.sign_in_accounts}. Super admin configured: ${accounts.super_admins > 0 ? 'yes' : 'no'}.`);
        if (runtime && !Number(accounts.super_admins)) {
          console.error('Sign-in requires a super admin with credentials. Verify the selected database and account migration.');
          process.exitCode = 1;
        }
      }
    }
    const locks = await connection.query('SELECT name FROM storage_locks');
    const requiredLocks = ['archive-weekly', 'archive-monthly', 'archive-aging', 'published-weekly',
      'published-monthly', 'published-aging', 'assignments', 'department-mappings', 'ir-analytics'];
    if (!requiredLocks.every(name => locks.some(row => row.name === name))) {
      throw new Error('The coredb schema is missing one or more storage locks.');
    }

    const archived = await connection.query('SELECT report_type, COUNT(*) AS total FROM archived_reports GROUP BY report_type');
    const published = await connection.query('SELECT report_type, COUNT(*) AS total FROM published_reports GROUP BY report_type');

    console.log('All CORE tables and storage locks are present.');
    for (const type of ['weekly', 'monthly', 'aging']) {
      const archivedCount = archived.find(row => row.report_type === type)?.total ?? 0;
      const publishedCount = published.find(row => row.report_type === type)?.total ?? 0;
      console.log(`${type}: ${archivedCount} archived, ${publishedCount} published.`);
    }
  } finally {
    await connection.end();
  }
}

main().catch(error => {
  const code = error.code;
  console.error(`Database check failed: ${code || error.message}`);
  if (['ER_CONNECTION_TIMEOUT', 'ETIMEDOUT', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH'].includes(code)) {
    console.error('Check the MariaDB listener, network route and firewall from the app server before retrying sign-in.');
  } else if (code === 'ER_ACCESS_DENIED_ERROR') {
    console.error('Check the service account database credentials and MariaDB grants for the app server host.');
  } else if (code === 'ER_SERVER_SSL_DISABLED' || code?.includes('CERT') || code === 'ENOENT') {
    console.error('Check MariaDB TLS support, certificate hostname and CA file access for the service account.');
  }
  process.exitCode = 1;
});
