import { APP_NAME } from '@/lib/branding';

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    if (process.env.NEXT_PHASE === 'phase-production-build') return;

    try {
      const { openCoreConnection } = await import('../database/connection.cjs');
      const database = await openCoreConnection();
      if (!database) {
        console.info(`[${APP_NAME}] Storage: local JSON files (CORE_STORAGE=file).`);
        return;
      }

      const { connection, host, port } = database;
      const address = host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
      try {
        await connection.query('SELECT 1');
      } finally {
        await connection.end();
      }
      console.info(`[${APP_NAME}] Storage: connected to MariaDB (coredb) at ${address}.`);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException)?.code;
      const reason = code === 'ER_SERVER_SSL_DISABLED'
        ? `TLS is required by ${APP_NAME} and disabled on the MariaDB server.`
        : code && /^[A-Z0-9_]+$/.test(code)
          ? `Connection error ${code}. Run npm run db:check for details.`
          : 'Check CORE_STORAGE and the COREDB settings.';
      console.error(`[${APP_NAME}] Storage: MariaDB connection failed. ${reason}`);
    }
  }
}
