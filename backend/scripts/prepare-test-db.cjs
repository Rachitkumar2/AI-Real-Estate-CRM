const { spawnSync } = require('node:child_process');
const { PrismaClient } = require('@prisma/client');
require('dotenv').config({ path: '.env.test.local' });

async function prepare() {
  const url = new URL(process.env.TEST_DATABASE_URL ?? '');
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || url.pathname !== '/realestate_crm_test') {
    throw new Error('Set TEST_DATABASE_URL to the dedicated realestate_crm_test PostgreSQL database.');
  }
  const childEnv = { ...process.env, DATABASE_URL: url.href, NODE_ENV: 'test' };
  const cli = (entry, ...args) => {
    const result = spawnSync(process.execPath, [require.resolve(entry), ...args], { env: childEnv, stdio: 'inherit' });
    if (result.status !== 0) throw new Error('Test database preparation command failed.');
  };
  cli('prisma/build/index.js', 'migrate', 'deploy');
  const prisma = new PrismaClient({ datasourceUrl: url.href });
  try {
    if (await prisma.organization.count() === 0) cli('tsx/cli', 'prisma/seed.ts');
  } finally {
    await prisma.$disconnect();
  }
}

prepare().catch(() => {
  console.error('Test database preparation failed. Check TEST_DATABASE_URL and the local PostgreSQL instance.');
  process.exitCode = 1;
});
