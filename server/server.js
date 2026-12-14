// BUILD 대학교 — 학교 대항전 서버 (Node 18+, 외부 패키지 없음)
//   실행:  node server/server.js        (기본 포트 8787)
//   옵션:  --lan(같은 와이파이 친구와 대결)  --reset(모든 점수·가입 기록 지우고 시작)
//          PORT=8787
//   사이트:  http://localhost:8787   (공부 타이머 · 내 기록 · 대항전 · 캠퍼스)
//   관리자 페이지: http://localhost:8787/admin  (비밀번호 ADMIN_PASSWORD, 기본 1234)
//            기록 저장: SUPABASE_URL + SUPABASE_SECRET_KEY (Supabase, 권장) 또는 DATA_DIR=(영구 디스크 경로)
//   조작 방지: TRUST_PROXY=1(프록시 뒤), REGISTER_LIMIT=20, DAY_CAP_HOURS=16, MIN_ACCOUNT_AGE_HOURS=0 (README 참고)
import './env.js'; //server/.env (시연용 설정) — 다른 모듈보다 먼저
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildLeague, ranked, userScore, SCHOOLS, DEPTS } from '../extension/lib/sim.js';
import { dateKey, kstMidnight, parseKey, weekStart, addDays } from '../extension/lib/util.js';
import { resolveSchool, norm } from '../extension/lib/schools.js';
import { openStore } from './store.js';
import { seedUsers, seedDay, dayPlan, isSeed } from './seed.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || (process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1');
const DATA_DIR = process.env.DATA_DIR || path.join(DIR, 'data');
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '1234';              //관리자 페이지 비밀번호
const TRUST_PROXY = process.env.TRUST_PROXY === '1'; // 프록시(호스팅) 뒤에서 돌 때만 x-forwarded-for를 믿음
const REGISTER_LIMIT = Number(process.env.REGISTER_LIMIT || 20); // IP 하나당 1시간에 가입 가능한 계정 수
const DAY_CAP = Number(process.env.DAY_CAP_HOURS || 16) * 3600; // 1인 하루 순공 상한 (사람이 실제로 할 수 있는 만큼)
// 가입 후 이 시간이 지난 계정만 학교 총점에 더함 (0이면 바로 반영). 계정을 잔뜩 만들어 학교 점수를 올리는 것을 막음.
// 대회 시연처럼 가입하자마자 학교 점수에 들어가야 할 때는 0으로 두고, 실제 운영 때 24 정도로 켬
const MIN_ACCOUNT_AGE = Number(process.env.MIN_ACCOUNT_AGE_HOURS || 0) * 3600 * 1000;
//개인정보 보관
const RETENTION_DAYS = Number(process.env.RETENTION_DAYS || 365);           //마지막 이용 후 이 기간이 지나면 계정·기록 자동 삭제
const EVENT_DAYS = 7;                                                       //실시간 소식(닉네임이 들어감) 보관 일수
const POLICY_VERSION = '2026-12-11';                                        //개인정보 처리방침 시행일 (바꾸면 privacy.html도 같이)
const PRIVACY_CONTACT = process.env.PRIVACY_CONTACT || '';                  //처리방침에 적을 문의처 (이메일 등)
const PRIVACY_OWNER = process.env.PRIVACY_OWNER || 'BUILD 대학교 운영자';    //개인정보 보호책임자 이름
//시드(가짜) 사용자
const SEED_USERS = Math.max(0, Math.min(5000, Number(process.env.SEED_USERS || 0))); //이만큼 만들어 랭킹을 채움 (0이면 있던 시드 계정도 지움)
const SEED_FROM = /^\d{4}-\d{2}-\d{2}$/.test(process.env.SEED_FROM || '') ? process.env.SEED_FROM : '2026-09-01'; //시드 기록 시작일 (가입일도 이날부터 흩어짐)
const SEED_ARCHIVE_V = 1;                                                    //시드 기록 만드는 방식이 바뀌면 올림 → Supabase 시드 기록을 다시 채움
const ROOT = path.join(DIR, '..');
const STATIC = [
  // [URL 접두어, 실제 폴더]  — 사이트는 확장 프로그램과 같은 라이브러리·스타일을 그대로 씀
  ['/app/', path.join(DIR, 'public', 'app')],
  ['/lib/', path.join(ROOT, 'extension', 'lib')],
  ['/styles/', path.join(ROOT, 'extension', 'styles')],
  ['/icons/', path.join(ROOT, 'extension', 'icons')],
  ['/assets/', path.join(ROOT, 'extension', 'assets')],
  ['/fonts/', path.join(ROOT, 'extension', 'fonts')],                  //글꼴 (직접 제공)                //캠퍼스 픽셀 아트
];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8' };

// ---------- 저장소 ----------
// SUPABASE_URL + SUPABASE_SECRET_KEY 가 있으면 Supabase, 없으면 DATA_DIR/db.json (server/store.js)
const own = (o, k) => typeof k === 'string' && Object.hasOwn(o, k);
const dict = (o = {}) => Object.assign(Object.create(null), o);
let store;
try {
  store = await openStore({ dataDir: DATA_DIR, reset: process.argv.includes('--reset') });
} catch (e) {
  console.error('\n  기록 저장소를 열지 못해서 서버를 시작하지 않아요:\n  ' + e.message + '\n');
  process.exit(1);
}
const db = store.db;
let dbVer = 0;                                                               //기록이 바뀔 때마다 올라감 (계산 결과 캐시용)
const save = () => { dbVer++; store.save(); };
// 로그인 토큰은 해시로만 보관 (DB가 새어 나가도 토큰으로 로그인할 수 없게). 예전 형식(토큰 그대로)은 읽을 때 바꿈
const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
for (const u of Object.values(db.users)) {
  if (u.token && !u.tokenHash) {
    u.tokenHash = hashToken(u.token);
    delete u.token;
    save();
  }
}

const clean = (s, n = 30) => String(s ?? '').replace(/[<>]/g, '').trim().slice(0, n);
const AUTO_APPROVE = 3; // 같은 학교를 3명이 요청하면 자동 승인

