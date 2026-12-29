const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { loadCoreEnvironment, openCoreConnection } = require('../database/connection.cjs');
const { name } = require('../package.json');

const appName = name.toUpperCase();
const appDir = path.resolve(__dirname, '..');
const logDir = path.join(appDir, 'logs');
const logFile = path.join(logDir, name + '-iis-' + new Date().toISOString().replace(/[:.]/g, '-') + '.log');
const windowsDir = process.env.SystemRoot || 'C:\\Windows';
const appcmd = path.join(windowsDir, 'System32', 'inetsrv', 'appcmd.exe');

function log(message) {
  console.log(message);
  fs.appendFileSync(logFile, message + '\n');
}

function run(file, args) {
  try {
    const output = execFileSync(file, args, { encoding: 'utf8', timeout: 8000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    return { output: output.trim(), status: 0 };
  } catch (error) {
    return { output: '', status: error.status ?? error.code ?? 'unknown' };
  }
}

function responseJson(response) {
  try {
    return JSON.parse(response.body);
  } catch {
    return null;
  }
}

function readRecentIisErrors(directory) {
  if (!fs.existsSync(directory)) {
    log('IIS W3C log directory is unavailable.');
    return;
  }
  const files = fs.readdirSync(directory).filter(name => /^u_ex\d+.*\.log$/i.test(name)).sort();
  const latest = files.at(-1);
  if (!latest) {
    log('No W3C request log has been recorded for this site.');
    return;
  }

  const descriptor = fs.openSync(path.join(directory, latest), 'r');
  let fields;
  const errors = [];
  try {
    const size = fs.fstatSync(descriptor).size;
    const header = Buffer.alloc(Math.min(size, 8192));
    const tailStart = Math.max(0, size - 128 * 1024);
    const tail = Buffer.alloc(size - tailStart);
    fs.readSync(descriptor, header, 0, header.length, 0);
    fs.readSync(descriptor, tail, 0, tail.length, tailStart);
    const firstFields = header.toString().match(/^#Fields: (.+)$/m)?.[1];
    fields = firstFields?.trim().split(/\s+/);
    for (const line of tail.toString().split(/\r?\n/).slice(tailStart ? 1 : 0)) {
      if (line.startsWith('#Fields: ')) fields = line.slice(9).trim().split(/\s+/);
      if (!fields || !line || line.startsWith('#')) continue;
      const values = line.split(/\s+/);
      const field = name => values[fields.indexOf(name)] ?? '-';
      const status = field('sc-status');
      if (!/^[45]\d\d$/.test(status)) continue;
      const number = name => /^\d+$/.test(field(name)) ? field(name) : '-';
      const date = field('date');
      const time = field('time');
      const timestamp = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}:\d{2}$/.test(time) ? date + ' ' + time + ' UTC' : 'time unavailable';
      errors.push(timestamp + ' | HTTP ' + status + '.' + number('sc-substatus') +
        ' | Win32 ' + number('sc-win32-status') + ' | ' + number('time-taken') + ' ms');
    }
  } finally {
    fs.closeSync(descriptor);
  }
  log('Recent IIS W3C errors from ' + latest);
  for (const error of errors.slice(-12)) log('  ' + error);
  if (errors.length === 0) log('  No 4xx or 5xx entries found in the latest log segment.');
}

function inspectIis(iis, siteName, mounted) {
  for (const service of ['WAS', 'W3SVC']) {
    const result = run(path.join(windowsDir, 'System32', 'sc.exe'), ['query', service]);
    log(service + ' | ' + (result.output.match(/\bSTATE\s*:\s*\d+\s+(\w+)/)?.[1] ??
      (result.status === 1060 ? 'not installed' : 'unavailable (' + result.status + ')')));
  }
  if (!fs.existsSync(appcmd)) {
    log('IIS AppCmd is missing. IIS Management Tools are unavailable here.');
    return null;
  }
  const moduleResult = run(appcmd, ['list', 'modules']);
  log('URL Rewrite | ' + (moduleResult.status === 0
    ? (/\bRewriteModule\b/.test(moduleResult.output) ? 'present' : 'missing')
    : 'could not read modules (' + moduleResult.status + ')'));
  const proxyResult = run(appcmd, ['list', 'config', '/section:system.webServer/proxy']);
  if (proxyResult.status === 0) {
    for (const attribute of ['enabled', 'preserveHostHeader']) {
      const value = proxyResult.output.match(new RegExp(attribute + '\\s*=\\s*"(true|false)"', 'i'))?.[1];
      log('ARR ' + attribute + ' | ' + (value ?? 'not explicit in AppCmd output'));
    }
    const timeout = proxyResult.output.match(/\btimeout\s*=\s*"([\d:.]+)"/i)?.[1];
    if (timeout) log('ARR timeout | ' + timeout);
  } else {
    log('ARR proxy configuration unavailable (' + proxyResult.status + '). Check installation and IIS permissions.');
  }
  if (!siteName) {
    const sites = run(appcmd, ['list', 'site']);
    const protocol = iis.protocol.slice(0, -1);
    const port = iis.port || (protocol === 'https' ? '443' : '80');
    const binding = mounted ? `:${port}:${iis.hostname}` : `${protocol}/${iis.hostname}:${port}:`;
    siteName = sites.output.split(/\r?\n/).find(line => line.toLowerCase().includes(binding))?.match(/^SITE "([^"]+)"/)?.[1];
    if (!siteName && !mounted) siteName = appName;
  }
  if (!siteName) {
    log('IIS site could not be inferred. Pass its IIS Manager name to collect its W3C log.');
    return null;
  }
  const siteId = run(appcmd, ['list', 'site', siteName, '/text:id']);
  if (siteId.status !== 0 || !/^\d+$/.test(siteId.output)) {
    log('Requested site unavailable (' + siteId.status + '). Verify the site name and IIS permissions.');
    return null;
  }
  const siteState = run(appcmd, ['list', 'site', siteName, '/text:state']);
  const siteBindings = run(appcmd, ['list', 'site', siteName, '/text:bindings']);
  log('IIS site ' + siteName + ' | ID ' + siteId.output + ' | ' + (siteState.output || 'state unavailable'));
  log('IIS bindings | ' + (siteBindings.output || 'unavailable'));
  const logRoot = run(appcmd, ['list', 'site', siteName, '/text:logFile.directory']);
  const directory = logRoot.output || path.join(process.env.SystemDrive || 'C:', 'inetpub', 'logs', 'LogFiles');
  const expanded = directory.replace(/%([^%]+)%/g, (match, name) => process.env[name] || match);
  return path.join(expanded, 'W3SVC' + siteId.output);
}

async function request(origin, route, options = {}) {
  const started = Date.now();
  try {
    const response = await fetch(origin + route, { redirect: 'manual', signal: AbortSignal.timeout(20000), ...options });
    const body = await response.text();
    const iisDetail = body.match(/\bHTTP Error ([45]\d\d\.\d+)\b/i)?.[1];
    const code = iisDetail ? body.match(/\b0x[0-9a-f]{8}\b/i)?.[0] : null;
    log(options.method?.toUpperCase() + ' ' + route + ' | HTTP ' + (iisDetail || response.status) +
      (code ? ' (' + code + ')' : '') + ' | ' + (Date.now() - started) + ' ms');
    return { status: response.status, body };
  } catch (error) {
    log(options.method?.toUpperCase() + ' ' + route + ' | ' +
      (error.cause?.code || error.name) + ' | ' + (Date.now() - started) + ' ms');
    return {};
  }
}

async function inspectHttp(label, baseUrl, throughIis) {
  const url = new URL(baseUrl);
  const origin = url.origin;
  const basePath = url.pathname.replace(/\/$/, '');
  log('\n' + label + ' | ' + origin + basePath);
  const get = route => request(origin, route, { method: 'GET' });
  const [home, dashboard, session, admin] = await Promise.all([
    get(basePath + (throughIis ? '/' : '')),
    get(basePath + '/public-dashboard'),
    get(basePath + '/api/auth/session'),
    get(basePath + '/api/admin/overview'),
  ]);
  if (!throughIis && home.status === undefined && dashboard.status === undefined && session.status === undefined) {
    log('Direct Node requests failed. Verify the service is running and listening at the IIS rewrite target.');
    return false;
  }
  const signIn = throughIis && basePath ? await get(basePath + '/sign-in') : home;
  const reports = await Promise.all(['weekly', 'aging', 'monthly'].map(type => get(basePath + '/api/reports/' + type)));
  const reportResults = reports.map(responseJson);
  const reportsOk = reports.every((response, index) => response.status === 200 &&
    reportResults[index]?.success === true && Array.isArray(reportResults[index].reports));
  if (!reportsOk) log('One or more published report APIs failed. Compare the direct results and the MariaDB check.');
  const assets = [...new Set([...((dashboard.body ?? '').matchAll(/(?:src|href)="((?:\/[\w-]+)*\/_next\/static\/[^"]+\.(?:js|css))"/g))].map(match => match[1]))];
  if (dashboard.status === 200 && assets.length === 0) log(`Dashboard HTML does not contain Next.js assets. Check that this binding serves ${appName}.`);
  const assetResponses = await Promise.all(assets.map(get));
  const landingOk = home.status === 200 && (!throughIis || !basePath ||
    (home.body.includes(basePath + '/sign-in') && home.body.includes(basePath + '/public-dashboard')));
  const signInOk = signIn.status === 200 && signIn.body.includes(basePath + '/_next/static/');
  const sessionOk = session.status === 200 && responseJson(session)?.account === null;
  if (!sessionOk || admin.status !== 401) log('The guest session or protected admin endpoint returned an unexpected response.');
  if (!landingOk || !signInOk || dashboard.status !== 200 || !assets.length || assetResponses.some(response => response.status !== 200) ||
      !sessionOk || admin.status !== 401) return false;
  const originProbe = await request(origin, basePath + '/api/auth/session', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: '{}',
  });
  if (originProbe.status === 400 && responseJson(originProbe)?.error === 'Enter your username and password.') {
    log(`Sign-in probe reached ${appName} with a matching Origin and Host.`);
    return reportsOk;
  }
  if (originProbe.status === 403 && responseJson(originProbe)?.error === 'Invalid request origin.') {
    log(`${appName} rejected the Origin. Check that ARR preserves the browser Host header.`);
  }
  return false;
}

async function inspectDatabase() {
  log('\nMariaDB');
  if (!process.env.CORE_STORAGE || process.env.CORE_STORAGE === 'file') {
    log('This extracted folder is configured for local file storage. MariaDB was not tested.');
    return false;
  }
  let database;
  try {
    database = await openCoreConnection();
    await database.connection.query('SELECT 1 FROM published_reports LIMIT 0');
    await database.connection.query('SELECT 1 FROM account_credentials LIMIT 0');
    log('Connection succeeded. Report and account tables are accessible using this folder’s settings.');
    return true;
  } catch (error) {
    const code = /^[A-Z0-9_]+$/.test(error.code ?? '') ? error.code : 'CHECK_COREDB_CONFIGURATION';
    log('Connection or table check failed: ' + code);
    return false;
  } finally {
    await database?.connection.end().catch(() => database.connection.destroy());
  }
}

async function main() {
  const config = fs.readFileSync(path.join(__dirname, 'site', 'web.config'), 'utf8');
  const backend = config.match(/\burl="(http:\/\/127\.0\.0\.1:\d+(?:\/core)?)(?:\/\{R:1\})?"/)?.[1];
  if (!backend) throw new Error('The packaged IIS rewrite target is missing or is not a loopback URL.');
  const mounted = new URL(backend).pathname === '/core';
  const iis = new URL(process.argv[2] || (mounted ? 'https://sdstestwebapp.equicom.com/core' : 'http://127.0.0.1:8080'));
  if (!['http:', 'https:'].includes(iis.protocol) || iis.username || iis.password || iis.search || iis.hash) {
    throw new Error('Pass the IIS application URL, for example https://sdstestwebapp.equicom.com/core.');
  }
  fs.mkdirSync(logDir, { recursive: true });
  process.env.NODE_ENV = 'production';
  loadCoreEnvironment();
  log(appName + ' IIS diagnostic report | ' + new Date().toISOString() + ' | ' + require('node:os').hostname());
  log('Node ' + process.version + ' | Build ' + fs.readFileSync(path.join(appDir, '.next', 'BUILD_ID'), 'utf8').trim());
  const localTarget = new URL(backend);
  const bindHost = process.env.SMAC_BIND_HOST || '127.0.0.1';
  const nodePort = process.env.PORT || '3308';
  log('Node listener settings | ' + bindHost + ':' + nodePort);
  log('MariaDB settings | ' + (process.env.COREDB_HOST || '(host unset)') + ':' + (process.env.COREDB_PORT || '3307') +
    '/' + (process.env.COREDB_NAME || 'coredb'));
  if (bindHost !== localTarget.hostname || Number(nodePort) !== Number(localTarget.port)) {
    log('The configured Node listener differs from the packaged IIS rewrite target. Check the effective Windows service settings.');
  }
  const iisLogDir = inspectIis(iis, process.argv[3], mounted);
  if (iisLogDir) {
    try {
      readRecentIisErrors(iisLogDir);
    } catch (error) {
      log('Could not read the site request logs: ' + (error.code ?? error.name));
    }
  }
  const directOk = await inspectHttp('Direct Next.js backend', backend, false);
  const iisOk = await inspectHttp('IIS entry point', iis, true);
  const databaseOk = await inspectDatabase();
  if (!directOk || !iisOk || !databaseOk) process.exitCode = 1;
  console.log('\nSaved diagnostic log to ' + logFile);
}

main().catch(error => {
  console.error('Diagnostics stopped: ' + (error.code ?? error.message));
  process.exitCode = 1;
});
