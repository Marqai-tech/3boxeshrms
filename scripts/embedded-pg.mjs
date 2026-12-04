/**
 * Local development PostgreSQL — starts an embedded Postgres on 127.0.0.1:5433
 * for the local dev database (matches LOCAL_TEST_DATABASE_URL in .env.example).
 *
 * Run:  bun scripts/embedded-pg.mjs   (keeps running; data dir: .pgdata/)
 */
import EmbeddedPostgres from 'embedded-postgres';

const pg = new EmbeddedPostgres({
  databaseDir: '.pgdata',
  user: 'postgres',
  password: 'postgres',
  port: 5433,
  persistent: true,
});

async function main() {
  try {
    await pg.initialise();
    console.log('[pg] initialised .pgdata');
  } catch (e) {
    console.log('[pg] initialise skipped:', e?.message ?? e);
  }
  await pg.start();
  console.log('[pg] started on 127.0.0.1:5433');
  try {
    await pg.createDatabase('postgres');
    console.log('[pg] database "postgres" created');
  } catch (e) {
    console.log('[pg] database "postgres" already exists');
  }
  // keep the process alive so the server keeps running
  setInterval(() => {}, 1 << 30);
}

main().catch((e) => {
  console.error('[pg] failed:', e);
  process.exit(1);
});
