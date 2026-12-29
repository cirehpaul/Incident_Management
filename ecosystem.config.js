const { name } = require('./package.json');

module.exports = {
  apps: [
    {
      name,
      script: 'node_modules/next/dist/bin/next',
      args: 'start -H 0.0.0.0 -p 3307',
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        PORT: 3307,
      },
    },
  ],
};

