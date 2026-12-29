import { randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCorePool, loadCoreEnvironment } from '../database/connection.cjs';

loadCoreEnvironment();

const isReset = process.argv.includes('--reset') || process.argv.includes('-r');
const rawUsername = process.argv.filter(arg => !arg.startsWith('-'))[2] || 'smac-admin';
const username = rawUsername.toLowerCase();
if (!/^[a-z0-9._-]{3,64}$/.test(username)) {
  throw new Error('Use 3 to 64 letters, numbers, periods, underscores or hyphens.');
}
const password = randomBytes(24).toString('base64url');
const salt = randomBytes(16).toString('hex');
const hash = scryptSync(password, salt, 64, { N: 2 ** 17, maxmem: 160 * 1024 ** 2 }).toString('hex');
const sessionKey = randomBytes(32).toString('hex');
const alreadyExists = 'The super admin account already exists. Use User Management or run `npm run reset:superadmin` to reset its password.';

async function saveToDatabase(pool) {
  try {
    const connection = await pool.getConnection();
    try {
      await connection.beginTransaction();
      const [existing] = await connection.query('SELECT account_id FROM accounts WHERE super_admin_slot = 1 FOR UPDATE');
      if (existing && !isReset) throw new Error(alreadyExists);
      const id = existing?.account_id ?? 'super-admin';
      if (existing) {
        await connection.execute('UPDATE accounts SET username = ? WHERE account_id = ?', [username, id]);
      } else {
        await connection.execute("INSERT INTO accounts (account_id, username, display_name, role) VALUES (?, ?, 'SMAC Admin', 'super-admin')", [id, username]);
      }
      await connection.execute(`INSERT INTO account_credentials (account_id, password_salt, password_hash, session_key, failed_sign_in_attempts)
        VALUES (?, ?, ?, ?, 0) ON DUPLICATE KEY UPDATE password_salt = VALUES(password_salt), password_hash = VALUES(password_hash),
        session_key = VALUES(session_key), failed_sign_in_attempts = 0`, [id, salt, hash, sessionKey]);
      await connection.commit();
    } catch (error) {
      await connection.rollback().catch(() => connection.destroy());
      if (error.code === 'ER_DUP_ENTRY') throw new Error('That username is already in use.');
      throw error;
    } finally {
      await connection.release();
    }
  } finally {
    await pool.end();
  }
}

function saveToFiles() {
  const directory = join(process.env.SMAC_DATA_DIR || 'data', 'users');
  mkdirSync(directory, { recursive: true });
  if (existsSync(join(directory, `admin-${username}.json`))) throw new Error('That username is already in use.');
  try {
    writeFileSync(join(directory, 'super-admin.json'), JSON.stringify({
      id: 'super-admin', name: 'SMAC Admin', role: 'super-admin', username, salt, hash, sessionKey,
    }), { flag: isReset ? 'w' : 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(alreadyExists);
    throw error;
  }
}

try {
  const pool = createCorePool();
  if (pool) await saveToDatabase(pool);
  else saveToFiles();
  console.log(`[Super Admin ${isReset ? 'Password Reset' : 'Created'}]\nUsername: ${username}\nGenerated password: ${password}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
