const { PHASE_DEVELOPMENT_SERVER } = require('next/constants');

module.exports = (phase) => {
  const basePath = process.env.NEXT_PUBLIC_BASE_PATH || '';
  const paths = { basePath, env: { NEXT_PUBLIC_BASE_PATH: basePath } };
  const experimental = { instrumentationHook: true, serverComponentsExternalPackages: ['mariadb'] };
  if (phase !== PHASE_DEVELOPMENT_SERVER) return { ...paths, output: 'standalone', distDir: '.next', experimental };

  // Next sets PORT to the bound port before loading the server configuration.
  // Each dev server must own its assets because Next clears them at startup.
  const port = Number(process.env.PORT ?? 3307);
  const alternatePort = Number.isInteger(port) && port > 0 && port <= 65535 && port !== 3307;
  return { ...paths, distDir: alternatePort ? `.next-dev-${port}` : '.next-dev', experimental };
};
