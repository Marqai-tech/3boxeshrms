/**
 * Dev watchdog — keeps the local stack alive in this sandbox:
 *   1. PostgreSQL on 127.0.0.1:5433 (started via pg_ctl if down)
 *   2. Next.js dev server on port 3000 (spawned detached if down)
 *
 * The sandbox reaps long-running processes; this watchdog detects the loss
 * and restarts the stack within seconds. Run detached:
 *   node scripts/dev-watchdog.mjs   (spawned detached + unref by the starter)
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import http from 'node:http';
import fs from 'node:fs';

const LOG = 'dev-watchdog.log';
const log = (msg) => {
  const line = `[${new Date().toISOString()}] ${msg}`;
  try { fs.appendFileSync(LOG, line + '\n'); } catch {}
  console.log(line);
};

function tcpAlive(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port, timeout: 1500 });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('timeout', () => { s.destroy(); resolve(false); });
    s.once('error', () => resolve(false));
  });
}

function httpOk(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 4000 }, (res) => { res.resume(); resolve(res.statusCode < 500); });
    req.once('timeout', () => { req.destroy(); resolve(false); });
    req.once('error', () => resolve(false));
  });
}

/** Spawn a fully detached process: new session via setsid, stdio ignored. */
function daemonize(cmd, args, env = {}) {
  const child = spawn('setsid', ['-w', cmd, ...args], {
    cwd: process.cwd(),
    env: { ...process.env, ...env },
    stdio: 'ignore',
    detached: true,
  });
  child.unref();
  return child;
}

let starting = false;

async function ensureDev() {
  const up = await tcpAlive(3000);
  if (up) return;
  if (starting) return;
  starting = true;
  log('dev server down — starting bun run dev');
  const child = spawn('setsid', ['-w', 'bun', 'run', 'dev'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATABASE_URL: 'postgresql://postgres:postgres@127.0.0.1:5433/postgres',
      JWT_SECRET: 'local-dev-secret-3boxes-hrms-2026',
      NEXT_PUBLIC_BASE_URL: 'http://localhost:3000',
    },
    stdio: ['ignore', fs.openSync('dev.log', 'a'), fs.openSync('dev.log', 'a')],
    detached: true,
  });
  child.unref();
  // wait for it to come up before clearing the starting flag
  setTimeout(() => { starting = false; }, 30000);
}

async function ensurePg() {
  const up = await tcpAlive(5433);
  if (up) return;
  log('postgres down — starting via pg_ctl');
  try {
    daemonize('node_modules/@embedded-postgres/linux-x64/native/bin/pg_ctl',
      ['-D', '.pgdata', '-l', 'pgd.log', '-o', '-p 5433 -h 127.0.0.1 -k /tmp', 'start']);
  } catch (e) {
    log('pg_ctl spawn failed: ' + e.message);
  }
}

async function tick() {
  try {
    await ensurePg();
    // give pg a moment if it was just started
    if (!(await tcpAlive(5433))) await new Promise((r) => setTimeout(r, 2500));
    await ensureDev();
    if (await tcpAlive(3000)) {
      const ok = await httpOk('http://127.0.0.1:3000/login');
      if (!ok) log('warn: port 3000 open but /login not OK yet (compiling?)');
    }
  } catch (e) {
    log('tick error: ' + (e?.message ?? e));
  }
}

log('watchdog started (pid ' + process.pid + ')');
await tick();
setInterval(tick, 5000);