// ---------- 학교 확인 ----------
/** 목록에 있으면 공식 이름, 승인된 학교면 그 이름, 아니면 입력 그대로 */
function canonicalSchool(input) {
  const name = clean(input);
  const hit = resolveSchool(name);
  if (hit) return hit;
  const ap = Object.keys(db.schools.approved).find((n) => norm(n) === norm(name));
  return ap || name;
}
function schoolStatus(name) {
  if (resolveSchool(name) || db.schools.approved[name]) return 'ok';
  const rq = db.schools.requests[norm(name)];
  return rq?.status === 'rejected' ? 'rejected' : 'pending';
}
function requestSchool(name, userId) {
  if (schoolStatus(name) === 'ok') return;
  const k = norm(name);
  const rq = (db.schools.requests[k] ||= { name, users: [], ts: Date.now(), status: 'pending' });
  if (!rq.users.includes(userId)) rq.users.push(userId);
  if (rq.status === 'pending' && rq.users.length >= AUTO_APPROVE) approveSchool(k, '사용자 3명 요청');
}
function approveSchool(k, by) {
  const rq = db.schools.requests[k];
  if (!rq) return;
  rq.status = 'approved';
  db.schools.approved[rq.name] = { by, ts: Date.now() };
}

const STUDYING_TTL = 2.5 * 60 * 1000; // 2.5분 동안 소식 없으면 '공부 중'에서 빠짐

function realUsers(date, now) {
  const day = { ...(db.days[date] || {}), ...(date === dateKey(now) ? seedToday(now) : seedPast(date)) }; //시드 기록은 저장하지 않고 계산해서 합침
  return Object.entries(day)
    .filter(([id, d]) => !d.sample && db.users[id] && schoolStatus(db.users[id].school) === 'ok' && (db.config.seeds || !isSeed(id, db.users[id]))) //예시 기록은 대항전 점수에 넣지 않음 (자동 측정 시간만)
    .map(([id, d]) => {
      const u = db.users[id];
      const counts = now - (u.createdAt || 0) >= MIN_ACCOUNT_AGE; // false면 순위 목록에는 보이지만 학교 총점에는 안 들어감
      return { id, school: u.school, dept: u.dept, nickname: u.nickname, focusSec: d.focusSec, score: userScore(d.focusSec, d.combos), studying: d.studying && now - d.lastSeen < STUDYING_TTL, counts, ...(isSeed(id, u) ? { seed: true } : {}) };
    });
}

//uid: 그 사람이 탈퇴하면 소식도 함께 지우려고 남김 (화면에는 보내지 않음)
function pushEvent(date, school, text, uid) {
  (db.events[date] ||= []).unshift({ t: Date.now(), school, text, ...(uid ? { uid } : {}) });
  db.events[date].length = Math.min(db.events[date].length, 50);
}

/** 화면에 보낼 소식: 주인 ID는 빼고, 데모 데이터를 껐으면 시드 사용자 소식도 뺌 */
function shownEvents(date) {
  return (db.events[date] || []).filter((e) => db.config.seeds || !(e.uid && isSeed(e.uid, db.users[e.uid]))).map(({ uid, ...e }) => e);
}

function league(date, q = {}) {
  const now = Date.now();
  const u = own(db.users, q.userId) ? db.users[q.userId] : null;
  const school = u ? u.school : q.school && canonicalSchool(q.school);
  const status = school ? schoolStatus(school) : null;
  const lg = buildLeague({ date, now, demo: false, real: realUsers(date, now), school: status === 'ok' ? school : undefined, dept: u ? u.dept : q.dept, userId: q.userId, events: shownEvents(date) }); //소식 주인 ID는 화면에 보내지 않음
  return { ...lg, period: 'day', ends: kstMidnight(now) + 86400000, me: school ? { school, schoolStatus: status } : null };
}

