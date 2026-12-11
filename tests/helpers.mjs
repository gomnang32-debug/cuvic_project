// 테스트 공용 도우미: 임시 폴더에 기록을 저장하는 BUILD 서버를 빈 포트로 띄우고 끈다.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { dateKey } from '../extension/lib/util.js';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const EXT_DIR = path.join(ROOT, 'extension');

/** 비어 있는 포트 하나 고르기 */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 서버 실행. 실제 기록(server/data/db.json)은 건드리지 않도록 임시 폴더(DATA_DIR)를 쓴다.
 * @param {{port?: number, env?: Record<string,string>}} opts
 */
export async function startServer({ port, env = {} } = {}) {
  port ||= await freePort();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-test-'));
  const proc = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], {
    env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR: dataDir, BUILD_NO_DOTENV: '1', ...env }, //테스트는 server/.env(실제 DB 키)를 읽지 않음
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try {
      const r = await fetch(url + '/api/health');
      if (r.ok) break;
    } catch {}
    if (i === 49) throw new Error('서버가 뜨지 않았어요\n' + log);
    await sleep(100);
  }
  return {
    url,
    port,
    dataDir,
    log: () => log,
    async stop() {
      proc.kill(); // SIGTERM: 서버는 남은 기록을 저장한 뒤 꺼짐
      await new Promise((r) => proc.once('exit', r));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

export async function api(base, p, body, key = p.startsWith('/api/admin') ? '1234' : undefined) {
  const headers = { 'content-type': 'application/json', ...(key !== undefined ? { 'x-admin-key': key } : {}) };   //관리자 API는 기본 비밀번호로
  const r = await fetch(base + p, body ? { method: 'POST', headers, body: JSON.stringify(body) } : { headers });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

/** 서버와 같은 방식(한국 시간)으로 오늘 날짜 키 */
export const todayKey = (d = new Date()) => dateKey(d);

/**
 * Supabase REST(PostgREST)를 흉내 내는 가짜 서버 — server/store.js가 쓰는 만큼만:
 *   GET  /rest/v1/<표>?select=&order=&limit=&offset=
 *   POST /rest/v1/<표>?on_conflict=a,b   (Prefer: resolution=merge-duplicates)
 *   DELETE /rest/v1/<표>?col=eq.x | col=in.("a","b") | col=neq.x | col=like.a* | col=not.like.a*
 * 비밀 키(apikey)가 맞지 않으면 401
 */
export async function startFakeSupabase({ key = 'sb_secret_test' } = {}) {
  const http = await import('node:http');
  const tables = { build_users: new Map(), build_days: new Map(), build_meta: new Map() };
  const pk = { build_users: ['id'], build_days: ['date', 'user_id'], build_meta: ['key'] };
  const calls = [];
  const parseIn = (v) => [...v.slice(4, -1).matchAll(/"((?:[^"\\]|\\.)*)"|([^,]+)/g)].map((m) => (m[1] !== undefined ? m[1].replace(/\\(.)/g, '$1') : m[2]));
  const match = (row, params) => {
    for (const [col, cond] of params) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict'].includes(col)) continue;
      const v = String(row[col]);
      if (cond.startsWith('eq.') && v !== cond.slice(3)) return false;
      if (cond.startsWith('neq.') && v === cond.slice(4)) return false;
      if (cond.startsWith('in.(') && !parseIn(cond).includes(v)) return false;
      const like = (pat) => new RegExp('^' + pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*') + '$').test(v);
      if (cond.startsWith('like.') && !like(cond.slice(5))) return false;
      if (cond.startsWith('not.like.') && like(cond.slice(9))) return false;
      if (cond.startsWith('lt.') && !(v < cond.slice(3))) return false;
    }
    return true;
  };
  const srv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://x');
      const table = u.pathname.replace('/rest/v1/', '');
      calls.push(`${req.method} ${table}`);
      if (req.headers.apikey !== key) return res.writeHead(401).end('{"message":"Invalid API key"}');
      const t = tables[table];
      if (!t) return res.writeHead(404).end('{}');
      const params = [...u.searchParams];
      if (req.method === 'GET') {
        const cols = (u.searchParams.get('order') || '').split(',');
        let rows = [...t.values()].filter((r) => match(r, params));
        rows.sort((a, b) => { for (const c of cols) { if (a[c] < b[c]) return -1; if (a[c] > b[c]) return 1; } return 0; });
        const off = Number(u.searchParams.get('offset') || 0), lim = Math.min(1000, Number(u.searchParams.get('limit') || 1000));
        rows = rows.slice(off, off + lim);
        return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(rows));
      }
      if (req.method === 'POST') {
        for (const row of JSON.parse(body)) {
          if (table === 'build_days' && !tables.build_users.has(row.user_id)) return res.writeHead(409).end('{"message":"foreign key"}');
          t.set(pk[table].map((c) => row[c]).join('|'), row);
        }
        return res.writeHead(201).end();
      }
      if (req.method === 'DELETE') {
        for (const [k, r] of t) if (match(r, params)) t.delete(k);
        if (table === 'build_users') for (const [k, r] of tables.build_days) if (!tables.build_users.has(r.user_id)) tables.build_days.delete(k);
        return res.writeHead(204).end();
      }
      res.writeHead(405).end();
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, key, tables, calls, stop: () => new Promise((r) => srv.close(r)) };
}
