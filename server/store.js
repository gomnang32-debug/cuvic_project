// 기록 저장소 — 서버는 기록 전체를 메모리(db)에 두고 계산하고, 바뀐 부분만 저장소에 옮겨 적는다.
//   SUPABASE_URL + SUPABASE_SECRET_KEY 가 있으면 Supabase(Postgres)에 저장 → 서버가 재시작·재배포돼도 기록 유지
//   없으면 DATA_DIR/db.json 파일에 저장 (내 PC 실행·테스트용)
//
// db 모양 (server.js와 같음)
//   users:   { [userId]: { tokenHash, school, dept, nickname, ranking, createdAt } }
//   days:    { [date]: { [userId]: 하루 기록 } }
//   events:  { [date]: [소식…] }
//   ranks:   { [date]: { [학교]: 순위 } }
//   schools: { approved: {…}, requests: {…} }
//
// Supabase 테이블 (supabase/schema.sql)
//   build_users(id, data)        — 사용자 1명 = 1행
//   build_days(date, user_id, data) — 사용자 하루 기록 1개 = 1행
//   build_meta(key, value)       — 'schools', 'ranks', 'config', 'events:YYYY-MM-DD'
import fs from 'node:fs';
import path from 'node:path';

const dict = (o = {}) => Object.assign(Object.create(null), o);
export const emptyDb = () => ({ users: dict(), days: dict(), events: dict(), ranks: dict(), schools: { approved: dict(), requests: dict() }, config: { seeds: true } });

/** 읽어 온 기록을 프로토타입 없는 객체로 정리 ('__proto__' 같은 키로 Object.prototype을 못 건드리게) */
function normalize(raw) {
  const db = { ...emptyDb(), ...raw };
  for (const k of ['users', 'days', 'events', 'ranks']) db[k] = dict(db[k]);
  for (const k of Object.keys(db.days)) db.days[k] = dict(db.days[k]);
  db.schools = { approved: dict(db.schools?.approved), requests: dict(db.schools?.requests) };
  db.config = { seeds: true, ...(db.config || {}) };                     //관리자 설정 (데모 데이터 켜기/끄기)
  return db;
}

// ---------- JSON 파일 ----------
function fileStore(file) {
  return {
    name: `파일 (${file})`,
    async load({ reset }) {
      if (reset) return emptyDb();
      try {
        return normalize(JSON.parse(fs.readFileSync(file, 'utf8')));
      } catch {
        return emptyDb();
      }
    },
    async flush(db) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(db));
      fs.renameSync(tmp, file); // 쓰다가 꺼져도 db.json이 반쯤 쓰인 채로 남지 않게
    },
  };
}

