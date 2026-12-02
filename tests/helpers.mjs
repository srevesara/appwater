// ตัวช่วยสำหรับการทดสอบ: เปิด wrangler dev พร้อมฐานข้อมูล D1 ในเครื่องแยกเฉพาะชุดทดสอบ
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createServer } from 'node:net';

export const REG_CODE = 'test-registration-code';
const ROOT = new URL('..', import.meta.url).pathname;

function freePort() {
  return new Promise((resolve) => {
    const s = createServer();
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** TEST_WITH_R2=1 → ทดสอบโหมดเก็บรูปใน R2 (สร้าง wrangler.test-r2.toml ที่เปิดบล็อก R2) ไม่งั้นทดสอบโหมดเก็บรูปใน D1 */
function configArgs() {
  if (process.env.TEST_WITH_R2 !== '1') return [];
  const src = readFileSync(join(ROOT, 'wrangler.toml'), 'utf8')
    .replace('# [[r2_buckets]]', '[[r2_buckets]]')
    .replace('# binding = "PHOTOS"', 'binding = "PHOTOS"')
    .replace('# bucket_name = "choengthale-water-photos"', 'bucket_name = "choengthale-water-photos"');
  if (!src.includes('\n[[r2_buckets]]')) throw new Error('ไม่พบบล็อก R2 ใน wrangler.toml');
  writeFileSync(join(ROOT, 'wrangler.test-r2.toml'), src);
  return ['--config', 'wrangler.test-r2.toml'];
}

export async function startServer() {
  mkdirSync(join(ROOT, '.wrangler'), { recursive: true });
  const persist = mkdtempSync(join(ROOT, '.wrangler', 'test-'));
  const cfg = configArgs();
  execFileSync('npx', ['wrangler', 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist, ...cfg], {
    cwd: ROOT, stdio: 'pipe', env: { ...process.env, CI: '1' },
  });
  const port = await freePort();
  const proc = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--ip', '127.0.0.1', '--persist-to', persist, ...cfg,
    '--var', `REGISTRATION_CODE:${REG_CODE}`, '--show-interactive-dev-session=false'], {
    cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1' }, detached: true,
  });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; });
  proc.stderr.on('data', (d) => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 120; i++) {
    try {
      const r = await fetch(`${base}/api/health`);
      if (r.ok) break;
    } catch { /* ยังไม่พร้อม */ }
    if (proc.exitCode !== null) throw new Error('wrangler dev exited:\n' + log);
    await new Promise((r) => setTimeout(r, 500));
    if (i === 119) throw new Error('wrangler dev did not start:\n' + log);
  }
  return {
    base,
    persist,
    stop() {
      try { process.kill(-proc.pid, 'SIGTERM'); } catch { /* จบแล้ว */ }
    },
    log: () => log,
  };
}

/** ไคลเอนต์ HTTP เล็ก ๆ ที่จำคุกกี้เซสชันไว้ (จำลองเบราว์เซอร์หนึ่งเครื่อง) */
export function client(base) {
  let cookie = '';
  async function call(method, path, body, headers = {}) {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body !== undefined ? { 'content-type': 'application/json', origin: base } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    let data = null;
    try { data = await res.json(); } catch { /* ไม่มี body */ }
    return { status: res.status, data };
  }
  return {
    get: (p, h) => call('GET', p, undefined, h),
    post: (p, b, h) => call('POST', p, b, h),
    put: (p, b, h) => call('PUT', p, b, h),
    patch: (p, b, h) => call('PATCH', p, b, h),
    get cookie() { return cookie; },
  };
}

export async function registerUser(base, username, displayName, password = 'password-123') {
  const c = client(base);
  const r = await c.post('/api/auth/register', { username, display_name: displayName, password, code: REG_CODE });
  if (r.status !== 201) throw new Error(`register failed ${r.status} ${JSON.stringify(r.data)}`);
  return c;
}

export function todayTH() {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

export function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

let seq = 0;
export function cid() {
  return `test-${Date.now().toString(36)}-${(seq++).toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
