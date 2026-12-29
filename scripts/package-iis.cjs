// On Windows, build with NEXT_PUBLIC_BASE_PATH=/core, then run
// node scripts/package-iis.cjs [build project directory] [output directory]
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const project = path.resolve(process.argv[2] || root);
const build = path.join(project, '.next');
const output = path.resolve(process.argv[3] || path.join(root, 'build'));
const archive = path.join(output, 'CORE-Test-IIS.zip');
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const standalone = path.join(build, 'standalone');
if (readJson(path.join(standalone, '.next/routes-manifest.json')).basePath !== '/core') {
  throw new Error('Rebuild with NEXT_PUBLIC_BASE_PATH=/core before packaging for IIS.');
}
if (fs.existsSync(archive) || fs.existsSync(archive + '.sha256')) {
  throw new Error('Choose a new output folder to preserve the existing release.');
}
fs.mkdirSync(output, { recursive: true });
const scratch = path.join(root, 'build');
fs.mkdirSync(scratch, { recursive: true });
const stage = fs.mkdtempSync(path.join(scratch, 'iis-stage-'));
function copy(source, dest) {
  fs.cpSync(source, path.join(stage, dest), {
    recursive: true,
    filter(file) {
      const name = path.basename(file);
      if (fs.lstatSync(file).isSymbolicLink() || /^(?:\.env(?!\.example$).*|\.git|.*\.(?:pem|key|pfx|p12|bak|zip|log))$/i.test(name)) {
        throw new Error('Unexpected file in release inputs: ' + file);
      }
      return true;
    },
  });
}
// Select runtime files explicitly. A standalone build can also contain local env files.
for (const name of ['.next', 'node_modules']) copy(path.join(standalone, name), name);
copy(path.join(standalone, 'server.js'), 'standalone-server.cjs');
copy(path.join(build, 'static'), '.next/static');
copy(path.join(project, 'public'), 'public');
copy(path.join(root, 'deploy/iis/server.cjs'), 'server.js');
copy(path.join(root, 'deploy/iis/START.bat'), 'START.bat');
copy(path.join(root, 'deploy/README.txt'), 'README.txt');
copy(path.join(root, 'deploy/verify.cjs'), 'verify.cjs');
copy(path.join(root, 'scripts/setup-admin.mjs'), 'scripts/setup-admin.mjs');
copy(path.join(root, '.env.example'), '.env.example');
for (const name of ['site', 'README.txt', 'Configure-IIS.ps1', 'collect-diagnostics.cjs']) {
  copy(path.join(root, 'deploy/iis', name), 'iis/' + name);
}
for (const name of ['check.cjs', 'connection.cjs', 'schema.sql', 'upgrade.sql']) {
  copy(path.join(root, 'database', name), 'database/' + name);
}
// Include rebuild inputs, separate from the running server. Never copy the developer checkout wholesale.
for (const name of ['src', 'public', 'next.config.js', 'tsconfig.json', 'package.json', 'package-lock.json']) {
  copy(path.join(project, name), 'source/' + name);
}
for (const name of ['deploy', '.env.example', 'scripts/package-iis.cjs', 'scripts/setup-admin.mjs',
  'scripts/register-typescript.cjs', 'database/README.md', 'database/check.cjs', 'database/connection.cjs',
  'database/schema.sql', 'database/upgrade.sql', 'database/export.cjs', 'database/generate-certs.mjs']) {
  copy(path.join(root, name), 'source/' + name);
}
const { name, description, version } = readJson(path.join(standalone, 'package.json'));
const dependencies = {};
for (const dep of ['@next/env', 'mariadb', 'next', 'react', 'react-dom']) {
  dependencies[dep] = readJson(path.join(stage, 'node_modules', dep, 'package.json')).version;
}
const scripts = {
  start: 'node server.js',
  'setup:admin': 'node scripts/setup-admin.mjs',
  verify: 'node verify.cjs',
  'db:check': 'node database/check.cjs',
  'iis:configure': 'powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File iis/Configure-IIS.ps1',
  'iis:diagnose': 'node iis/collect-diagnostics.cjs',
};
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({
  name, description, version, private: true, engines: { node: '>=20' }, scripts, dependencies,
}, null, 2) + '\n');
const manifest = {};
for (const file of fs.readdirSync(stage, { recursive: true })) {
  const full = path.join(stage, file);
  if (!fs.statSync(full).isFile()) continue;
  manifest[file.split(path.sep).join('/')] = createHash('sha256').update(fs.readFileSync(full)).digest('hex');
}
fs.writeFileSync(path.join(stage, 'files.sha256.json'), JSON.stringify(manifest, null, 2) + '\n');
execFileSync('tar.exe', ['-a', '-cf', archive, ...fs.readdirSync(stage)], { cwd: stage, windowsHide: true });
const digest = createHash('sha256').update(fs.readFileSync(archive)).digest('hex');
fs.writeFileSync(archive + '.sha256', digest + '  ' + path.basename(archive) + '\n');
console.log(archive, digest);