// ---------- Supabase (PostgREST) ----------
function supabaseStore(url, key) {
  const base = url.replace(/\/$/, '') + '/rest/v1/';
  // 새 형식 키(sb_secret_…)는 apikey 헤더로만, 예전 service_role 키(JWT)는 Authorization에도 넣음
  const headers = { apikey: key, 'content-type': 'application/json' };
  if (!key.startsWith('sb_')) headers.authorization = 'Bearer ' + key;

  async function call(method, p, body, extra = {}) {
    const r = await fetch(base + p, { method, headers: { ...headers, ...extra }, body: body === undefined ? undefined : JSON.stringify(body) });
    if (!r.ok) throw new Error(`Supabase ${method} ${p.split('?')[0]} → ${r.status} ${(await r.text()).slice(0, 300)}`);
    return r.status === 204 || method !== 'GET' ? null : r.json();
  }
  /** 표 전체 읽기 (한 번에 1000행까지만 주므로 나눠서) */
  async function all(table, cols, order, filter = '') {
    const out = [];
    for (let from = 0; ; from += 1000) {
      const rows = await call('GET', `${table}?select=${cols}&order=${order}&limit=1000&offset=${from}${filter}`);
      out.push(...rows);
      if (rows.length < 1000) return out;
    }
  }
  const q = (v) => `"${String(v).replace(/["\\]/g, '\\$&')}"`; // in.(…) 안에 넣을 값
  async function upsert(table, onConflict, rows) {
    for (let i = 0; i < rows.length; i += 1000)
      await call('POST', `${table}?on_conflict=${onConflict}`, rows.slice(i, i + 1000), { prefer: 'resolution=merge-duplicates,return=minimal' });
  }

  // 마지막으로 저장한 내용 (행 → JSON 문자열). 이것과 달라진 행만 올리고, 사라진 행은 지운다
  let saved = new Map();
  const snapshot = (db) => {
    const m = new Map();
    for (const [id, u] of Object.entries(db.users)) m.set('u|' + id, JSON.stringify(u));
    for (const [date, d] of Object.entries(db.days)) for (const [id, x] of Object.entries(d)) m.set(`d|${date}|${id}`, JSON.stringify(x));
    m.set('m|schools', JSON.stringify(db.schools));
    m.set('m|ranks', JSON.stringify(db.ranks));
    m.set('m|config', JSON.stringify(db.config));
    for (const [date, ev] of Object.entries(db.events)) m.set('m|events:' + date, JSON.stringify(ev));
    return m;
  };

  return {
    name: `Supabase (${new URL(url).host})`,
    async load({ reset }) {
      if (reset) {
        // --reset: 표를 비움 (내 PC에서 실수로 운영 DB를 지우지 않게 RESET_SUPABASE=1 일 때만)
        if (process.env.RESET_SUPABASE !== '1') throw new Error('Supabase 기록을 지우려면 RESET_SUPABASE=1 도 같이 주세요');
        await call('DELETE', 'build_days?date=neq.__none__');
        await call('DELETE', 'build_users?id=neq.__none__');
        await call('DELETE', 'build_meta?key=neq.__none__');
        saved = new Map();
        return emptyDb();
      }
      const [users, days, meta] = await Promise.all([
        all('build_users', 'id,data', 'id'),
        all('build_days', 'date,user_id,data', 'date,user_id', '&user_id=not.like.seed-*'), //시드 기록은 메모리에 올리지 않음 (archive 참고)
        all('build_meta', 'key,value', 'key'),
      ]);
      const raw = { users: {}, days: {}, events: {}, ranks: {}, schools: undefined, config: undefined };
      for (const r of users) raw.users[r.id] = r.data;
      for (const r of days) (raw.days[r.date] ||= {})[r.user_id] = r.data;
      for (const r of meta) {
        if (r.key === 'schools') raw.schools = r.value;
        else if (r.key === 'ranks') raw.ranks = r.value || {};
        else if (r.key === 'config') raw.config = r.value || {};
        else if (r.key.startsWith('events:')) raw.events[r.key.slice(7)] = r.value || [];
      }
      const db = normalize(raw);
      saved = snapshot(db);
      return db;
    },
    async flush(db) {
      const now = snapshot(db);
      const up = { u: [], d: [], m: [] };
      const at = new Date().toISOString();
      for (const [k, v] of now) {
        if (saved.get(k) === v) continue;
        const [kind, a, b] = k.split('|');
        if (kind === 'u') up.u.push({ id: a, data: JSON.parse(v), updated_at: at });
        else if (kind === 'd') up.d.push({ date: a, user_id: b, data: JSON.parse(v), updated_at: at });
        else up.m.push({ key: a, value: JSON.parse(v), updated_at: at });
      }
      const gone = { u: [], d: new Map(), m: [] };
      for (const k of saved.keys()) {
        if (now.has(k)) continue;
        const [kind, a, b] = k.split('|');
        if (kind === 'u') gone.u.push(a);
        else if (kind === 'd') (gone.d.get(b) || gone.d.set(b, []).get(b)).push(a);
        else gone.m.push(a);
      }
      await upsert('build_users', 'id', up.u);
      await upsert('build_days', 'date,user_id', up.d);
      await upsert('build_meta', 'key', up.m);
      for (const [id, dates] of gone.d) await call('DELETE', `build_days?user_id=eq.${encodeURIComponent(id)}&date=in.(${dates.map(q).join(',')})`);
      if (gone.u.length) await call('DELETE', `build_users?id=in.(${gone.u.map(q).join(',')})`);
      if (gone.m.length) await call('DELETE', `build_meta?key=in.(${gone.m.map(q).join(',')})`);
      saved = now; // 전부 성공했을 때만 '저장됨'으로 기록 → 실패하면 다음번에 다시 시도
    },
    //시드(가짜) 사용자 지난 기록 보관함: 메모리 db와 따로, Supabase build_days에 바로 넣고 빼기만 함
    archive: {
      async meta() { return (await call('GET', 'build_meta?select=value&key=eq.seedArchive'))[0]?.value || null; },
      async setMeta(value) { await upsert('build_meta', 'key', [{ key: 'seedArchive', value, updated_at: new Date().toISOString() }]); },
      async clear(before) { await call('DELETE', `build_days?user_id=like.seed-*&date=lt.${encodeURIComponent(before)}`); }, //before 날짜 전 것만 (오늘 것은 따로 올림)
      async put(rows) {
        const at = new Date().toISOString();
        await upsert('build_days', 'date,user_id', rows.map(([date, user_id, data]) => ({ date, user_id, data, updated_at: at })));
      },
    },
  };
}