//한 달 대항전: 이번 달(한국 시간) 1일부터 오늘까지 하루 점수를 더함
function monthDates(date) {
  const out = [];
  for (let t = parseKey(date.slice(0, 8) + '01').getTime(); dateKey(t) <= date; t += 86400000) out.push(dateKey(t));
  return out;
}
function leagueMonth(date, q = {}) {
  const now = Date.now();
  const today = dateKey(now);
  const u = own(db.users, q.userId) ? db.users[q.userId] : null;
  const school = u ? u.school : q.school && canonicalSchool(q.school);
  const status = school ? schoolStatus(school) : null;
  const key = `${date}|${Math.floor(now / 60000)}|${dbVer}`;
  let list = monthCache.get(key);
  if (!list) {                                                              //시드가 많아서 같은 1분 동안은 다시 더하지 않음
    monthCache.set(key, (list = monthSum(date, now, today)));
    if (monthCache.size > 6) monthCache.delete(monthCache.keys().next().value);
  }
  const lg = buildLeague({ date, now, demo: false, real: list.map((x) => ({ ...x })), school: status === 'ok' ? school : undefined, dept: u ? u.dept : q.dept, userId: q.userId, events: shownEvents(today) });

  const [y, m] = date.split('-').map(Number);
  const ends = parseKey(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, '0')}-01`).getTime();
  return { ...lg, demo: false, period: 'month', month: `${y}-${String(m).padStart(2, '0')}`, ends, me: school ? { school, schoolStatus: status } : null };
}
const monthCache = new Map();                                               //'날짜|분|버전' → 한 달 합계
/** 진짜 사용자 기록이 있는 가장 이른 달 */
function firstRealMonth() {
  let min = dateKey().slice(0, 7);
  for (const d of Object.keys(db.days)) if (d.slice(0, 7) < min) min = d.slice(0, 7);
  return min;
}
function monthSum(date, now, today) {
  const sum = new Map();                                                    //사용자 ID → 이번 달 합계
  for (const d of monthDates(date)) {
    for (const r of realUsers(d, now)) {
      let x = sum.get(r.id);
      if (!x) sum.set(r.id, (x = { ...r, focusSec: 0, score: 0, studying: false }));
      x.focusSec += r.focusSec;
      x.score += r.score;
      if (d === today) x.studying = r.studying;
    }
  }
  return [...sum.values()];
}

/** 순위가 오른 학교가 있으면 '부쉈다' 소식 */
function checkOvertakes(date) {
  const r = ranked(league(date).schools);
  const prev = db.ranks[date] || {};
  const realSchools = new Set(realUsers(date, Date.now()).map((u) => u.school));
  for (const s of r) {
    const before = prev[s.name];
    if (before && s.rank < before && realSchools.has(s.name)) {
      const beaten = r[s.rank]; // 바로 아래로 밀린 학교
      pushEvent(date, s.name, `${beaten ? beaten.name + '을(를) 제치고 ' : ''}${s.rank}위로 올라섰어요`);
    }
  }
  db.ranks = { [date]: Object.fromEntries(r.map((s) => [s.name, s.rank])) };
}

// ---------- HTTP ----------
function sendJSON(res, code, obj) {
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS',
  });
  res.end(JSON.stringify(obj));
}
function body(req) {
  return new Promise((resolve) => {
    let s = '';
    req.on('data', (c) => { s += c; if (s.length > 1e5) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(s || '{}')); } catch { resolve({}); } });
  });
}
function auth(b) {
  if (!own(db.users, b.userId) || typeof b.token !== 'string') return null;
  const u = db.users[b.userId];
  const a = Buffer.from(String(u.tokenHash)), t = Buffer.from(hashToken(b.token));
  if (a.length !== t.length || !crypto.timingSafeEqual(a, t)) return null;
  const today = dateKey();
  if (u.lastDay !== today) { u.lastDay = today; save(); }   //마지막 이용일 (하루 한 번만 기록, 자동 삭제 기준)
  return u;
}

//이름 + 비밀번호 로그인
const nameKey = (n) => String(n || '').normalize('NFC').replace(/\s+/g, '').toLowerCase(); //대소문자·띄어쓰기 무시
function findByName(name, exceptId) {
  const k = nameKey(name);
  if (!k) return null;
  for (const [id, u] of Object.entries(db.users)) if (id !== exceptId && nameKey(u.nickname) === k) return id;
  return null;
}
const PW_MIN = 4, PW_MAX = 32;                                              //비밀번호 길이 (숫자만도 됨)
const pwOk = (p) => typeof p === 'string' && p.length >= PW_MIN && p.length <= PW_MAX;
function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pw, salt, 32).toString('hex') };   //scrypt (느리게 만든 해시)
}
function checkPw(u, pw) {
  if (!u?.pw || typeof pw !== 'string') return false;
  const a = Buffer.from(u.pw.hash, 'hex'), b = Buffer.from(hashPw(pw, u.pw.salt).hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
/** 길이가 달라도 시간이 새지 않게 비교 (관리자 비밀번호) */
function safeEqual(a, b) {
  const h = (x) => crypto.createHash('sha256').update(String(x)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
}
/** 새 로그인 토큰을 발급. 이전 토큰은 바로 무효 → 가장 최근에 로그인한 기기만 쓸 수 있음 */
function newSession(u) {
  const token = crypto.randomBytes(18).toString('hex');
  u.tokenHash = hashToken(token);
  return token;
}
//비밀번호 틀린 횟수 제한 (숫자 4자리는 금방 다 시도해 볼 수 있으므로)
const LOGIN_FAILS = 5, LOGIN_LOCK = 5 * 60 * 1000;                           //이름 하나당 5번 틀리면 5분 잠금
const IP_FAILS = 30;                                                        //IP 하나당 1시간에 30번 틀리면 잠금
const fails = new Map();                                                    //'n:이름' | 'i:IP' → { n, first, until }
function locked(key, now = Date.now()) {
  const f = fails.get(key);
  return !!f && f.until > now;
}
function failed(key, limit, lockMs, now = Date.now()) {
  let f = fails.get(key);
  if (!f || now - f.first > 3600 * 1000) f = { n: 0, first: now, until: 0 };
  f.n += 1;
  if (f.n >= limit) { f.until = now + lockMs; f.n = 0; f.first = now; }
  fails.set(key, f);
}
setInterval(() => {
  const now = Date.now();
  for (const [k, f] of fails) if (f.until < now && now - f.first > 3600 * 1000) fails.delete(k);
}, 10 * 60 * 1000).unref();

//계정과 그 사람의 기록을 모두 지움 (탈퇴·자동 삭제 공용)
function removeUser(id) {
  delete db.users[id];
  for (const d of Object.values(db.days)) delete d[id];                     //하루 기록
  for (const [date, ev] of Object.entries(db.events)) db.events[date] = ev.filter((e) => e.uid !== id); //닉네임이 든 소식
  for (const rq of Object.values(db.schools.requests)) rq.users = rq.users.filter((x) => x !== id);     //학교 등록 요청자 목록
}

//시드 사용자 관리
//  계정(5000개)은 db.users에 두고 Supabase build_users에 저장.
//  하루 기록은 결정적으로 계산되므로 메모리 db.days에는 넣지 않고, 화면에 필요할 때 계산(seedToday·seedPast)함.
//  Supabase에는 보관용으로 따로 넣어 둠(seedArchive): 시작할 때 SEED_FROM~어제, 오늘 것은 10분마다, 자정에 어제 것 확정.
let seedIds = [];
let seedCache = { min: -1, data: {} };
let todayPlans = { date: '', plans: new Map() };                            //오늘 시드 공부 계획 (하루 한 번 계산)
/** 오늘 시드 사용자 기록 (1분 단위로 다시 계산) */
function seedToday(now = Date.now()) {
  if (!db.config.seeds) return {};                                          //관리자 페이지에서 데모 데이터를 껐으면 없음
  const min = Math.floor(now / 60000);
  if (seedCache.min !== min) {
    const date = dateKey(now), data = {};
    if (todayPlans.date !== date) todayPlans = { date, plans: new Map(seedIds.map((id) => [id, dayPlan(id, date)])) };
    for (const id of seedIds) {
      const pl = todayPlans.plans.get(id);
      const d = pl && seedDay(id, date, now, pl);
      if (d) data[id] = d;
    }
    seedCache = { min, data };
  }
  return seedCache.data;
}
/** 지난 날짜의 시드 기록 (가입 전 날짜는 없음). 순위 계산에 필요한 값만, 최근 70일치까지 기억 */
const pastCache = new Map();
function seedPast(date) {
  if (!db.config.seeds || !seedIds.length || date < SEED_FROM) return {};
  let hit = pastCache.get(date);
  if (!hit) {
    hit = {};
    const end = parseKey(date).getTime() + 86400000;
    for (const id of seedIds) {
      if ((db.users[id]?.createdAt || 0) >= end) continue;
      const d = seedDay(id, date);
      if (d) hit[id] = { focusSec: d.focusSec, combos: d.combos, studying: false, lastSeen: d.lastSeen };
    }
    pastCache.set(date, hit);
    if (pastCache.size > 70) pastCache.delete(pastCache.keys().next().value);
  }
  return hit;
}
/** 시작할 때: SEED_USERS 수에 맞게 계정을 만들거나 지움 (예전 방식으로 메모리에 들어온 시드 하루 기록은 뺌) */
function syncSeeds(now = Date.now()) {
  const want = new Map(SEED_USERS ? seedUsers(SEED_USERS, now, parseKey(SEED_FROM).getTime()).map((x) => [x.id, x.user]) : []);
  for (const [id, u] of Object.entries(db.users)) if (isSeed(id, u) && !want.has(id)) removeUser(id);
  for (const [id, u] of want) {
    const cur = db.users[id];
    if (!own(db.users, id)) db.users[id] = u;
    else if (cur.school !== u.school || cur.dept !== u.dept || cur.createdAt !== u.createdAt) Object.assign(cur, { school: u.school, dept: u.dept, createdAt: u.createdAt }); //분포·가입일을 바꾸면 따라감
  }
  for (const d of Object.values(db.days)) for (const id of Object.keys(d)) if (isSeed(id, db.users[id]) || id.startsWith('seed-')) delete d[id];
  seedIds = [...want.keys()];
  pastCache.clear();
  save();
}
/** 그날 시드 기록 전체 (Supabase 보관용 행: [날짜, ID, 기록]) */
function seedRows(date, until = Infinity) {
  const end = parseKey(date).getTime() + 86400000;
  const rows = [];
  for (const id of seedIds) {
    if ((db.users[id]?.createdAt || 0) >= end) continue;
    const d = seedDay(id, date, until);
    if (d) rows.push([date, id, until === Infinity ? { ...d, studying: false } : d]);
  }
  return rows;
}
//Supabase 보관 작업은 한 줄로 세워 차례로 (겹치지 않게)
let archiveQ = Promise.resolve();
const archiveJob = (fn) => (archiveQ = archiveQ.then(fn).catch((e) => console.error('  시드 기록 보관 실패:', e.message)));
const tick = () => new Promise((r) => setImmediate(r));                     //오래 걸리는 계산 중에도 요청을 받게 잠깐 양보
/** 시작할 때 한 번: Supabase에 SEED_FROM~어제 시드 기록을 채움 (이미 채운 날은 건너뜀) */
function fillArchive() {
  const ar = store.archive;
  if (!ar) return;
  archiveJob(async () => {
    await store.flush();                                                    //시드 계정부터 저장돼 있어야 기록을 넣을 수 있음
    const want = { v: SEED_ARCHIVE_V, n: seedIds.length, from: SEED_FROM };
    const meta = await ar.meta();
    const same = meta && meta.v === want.v && meta.n === want.n && meta.from === want.from;
    if (!same) { await ar.clear(dateKey()); await ar.setMeta({ ...want, upTo: '' }); }
    if (!seedIds.length) return;
    const yesterday = dateKey(Date.now() - 86400000);
    let date = same && meta.upTo ? dateKey(parseKey(meta.upTo).getTime() + 86400000 + 3600000) : SEED_FROM;
    let count = 0;
    while (date <= yesterday) {
      const rows = seedRows(date);
      for (let i = 0; i < rows.length; i += 2000) { await ar.put(rows.slice(i, i + 2000)); await tick(); }
      count += rows.length;
      await ar.setMeta({ ...want, upTo: date });
      date = dateKey(parseKey(date).getTime() + 86400000 + 3600000);
      await tick();
    }
    if (count) console.log(`  시드 기록 보관          ${count.toLocaleString()}개를 Supabase에 넣었어요`);
  });
}
/** 1분마다: 자정이 지나면 어제 시드 기록을 확정해 보관, 오늘 기록은 10분마다 보관, 가끔 시드 소식을 남김 */
let seedDate = dateKey();
let seedPrev = {};
let seedSavedMin = -Infinity;
const SEED_SAVE_MIN = 10;                                                   //오늘 시드 기록 보관 간격 (분)
function seedTick(now = Date.now()) {
  if (!seedIds.length || !db.config.seeds) return;
  const today = dateKey(now);
  if (today !== seedDate) {
    const y = seedDate;                                                     //어제 하루 전체로 확정
    if (store.archive) archiveJob(async () => { await store.flush(); await store.archive.put(seedRows(y)); const m = await store.archive.meta(); if (m && (!m.upTo || m.upTo < y)) await store.archive.setMeta({ ...m, upTo: y }); });
    seedDate = today;
    seedPrev = {};
  }
  const cur = seedToday(now);
  if (store.archive && now / 60000 - seedSavedMin >= SEED_SAVE_MIN) {
    seedSavedMin = now / 60000;
    const rows = Object.entries(cur).map(([id, d]) => [today, id, d]);
    archiveJob(async () => { await store.flush(); await store.archive.put(rows); }); //오늘 기록도 Supabase에 남김 (계정이 먼저 저장돼 있어야 함)
  }
  const first = !Object.keys(seedPrev).length;
  const p = 0.25 * Math.min(1, 500 / seedIds.length);                       //사람이 많아도 소식이 시드로 도배되지 않게
  for (const [id, d] of Object.entries(cur)) {
    const prev = seedPrev[id];
    const u = db.users[id];
    if (!first && u && Math.random() < p) {
      if (d.combos > (prev?.combos || 0)) pushEvent(today, u.school, `${u.nickname}님이 25분 집중 콤보 달성 · +5점`, id);
      else if (d.studying && !prev?.studying) pushEvent(today, u.school, `${u.nickname}님이 공부 모드를 켰어요`, id);
    }
  }
  seedPrev = cur;
  checkOvertakes(today);
  save();
}

//시연용 예시 기록: 전부 난수 (채울 때마다 다르게 나옴). 주 공부 시간·집중도·하루 배분·시간대·과목 모두 무작위
const SAMPLE_SUBJ = ['알고리즘', '자료구조', '컴퓨터구조', '확률과통계', '영어'];
function fillSample(id, weeks, now = Date.now()) {
  const r = Math.random;
  const today = dateKey(now);
  const start = addDays(weekStart(new Date(now)), -weeks * 7);
  let n = 0;
  for (let w = 0; w <= weeks; w++) {
    const wk = addDays(start, w * 7);
    const target = (18 + r() * 20) * 3600;                                   //주 18~38시간 (25시간이 만점, 이보다 적으면 F가 나와 건물이 안 지어짐)
    const rate = 0.3 + r() * 2.4;                                             //공부 1시간당 이탈 0.3~2.7회 (집중도 점수)
    const wt = Array.from({ length: 7 }, (_, i) => (r() < 0.14 ? 0 : (i >= 5 ? 0.6 : 1) * (0.08 + r() ** 2.2 * 2.4)));  //가끔 쉬는 날, 몰아서 하는 날·조금 하는 날이 섞이게
    const sum = wt.reduce((a, x) => a + x, 0) || 1;
    for (let i = 0; i < 7; i++) {
      const date = dateKey(addDays(wk, i));
      if (date >= today) break;
      if ((db.days[date] ||= dict())[id] || !wt[i]) continue;
      const focusSec = Math.min(10 * 3600, Math.round((wt[i] / sum) * target));
      if (focusSec < 600) continue;
      const hours = new Array(24).fill(0), dhours = new Array(24).fill(0);
      let left = focusSec;
      for (let h = 9 + Math.floor(r() * 4); left > 0 && h < 24; h += r() < 0.3 ? 2 : 1) { const x = Math.min(left, 1800 + Math.floor(r() * 1800)); hours[h] += x; left -= x; }
      if (left > 0) hours[23] += left;
      const distractions = Math.round((focusSec / 3600) * rate * (0.7 + r() * 0.6));
      for (let k = 0; k < distractions; k++) { const hs = hours.map((v, h) => (v ? h : -1)).filter((h) => h >= 0); dhours[hs[Math.floor(r() * hs.length)]]++; }
      const subj = {};
      let rest = focusSec;
      const picks = SAMPLE_SUBJ.filter(() => r() < 0.55).slice(0, 3);
      (picks.length ? picks : [SAMPLE_SUBJ[0]]).forEach((nm, k, arr) => { const v = k === arr.length - 1 ? rest : Math.floor(rest * (0.3 + r() * 0.4)); subj[nm] = v; rest -= v; });
      db.days[date][id] = { focusSec, awaySec: Math.round(focusSec * 0.05 * r()), distractions, combos: Math.floor((focusSec / 1500) * (0.5 + r() * 0.4)), studying: false, lastSeen: parseKey(date).getTime() + 22 * 3600000, hours, dhours, subj, via: 'web', sample: true };
      n++;
    }
  }
  return n;
}

//보관 기간이 지난 것 정리: 마지막 이용 후 RETENTION_DAYS 지난 계정, EVENT_DAYS 지난 소식
function sweep(now = Date.now()) {
  const cutoff = dateKey(now - RETENTION_DAYS * 86400000);
  let n = 0;
  for (const [id, u] of Object.entries(db.users)) {
    const last = u.lastDay || dateKey(u.createdAt || 0);
    if (isSeed(id, u)) continue;                                            //시드 계정은 SEED_USERS로만 관리
    if (last < cutoff) { removeUser(id); n++; }
  }
  const evCut = dateKey(now - EVENT_DAYS * 86400000);
  for (const date of Object.keys(db.events)) if (date < evCut) delete db.events[date];
  for (const date of Object.keys(db.days)) if (!Object.keys(db.days[date]).length) delete db.days[date];
  if (n) console.log(`  보관 기간(${RETENTION_DAYS}일)이 지난 계정 ${n}개를 지웠어요`);
  save();
}

// ---------- 가입 횟수 제한 (계정을 잔뜩 만들어 학교 점수를 올리는 것 방지) ----------
const joins = new Map(); // ip → [가입 시각…]
function joinAllowed(ip, now = Date.now()) {
  const recent = (joins.get(ip) || []).filter((t) => now - t < 3600 * 1000);
  if (recent.length >= REGISTER_LIMIT) {
    joins.set(ip, recent);
    return false;
  }
  recent.push(now);
  joins.set(ip, recent);
  return true;
}
// 1시간 넘게 가입이 없는 IP는 지워서 목록이 끝없이 커지지 않게 함
setInterval(() => {
  const now = Date.now();
  for (const [ip, ts] of joins) if (!ts.some((t) => now - t < 3600 * 1000)) joins.delete(ip);
}, 10 * 60 * 1000).unref();
function clientIp(req) {
  // x-forwarded-for의 앞쪽 값은 접속한 사람이 마음대로 적을 수 있음. 믿을 수 있는 건 프록시가 붙인 맨 마지막 값뿐
  const xff = TRUST_PROXY && req.headers['x-forwarded-for'];
  if (xff) {
    const last = String(xff).split(',').map((s) => s.trim()).filter(Boolean).at(-1);
    if (last) return last;
  }
  return req.socket.remoteAddress || '?';
}

// ---------- 기록 상한 ----------
// 늘어난 측정 시간은 '그 출처의 지난 보고 이후 실제로 흐른 시간'까지만 인정. 통신 지연을 감안한 여유(GRACE)는
// 요청마다 새로 생기지 않고 잔고처럼 쓰면 줄고, 흐른 시간의 10%씩만 다시 찬다.
// (예전에는 요청마다 +90초가 붙어서 1초에 한 번 보내면 1초에 91초씩 늘릴 수 있었음)
const GRACE = 90;

const routes = {
  'GET /api/health': () => ({ ok: true, users: Object.keys(db.users).length }),
  'GET /api/schools': () => ({ schools: SCHOOLS, depts: DEPTS }),

  'POST /api/register': (b, _q, req) => {
    const school = canonicalSchool(b.school), dept = clean(b.dept), nickname = clean(b.nickname, 12);
    if (!school || !nickname) return [400, { error: '학교와 닉네임이 필요해요' }];
    if (b.agree !== true || b.age14 !== true) return [400, { error: 'consent', message: '개인정보 처리방침 동의와 만 14세 이상 확인이 필요해요' }];
    if (!pwOk(b.password)) return [400, { error: 'password', message: `비밀번호는 ${PW_MIN}~${PW_MAX}자로 정해 주세요` }];
    if (findByName(nickname)) return [409, { error: 'name_taken', message: '이미 쓰고 있는 이름이에요' }];
    if (!joinAllowed(clientIp(req))) return [429, { error: '가입 요청이 너무 많아요. 잠시 뒤에 다시 해 주세요' }]; //형식이 맞는 요청만 횟수에 셈
    const userId = crypto.randomUUID();
    db.users[userId] = { school, dept, nickname, pw: hashPw(b.password), createdAt: Date.now(), lastDay: dateKey(), consent: { policy: POLICY_VERSION, terms: b.terms === true, age14: true, at: Date.now() } };
    const token = newSession(db.users[userId]);
    requestSchool(school, userId);
    save();
    return { userId, token, school, schoolStatus: schoolStatus(school) };
  },

  //이름 + 비밀번호로 로그인 → 새 토큰 (다른 기기에 있던 로그인은 끊김)
  'POST /api/login': (b, _q, req) => {
    const ip = 'i:' + clientIp(req), nk = 'n:' + nameKey(b.nickname);
    if (locked(ip) || locked(nk)) return [429, { error: 'locked', message: '비밀번호를 여러 번 틀려서 잠시 잠갔어요. 5분 뒤에 다시 해 주세요' }];
    const id = findByName(b.nickname);
    const u = id && db.users[id];
    if (!u || isSeed(id, u) || !checkPw(u, b.password)) {
      failed(nk, LOGIN_FAILS, LOGIN_LOCK);
      failed(ip, IP_FAILS, 3600 * 1000);
      return [401, { error: 'login', message: '이름 또는 비밀번호가 맞지 않아요' }];
    }
    fails.delete(nk);
    const token = newSession(u);
    u.lastDay = dateKey();
    save();
    return { userId: id, token, school: u.school, dept: u.dept, nickname: u.nickname, schoolStatus: schoolStatus(u.school) };
  },

  //로그아웃: 이 토큰을 무효로
  'POST /api/logout': (b) => {
    const u = auth(b);
    if (!u) return { ok: true };
    u.tokenHash = hashToken(crypto.randomBytes(18).toString('hex'));
    save();
    return { ok: true };
  },

  'POST /api/password': (b) => {
    const u = auth(b);
    if (!u) return [401, { error: 'auth' }];
    if (u.pw && !checkPw(u, b.current)) return [403, { error: 'password', message: '지금 비밀번호가 맞지 않아요' }];
    if (!pwOk(b.password)) return [400, { error: 'password', message: `비밀번호는 ${PW_MIN}~${PW_MAX}자로 정해 주세요` }];
    u.pw = hashPw(b.password);
    save();
    return { ok: true };
  },

  'POST /api/profile': (b) => {
    const u = auth(b);
    if (!u) return [401, { error: 'auth' }];
    if (b.nickname && findByName(clean(b.nickname, 12), b.userId)) return [409, { error: 'name_taken', message: '이미 쓰고 있는 이름이에요' }];
    if (b.school) u.school = canonicalSchool(b.school);
    requestSchool(u.school, b.userId);
    if ('dept' in b) u.dept = clean(b.dept);
    u.nickname = clean(b.nickname, 12) || u.nickname;
    save();
    return { ok: true, school: u.school, schoolStatus: schoolStatus(u.school) };
  },

  'POST /api/delete': (b) => {
    if (!auth(b)) return [401, { error: 'auth' }];
    removeUser(b.userId);
    save();
    return { ok: true };
  },

  'POST /api/heartbeat': (b) => {
    const u = auth(b);
    if (!u) return [401, { error: 'auth' }];
    const now = Date.now();
    const date = dateKey(now);
    if (b.date !== date) return { ok: true, ignored: 'date' }; // 지난 날짜는 받지 않음
    const day = (db.days[date] ||= dict());
    // 오늘 첫 보고면 (한국 시간) 자정 이후 흐른 시간까지 인정 (서버가 꺼져 있던 동안의 공부도 반영)
    // 단, 가입하기 전 시간은 인정하지 않음
    const start = Math.max(kstMidnight(now), u.createdAt || 0);
    const old = day[b.userId];
    const prev = old || { focusSec: 0, awaySec: 0, combos: 0, distractions: 0, lastSeen: start, studying: false };
    const num = (x) => Math.max(0, Number(x) || 0);
    const via = b.via === 'ext' ? 'ext' : 'web';
    // 기록은 측정한 곳(확장 프로그램 / 사이트)별로 따로 둠. 예전 형식(출처 구분 없음)은 그때의 출처 하나로 옮김.
    // 출처마다: 측정한 총시간(gross) = 순공 + 자리 비움으로 뺀 시간(away). 둘 다 줄어들지 않는 값이라 상한을 걸 수 있고,
    // 순공 = 총시간 − 뺀 시간 이라서 자리 비움을 나중에 알아채고 뺀 시간도 서버 기록에서 빠짐.
    const src = old?.src
      ? { ...old.src }
      : old ? { [old.via || 'web']: { gross: old.focusSec + (old.awaySec || 0), away: old.awaySec || 0, lastSeen: old.lastSeen, grace: old.grace ?? GRACE } } : {};
    const s0 = src[via] || { gross: 0, away: 0, lastSeen: start, grace: GRACE };
    const elapsed = Math.max(0, now - s0.lastSeen) / 1000;
    const want = Math.min(num(b.focusSec), DAY_CAP) + num(b.awaySec) - s0.gross;
    const inc = Math.max(0, Math.min(want, elapsed + s0.grace));
    const grace = Math.min(GRACE, s0.grace - Math.max(0, inc - elapsed) + elapsed * 0.1);
    const gross = s0.gross + inc;
    src[via] = { gross, away: Math.min(gross, Math.max(s0.away, num(b.awaySec))), lastSeen: now, grace };
    // 오늘 순공 = 출처 중 순공이 가장 큰 쪽. 두 곳이 같은 시간을 재도 더하지 않고, 한쪽에서 뺀 시간이 다른 쪽 기록을 깎지도 않음
    let best = null;
    for (const x of Object.values(src)) {
      const net = Math.min(DAY_CAP, x.gross - x.away);
      if (!best || net > best.net) best = { net, away: x.away };
    }
    const focusSec = best.net, awaySec = best.away;
    // 콤보는 순공으로 가능한 개수까지만 (자리 비움으로 순공이 줄면 그 시간에 쌓인 콤보도 빠짐)
    const combos = Math.min(Math.floor(focusSec / 1500), Math.max(prev.combos, num(b.combos)));
    // 소식은 오늘 최고 콤보 수를 넘을 때만 (자리 비움으로 줄었다가 다시 채운 콤보는 다시 알리지 않음)
    const topCombos = Math.max(prev.topCombos ?? prev.combos, combos);
    if (combos > (prev.topCombos ?? prev.combos)) pushEvent(date, u.school, `${u.nickname}님이 25분 집중 콤보 달성 · +${(combos - (prev.topCombos ?? prev.combos)) * 5}점`, b.userId);
    if (b.studying && !prev.studying) pushEvent(date, u.school, `${u.nickname}님이 공부 모드를 켰어요`, b.userId);
    // 시간대별 순공 (0~23시, 초). 합이 순공보다 크면 비율로 줄임
    let hours = Array.isArray(b.hours) && b.hours.length === 24 ? b.hours.map((x) => Math.max(0, Number(x) || 0)) : prev.hours;
    if (hours) {
      const sum = hours.reduce((a, x) => a + x, 0);
      if (sum > focusSec + 60) hours = hours.map((x) => (x * focusSec) / sum);
      hours = hours.map((x) => Math.round(x));
    }
    const distractions = Math.max(0, Math.min(999, Number(b.distractions) || 0));
    //시간대별 이탈 횟수: 0 이상 정수 24칸, 합이 하루 이탈 횟수를 넘으면 받지 않음
    let dhours = prev.dhours;
    if (Array.isArray(b.dhours) && b.dhours.length === 24) {
      const x = b.dhours.map((v) => Math.max(0, Math.floor(Number(v) || 0)));
      if (x.reduce((a, v) => a + v, 0) <= distractions) dhours = x;
    }
    //과목별 공부 시간 (사이트에서 고른 과목): 과목 12개·이름 20자까지, 합이 그날 공부 시간을 넘으면 받지 않음
    let subj = prev.subj;
    if (b.subj && typeof b.subj === 'object' && !Array.isArray(b.subj)) {
      const ent = Object.entries(b.subj).slice(0, 12).map(([k, v]) => [String(k).slice(0, 20), Math.max(0, Math.floor(Number(v) || 0))]).filter(([k, v]) => k.trim() && v > 0);
      if (ent.reduce((a, [, v]) => a + v, 0) <= focusSec + 60) subj = Object.fromEntries(ent);
    }
    day[b.userId] = { focusSec, awaySec, combos, topCombos, distractions, studying: !!b.studying, lastSeen: now, hours, ...(dhours ? { dhours } : {}), ...(subj ? { subj } : {}), via, src };
    checkOvertakes(date);
    save();
    return { ok: true, score: userScore(focusSec, combos) };
  },

  // ----- 내 계정 (사이트 '내 기록'용) -----
  //오늘 할 일 체크리스트 저장 (30개·글자 60자까지)
  'POST /api/todos': (b) => {
    const u = auth(b);
    if (!u) return [401, { error: 'auth' }];
    if (!Array.isArray(b.todos)) return [400, { error: 'bad' }];
    u.todos = b.todos.slice(0, 30).map((t) => ({
      id: clean(t?.id, 24), text: clean(t?.text, 60), done: !!t?.done,
      ...(t?.done && /^\d{4}-\d{2}-\d{2}$/.test(t?.doneDate) ? { doneDate: t.doneDate } : {}),
    })).filter((t) => t.id && t.text);
    u.todosAt = Math.min(Date.now(), Number(b.at) || Date.now());
    save();
    return { ok: true };
  },
  //D-day (3개까지). 최신으로 바꾼 쪽이 이김
  'POST /api/ddays': (b) => {
    const u = auth(b);
    if (!u) return [401, { error: 'auth' }];
    if (!Array.isArray(b.ddays)) return [400, { error: 'bad' }];
    u.ddays = b.ddays.slice(0, 3).map((x) => ({ name: clean(x?.name, 12) || '시험', date: /^\d{4}-\d{2}-\d{2}$/.test(x?.date) ? x.date : '' })).filter((x) => x.date);
    u.ddaysAt = Math.min(Date.now(), Number(b.at) || Date.now());
    save();
    return { ok: true };
  },
  //공부 달력 일정 (시험·과제 등). 최신으로 바꾼 쪽이 이김
  'POST /api/plans': (b) => {
    const u = auth(b);
    if (!u) return [401, { error: 'auth' }];
    if (!Array.isArray(b.plans)) return [400, { error: 'bad' }];
    const day = (v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(parseKey(v).getTime());
    u.plans = b.plans.slice(0, 60).map((x) => {
      const date = day(x?.date) ? x.date : dateKey();
      const end = day(x?.end) && x.end > date && x.end <= dateKey(parseKey(date).getTime() + 93 * 86400000) ? x.end : null; //여러 날 일정 (최대 약 3달)
      return {
        id: clean(x?.id, 20) || Math.random().toString(36).slice(2, 10),
        date,
        ...(end ? { end } : {}),
        title: clean(x?.title, 20) || '일정',
        kind: ['exam', 'task', 'etc'].includes(x?.kind) ? x.kind : 'etc',
      };
    });
    u.plansAt = Math.min(Date.now(), Number(b.at) || Date.now());
    save();
    return { ok: true };
  },
  //과목별 공부 시간 저장 (사이트에서 고른 과목). 그날 기록이 있어야 하고, 합이 그날 공부 시간을 넘으면 그 안으로 줄임
  'POST /api/subjects': (b) => {
    const u = auth(b);
    if (!u) return [401, { error: 'auth' }];
    const date = String(b.date || '');
    const d = db.days[date]?.[b.userId];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !d) return [400, { error: 'no_day' }];
    if (!b.subj || typeof b.subj !== 'object' || Array.isArray(b.subj)) return [400, { error: 'bad' }];
    let ent = Object.entries(b.subj).slice(0, 12).map(([k, v]) => [clean(k, 20), Math.max(0, Math.floor(Number(v) || 0))]).filter(([k, v]) => k && v > 0);
    const sum = ent.reduce((a, [, v]) => a + v, 0);
    if (sum > d.focusSec) ent = ent.map(([k, v]) => [k, Math.floor((v * d.focusSec) / sum)]);  //서버가 인정한 공부 시간을 넘지 않게 줄임
    d.subj = Object.fromEntries(ent);
    save();
    return { ok: true };
  },
  'POST /api/me': (b) => {
    const u = auth(b);
    if (!u) return [401, { error: 'auth' }];
    const days = {};
    for (const [date, d] of Object.entries(db.days)) {
      const x = d[b.userId];
      if (x) days[date] = { focusSec: x.focusSec, awaySec: x.awaySec || 0, distractions: x.distractions || 0, combos: x.combos || 0, hours: x.hours || new Array(24).fill(0), dhours: x.dhours, subj: x.subj, via: x.via };
    }
    return { profile: { userId: b.userId, school: u.school, dept: u.dept, nickname: u.nickname, schoolStatus: schoolStatus(u.school), hasPassword: !!u.pw }, days, todos: u.todos || [], todosAt: u.todosAt || 0, plans: u.plans || [], plansAt: u.plansAt || 0, ddays: u.ddays || [], ddaysAt: u.ddaysAt || 0 };
  },

  // ----- 학교 등록 요청 관리 (이 PC에서만) -----
  'GET /api/admin/config': () => ({ seeds: db.config.seeds, seedUsers: seedIds.length, outsideStudy: !!db.config.outsideStudy }),
  'POST /api/admin/config': (b) => {
    if (typeof b.seeds === 'boolean') { db.config.seeds = b.seeds; seedCache = { min: -1, data: {} }; save(); }
    if (typeof b.outsideStudy === 'boolean') { db.config.outsideStudy = b.outsideStudy; save(); } //크롬 밖 프로그램(클로드 앱 등) 시간도 공부로 인정할지
    return { seeds: db.config.seeds, seedUsers: seedIds.length, outsideStudy: !!db.config.outsideStudy };
  },
  'GET /api/admin/requests': () => ({
    requests: Object.entries(db.schools.requests).map(([key, r]) => ({ key, name: r.name, count: r.users.length, status: r.status, into: r.into, ts: r.ts })).sort((a, b) => b.ts - a.ts),
    approved: Object.keys(db.schools.approved),
  }),
  //시연용: 진짜 계정 하나에 지난 몇 주 예시 기록을 채움 (오늘은 건드리지 않고, 이미 있는 날도 그대로 둠). sample 표시가 붙어 지울 수 있음
  'POST /api/admin/sample-history': (b) => {
    const id = findByName(clean(b.nickname, 12));
    if (!id || isSeed(id, db.users[id])) return [404, { error: '그 이름의 가입자를 찾지 못했어요' }];
    const weeks = Math.max(1, Math.min(14, Math.floor(Number(b.weeks) || 10)));
    const n = fillSample(id, weeks);
    save();
    return { ok: true, days: n };
  },
  'POST /api/admin/sample-clear': (b) => {
    const id = findByName(clean(b.nickname, 12));
    if (!id) return [404, { error: '그 이름의 가입자를 찾지 못했어요' }];
    let n = 0;
    for (const d of Object.values(db.days)) if (d[id]?.sample) { delete d[id]; n++; }
    save();
    return { ok: true, days: n };
  },
  'POST /api/admin/approve': (b) => { approveSchool(b.key, '관리자'); save(); return { ok: true }; },
  'POST /api/admin/reject': (b) => { const r = db.schools.requests[b.key]; if (r) r.status = 'rejected'; save(); return { ok: true }; },
  'POST /api/admin/merge': (b) => {
    const r = db.schools.requests[b.key];
    const into = resolveSchool(b.into) || (db.schools.approved[b.into] ? b.into : null);
    if (!r || !into) return [400, { error: '합칠 학교를 목록에서 찾지 못했어요' }];
    for (const id of r.users) if (db.users[id]) db.users[id].school = into;
    r.status = 'merged';
    r.into = into;
    save();
    return { ok: true, into };
  },

  'GET /api/league': (_, q) => {
    const d = q.get('date');
    const date = d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : dateKey();
    const o = { school: q.get('school') || undefined, dept: q.get('dept') || undefined, userId: q.get('userId') || undefined };
    const lg = q.get('period') === 'month' ? leagueMonth(date, o) : league(date, o);
    return { ...lg, outsideStudy: !!db.config.outsideStudy, seeds: !!(db.config.seeds && seedIds.length), firstMonth: db.config.seeds && seedIds.length ? SEED_FROM.slice(0, 7) : firstRealMonth() }; //데모 사용자가 섞여 있는지 · 볼 수 있는 가장 이른 달
  },
};

function serveFile(res, file) {
  fs.readFile(file, (err, buf) => {
    if (err) return sendJSON(res, 404, { error: 'not found' });
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': path.extname(file) === '.woff2' ? 'public, max-age=31536000, immutable' : 'no-cache' }); //글꼴 파일은 바뀌지 않으니 오래 캐시
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  //보안 헤더: 다른 사이트가 이 사이트를 틀(iframe)에 넣어 속이는 것 막기, 파일 종류 추측 막기
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('content-security-policy', "frame-ancestors 'none'");
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'same-origin');
  if (TRUST_PROXY) res.setHeader('strict-transport-security', 'max-age=15552000'); //배포(HTTPS)에서만
  if (req.method === 'OPTIONS') return sendJSON(res, 204, {});
  let admin = false;
  if (url.pathname.startsWith('/api/admin')) {
    const ak = 'a:' + clientIp(req);                                        //관리자 비밀번호: IP 하나당 10번 틀리면 10분 잠금
    if (locked(ak)) return sendJSON(res, 429, { error: '여러 번 틀려서 10분 동안 잠갔어요' });
    admin = typeof req.headers['x-admin-key'] === 'string' && safeEqual(req.headers['x-admin-key'], ADMIN_PASSWORD);
    if (!admin) { failed(ak, 10, 10 * 60 * 1000); return sendJSON(res, 403, { error: '비밀번호가 맞지 않아요' }); }
  }
  const fn = routes[`${req.method} ${url.pathname}`];
  if (fn) {
    try {
      const b = req.method === 'POST' ? await body(req) : {};
      const out = fn(b, url.searchParams, req);
      return Array.isArray(out) ? sendJSON(res, out[0], out[1]) : sendJSON(res, 200, out);
    } catch (e) {
      console.error(e);
      return sendJSON(res, 500, { error: String(e) });
    }
  }
  if (req.method === 'GET' && url.pathname === '/admin') {                 //페이지는 누구나 열 수 있고, 안에서 비밀번호를 물어봄
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(fs.readFileSync(path.join(DIR, 'public', 'admin.html')));
  }
  //개인정보 처리방침 · 이용약관
  if (req.method === 'GET' && (url.pathname === '/privacy' || url.pathname === '/terms')) {
    const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const html = fs.readFileSync(path.join(DIR, 'public', url.pathname.slice(1) + '.html'), 'utf8')
      .replaceAll('{{CONTACT}}', PRIVACY_CONTACT ? esc(PRIVACY_CONTACT) : '(운영자가 아직 문의처를 등록하지 않았어요)')
      .replaceAll('{{OWNER}}', esc(PRIVACY_OWNER))
      .replaceAll('{{RETENTION}}', String(RETENTION_DAYS))
      .replaceAll('{{EVENT_DAYS}}', String(EVENT_DAYS))
      .replaceAll('{{VERSION}}', POLICY_VERSION);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    return res.end(html);
  }

  // 사이트
  if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/index.html')) {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
    return res.end(fs.readFileSync(path.join(DIR, 'public', 'index.html')));
  }
  if (req.method === 'GET' && url.pathname === '/favicon.ico') { res.setHeader('content-type', 'image/png'); return fs.readFile(path.join(ROOT, 'extension', 'icons', 'icon32.png'), (e, buf) => (e ? sendJSON(res, 404, { error: 'not found' }) : res.end(buf))); } //브라우저가 저절로 찾는 아이콘
  if (req.method === 'GET' && url.pathname === '/og.png') return serveFile(res, path.join(DIR, 'public', 'og.png')); //링크 공유 미리보기 그림
  if (req.method === 'GET' && url.pathname === '/theme.js') return serveFile(res, path.join(ROOT, 'extension', 'theme.js'));
  if (req.method === 'GET') {
    for (const [prefix, dir] of STATIC) {
      if (!url.pathname.startsWith(prefix)) continue;
      let rel;
      try { rel = decodeURIComponent(url.pathname.slice(prefix.length)); } catch { break; } //잘못된 주소(%가 깨진 것)로 서버가 꺼지지 않게
      const file = path.normalize(path.join(dir, rel));
      if (!file.startsWith(dir + path.sep)) break; // 폴더 밖 접근 차단
      return serveFile(res, file);
    }
  }
  sendJSON(res, 404, { error: 'not found' });
});

syncSeeds();
seedTick();                                                                 //시작하자마자 오늘 시드 기록도 보관
fillArchive();                                                              //지난 시드 기록 보관 (뒤에서 천천히)
sweep();
setInterval(sweep, 6 * 3600 * 1000).unref();                               //6시간마다 보관 기간 정리
setInterval(seedTick, 60 * 1000).unref();                                   //1분마다 시드 기록·소식

server.listen(PORT, HOST, () => {
  const url = process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`; //Render에서는 배포 주소를 보여 줌
  console.log(`\n  BUILD 대학교 사이트       ${url}`);
  console.log(`  관리자 페이지           ${url}/admin`);
  console.log(`  기록 저장소             ${store.name}`);
  console.log('');
});
