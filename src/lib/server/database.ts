import { createCorePool } from '../../../database/connection.cjs';

type Pool = NonNullable<ReturnType<typeof createCorePool>>;
export type PoolConnection = Awaited<ReturnType<Pool['getConnection']>>;
export type Database = Pick<Pool | PoolConnection, 'query' | 'execute'>;

const globals = globalThis as typeof globalThis & { coreDatabasePool?: Pool };

export function getDatabase(): Pool | null {
  if (globals.coreDatabasePool) return globals.coreDatabasePool;
  const pool = createCorePool();
  if (pool) globals.coreDatabasePool = pool;
  return pool;
}

export async function transaction<T>(pool: Pool, work: (connection: PoolConnection) => Promise<T>): Promise<T> {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (error) {
    await connection.rollback().catch(() => connection.destroy());
    throw error;
  } finally {
    await connection.release();
  }
}

export async function lockCollection(connection: PoolConnection, name: string) {
  const rows = await connection.execute<{ name: string }[]>('SELECT name FROM storage_locks WHERE name = ? FOR UPDATE', [name]);
  if (rows.length !== 1) throw new Error('The coredb schema is missing a storage lock.');
}
