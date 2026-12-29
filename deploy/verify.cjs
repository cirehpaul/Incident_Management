const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, 'files.sha256.json'), 'utf8'));
const files = Object.entries(manifest);
let failed = 0;
for (const [file, expected] of files) {
  try {
    const data = fs.readFileSync(path.join(__dirname, file));
    if (createHash('sha256').update(data).digest('hex') === expected) continue;
    console.error('Changed file:', file);
  } catch {
    console.error('Missing or unreadable file:', file);
  }
  failed++;
}
if (!files.length || failed) {
  console.error('Release verification failed. Extract the original ZIP into a fresh folder.');
  process.exitCode = 1;
} else {
  console.log('Verified ' + files.length + ' release files against the SHA-256 manifest.');
}
