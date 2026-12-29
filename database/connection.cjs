const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { loadEnvConfig } = require('@next/env');
const { createConnection, createPool } = require('mariadb');

function loadCoreEnvironment() {
  loadEnvConfig(resolve(__dirname, '..'), process.env.NODE_ENV === 'development');
}

function integerSetting(env, key, fallback, maximum) {
  const value = Number(env[key] ?? fallback);
  if (!Number.isInteger(value) || value < 1 || value > maximum) {
    throw new Error(`${key} must be an integer between 1 and ${maximum}.`);
  }
  return value;
}

/** @param {NodeJS.ProcessEnv} env @returns {(import('mariadb').ConnectionConfig & {host: string, port: number}) | null} */
function coreConnectionOptions(env) {
  const storage = env.CORE_STORAGE || 'file';
  if (storage === 'file') return null;
  if (storage !== 'mariadb') throw new Error('CORE_STORAGE must be file or mariadb.');

  for (const key of ['COREDB_HOST', 'COREDB_USER', 'COREDB_PASSWORD']) {
    if (!env[key]) throw new Error(`${key} is required when CORE_STORAGE=mariadb.`);
  }
  const tls = env.COREDB_TLS === 'true';

  return {
    host: env.COREDB_HOST,
    port: integerSetting(env, 'COREDB_PORT', 3307, 65535),
    user: env.COREDB_USER,
    password: env.COREDB_PASSWORD,
    database: env.COREDB_NAME || 'coredb',
    ssl: tls ? (env.COREDB_CA_FILE ? { ca: readFileSync(env.COREDB_CA_FILE, 'utf8') } : true) : false,
    connectTimeout: 5000,
    charset: 'utf8mb4',
    timezone: '+00:00',
    dateStrings: true,
    jsonStrings: true,
    logParam: false,
    sessionVariables: {
      sql_mode: 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,NO_ENGINE_SUBSTITUTION',
      tx_isolation: 'REPEATABLE-READ',
    },
  };
}

/** @param {NodeJS.ProcessEnv} [env] @returns {import('mariadb').Pool | null} */
function createCorePool(env = process.env) {
  const options = coreConnectionOptions(env);
  if (!options) return null;
  return createPool({
    ...options,
    connectionLimit: integerSetting(env, 'COREDB_POOL_SIZE', 5, 100),
    acquireTimeout: 10000,
  });
}

/** @param {NodeJS.ProcessEnv} [env] */
async function openCoreConnection(env = process.env) {
  const options = coreConnectionOptions(env);
  if (!options) return null;
  const connection = await createConnection({ ...options, socketTimeout: 5000 });
  return { connection, host: options.host, port: options.port };
}

/** @param {string} value */
function sqlUtcDate(value) {
  if (typeof value !== 'string') throw new Error('Expected a timestamp.');
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getUTCFullYear() < 1000 || date.getUTCFullYear() > 9999) {
    throw new Error('Timestamp is out of range for MariaDB.');
  }
  const fraction = /\.(\d+)(?:Z|[+-]\d{2}:?\d{2})?$/i.exec(value)?.[1] ?? '';
  return date.toISOString().slice(0, 23).replace('T', ' ') + fraction.padEnd(6, '0').slice(3, 6);
}

module.exports = { createCorePool, openCoreConnection, loadCoreEnvironment, sqlUtcDate };
