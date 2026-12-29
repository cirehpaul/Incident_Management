const { loadEnvConfig } = require('@next/env');

process.env.NODE_ENV = 'production';
loadEnvConfig(__dirname, false);

if (process.env.CORE_STORAGE !== 'mariadb') {
  console.error('Set CORE_STORAGE=mariadb for this IIS release.');
  process.exit(1);
}

const missingDatabaseSettings = ['COREDB_HOST', 'COREDB_USER', 'COREDB_PASSWORD'].filter(key => !process.env[key]);
if (missingDatabaseSettings.length) {
  console.error('Configure the missing MariaDB settings: ' + missingDatabaseSettings.join(', '));
  process.exit(1);
}

const port = Number(process.env.PORT || 3308);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error('Set PORT to a whole number between 1 and 65535.');
  process.exit(1);
}

process.env.PORT = String(port);
process.env.HOSTNAME = process.env.SMAC_BIND_HOST || '127.0.0.1';
process.env.SMAC_SECURE_COOKIES ??= 'true';
require('./standalone-server.cjs');
