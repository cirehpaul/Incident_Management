import selfsigned from 'selfsigned';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

async function main() {
  const certsDir = resolve('database/certs');
  if (!existsSync(certsDir)) {
    mkdirSync(certsDir, { recursive: true });
  }

  console.log('[1/3] Generating Certificate Authority (CA)...');
  const caAttrs = [{ name: 'commonName', value: 'MariaDB-CA' }];
  const caPems = await selfsigned.generate(caAttrs, {
    days: 3650,
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [{ name: 'basicConstraints', cA: true }],
  });

  const caCertPath = join(certsDir, 'ca-cert.pem');
  const caKeyPath = join(certsDir, 'ca-key.pem');
  writeFileSync(caCertPath, caPems.cert);
  writeFileSync(caKeyPath, caPems.private);
  console.log(`  ✓ CA Certificate saved: ${caCertPath}`);

  console.log('[2/3] Generating MariaDB Server Certificate & Key...');
  const serverAttrs = [{ name: 'commonName', value: 'MariaDB-Server' }];
  const serverPems = await selfsigned.generate(serverAttrs, {
    days: 3650,
    keySize: 2048,
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      {
        name: 'subjectAltName',
        altNames: [
          { type: 2, value: 'localhost' },
          { type: 2, value: 'MariaDB-Server' },
          { type: 7, ip: '127.0.0.1' },
        ],
      },
    ],
  });

  const serverCertPath = join(certsDir, 'server-cert.pem');
  const serverKeyPath = join(certsDir, 'server-key.pem');
  writeFileSync(serverCertPath, serverPems.cert);
  writeFileSync(serverKeyPath, serverPems.private);
  console.log(`  ✓ Server Certificate saved: ${serverCertPath}`);
  console.log(`  ✓ Server Private Key saved: ${serverKeyPath}`);

  console.log('\n[3/3] Certificates generation complete!');
  console.log('Files created in database/certs/:');
  console.log('  - ca-cert.pem');
  console.log('  - ca-key.pem');
  console.log('  - server-cert.pem');
  console.log('  - server-key.pem');
}

main().catch(err => {
  console.error('Error generating certs:', err);
  process.exit(1);
});