/**
 * 저장소를 열고 기록을 읽어 옴.
 * 돌려주는 save()는 바뀐 걸 잠깐 모아서 저장하고, 실패하면 10초 뒤 다시 시도한다.
 * 서버가 꺼질 때(SIGTERM·SIGINT, Ctrl+C 포함) 남은 변경을 마저 저장하고 끝낸다.
 */
export async function openStore({ dataDir, reset = false, env = process.env, log = console }) {
  //Supabase 주소만 있고 비밀 키가 비어 있으면 조용히 파일에 저장하지 않고 멈춤 (가입해도 Supabase에 안 보이는 문제 방지)
  if (env.SUPABASE_URL && !env.SUPABASE_SECRET_KEY) {
    throw new Error('SUPABASE_URL은 있는데 SUPABASE_SECRET_KEY가 비어 있어요. server/.env 의 SUPABASE_SECRET_KEY= 뒤에 Supabase › Project Settings › API Keys 의 secret 키를 붙여 넣으세요. (파일에 저장하려면 SUPABASE_URL 줄을 지우세요)');
  }  //공개 키(publishable)를 넣으면 읽기는 빈 결과로 되고 쓰기만 RLS에 막혀서 '기록 저장 실패'가 계속 뜸 → 시작할 때 막음
  if (env.SUPABASE_SECRET_KEY && /^sb_publishable_/.test(env.SUPABASE_SECRET_KEY)) {
    throw new Error('SUPABASE_SECRET_KEY에 공개 키(sb_publishable_...)가 들어 있어요. Supabase › Project Settings › API Keys 의 "Secret keys" 칸에 있는 sb_secret_... 키를 넣어 주세요.');
  }

  const backend = env.SUPABASE_URL && env.SUPABASE_SECRET_KEY
    ? supabaseStore(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY)
    : fileStore(path.join(dataDir, 'db.json'));

  // 처음 읽기가 실패한 채로 빈 기록으로 시작하면 랭킹이 통째로 비어 보이므로, 몇 번 다시 시도하고 안 되면 서버를 끔
  let db;
  for (let i = 1; ; i++) {
    try {
      db = await backend.load({ reset });
      break;
    } catch (e) {
      // 키가 틀렸거나(401·403) 표가 없으면(404) 다시 해도 소용없으니 바로 멈춤
      if (i >= 5 || /RESET_SUPABASE| → (401|403|404) /.test(e.message)) throw e;
      log.error(`  기록을 읽지 못했어요 (${i}/5): ${e.message}`);
      await new Promise((r) => setTimeout(r, 2000 * i));
    }
  }

  let timer = null, running = null, again = false;
  async function flushNow() {
    clearTimeout(timer);
    timer = null;
    if (running) { again = true; return running; } // 저장 중이면 끝난 뒤 한 번 더
    running = (async () => {
      try {
        await backend.flush(db);
      } catch (e) {
        log.error('  기록 저장 실패 — 10초 뒤 다시 시도:', e.message);
        timer ||= setTimeout(flushNow, 10_000);
      } finally {
        running = null;
      }
      if (again) { again = false; await flushNow(); }
    })();
    return running;
  }
  const save = () => { timer ||= setTimeout(flushNow, 1000); };

  let closing = false;
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.once(sig, async () => {
      if (closing) return;
      closing = true;
      await flushNow();
      if (running) await running;
      process.exit(0);
    });
  }
  return { db, save, flush: flushNow, name: backend.name, archive: backend.archive || null }; //archive: Supabase일 때만
}
