const { loadCoreEnvironment, openCoreConnection } = require('../database/connection.cjs');

async function inspect() {
  loadCoreEnvironment();
  console.log('Connecting to MariaDB on 192.168.225.25:3307 (coredb)...');
  const { connection } = await openCoreConnection({ ...process.env, CORE_STORAGE: 'mariadb' });

  try {
    const [info] = await connection.query(`
      SELECT 
        VERSION() AS srv_version,
        DATABASE() AS srv_database,
        USER() AS srv_user,
        NOW() AS srv_time,
        @@hostname AS srv_hostname,
        @@port AS srv_port
    `);

    console.log('\n======================================================');
    console.log(' MARIADB SERVER DETAILS (192.168.225.25)');
    console.log('======================================================');
    console.log(`Server Host:     192.168.225.25 (Hostname: ${info.srv_hostname})`);
    console.log(`Port:            ${info.srv_port}`);
    console.log(`Database:        ${info.srv_database}`);
    console.log(`Connected User:  ${info.srv_user}`);
    console.log(`MariaDB Version: ${info.srv_version}`);
    console.log(`Server Time:     ${info.srv_time}`);

    const [sslStatus] = await connection.query("SHOW STATUS LIKE 'Ssl_cipher'");
    console.log(`SSL/TLS Cipher:  ${sslStatus?.Value || 'None (Plaintext / Unencrypted)'}`);

    console.log('\n======================================================');
    console.log(' TABLES IN coredb AND ROW COUNTS');
    console.log('======================================================');
    const tables = [
      'accounts',
      'account_credentials',
      'audit_events',
      'storage_locks',
      'department_mappings',
      'incident_assignments',
      'ir_analytics_state',
      'ir_import_batches',
      'ir_tickets',
      'published_reports',
      'archived_reports',
    ];

    for (const table of tables) {
      try {
        const [res] = await connection.query(`SELECT COUNT(*) AS cnt FROM ${table}`);
        console.log(` - ${table.padEnd(25)} : ${res.cnt} rows`);
      } catch (err) {
        console.log(` - ${table.padEnd(25)} : Error (${err.message})`);
      }
    }

    console.log('\n======================================================');
    console.log(' REGISTERED ACCOUNTS (coredb.accounts)');
    console.log('======================================================');
    try {
      const accounts = await connection.query(
        'SELECT account_id, username, display_name, role, super_admin_slot FROM accounts'
      );
      console.table(accounts);
    } catch (err) {
      console.log(`Could not query accounts: ${err.message}`);
    }

    console.log('\n======================================================');
    console.log(' STORAGE LOCKS (coredb.storage_locks)');
    console.log('======================================================');
    try {
      const locks = await connection.query('SELECT name FROM storage_locks');
      console.table(locks);
    } catch (err) {
      console.log(`Could not query storage locks: ${err.message}`);
    }

    console.log('\n======================================================');
    console.log(' SUMMARY STATS');
    console.log('======================================================');
    const [deptCount] = await connection.query('SELECT COUNT(*) AS c FROM department_mappings');
    const [ticketCount] = await connection.query('SELECT COUNT(*) AS c FROM ir_tickets');
    const [auditCount] = await connection.query('SELECT COUNT(*) AS c FROM audit_events');
    const [pubCount] = await connection.query('SELECT COUNT(*) AS c FROM published_reports');
    const [archCount] = await connection.query('SELECT COUNT(*) AS c FROM archived_reports');
    console.log(`Department Mappings: ${deptCount.c}`);
    console.log(`IR Tickets:          ${ticketCount.c}`);
    console.log(`Audit Events:        ${auditCount.c}`);
    console.log(`Published Reports:   ${pubCount.c}`);
    console.log(`Archived Reports:    ${archCount.c}`);

    console.log('\n======================================================');
    console.log(' CONNECTION TO 192.168.225.25:3307 IS ACTIVE & HEALTHY');
    console.log('======================================================\n');
  } finally {
    await connection.end();
  }
}

inspect().catch(err => {
  console.error('Inspection failed:', err);
  process.exitCode = 1;
});
