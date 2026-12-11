// BUILD 대학교 사이트 — 공부 타이머 · 내 기록 · 대항전 · 캠퍼스 · 설정
// 확장 프로그램 없이도 동작: 이 탭을 보고 있는 동안만 순공으로 잼.
// 확장 프로그램이 있으면 같은 계정으로 자동 연결되고, 다른 탭의 공부도 자동 판별해서 잼.
import { createDash, VIEW_TITLES } from '/lib/dash-core.js';
import { resolveSchool, searchSchools, ALL_SCHOOLS } from '/lib/schools.js';
import { DEPTS, ranked, userScore } from '/lib/sim.js';
import { dateKey, pad, hms, dur, fmtNum, hourOf, ymd, clock, parseKey } from '/lib/util.js';
import { weekReport, defaultSemesterStart, TARGET_HOURS } from '/lib/grade.js';
import { mergeToday, deduct, gross } from '/lib/daysync.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} },
};
const K = { account: 'build-account', settings: 'build-web-settings', days: 'build-web-days', timer: 'build-timer', todos: 'build-todos', subj: 'build-subjects', plans: 'build-plans', ddays: 'build-ddays' };
const COMBO = 1500;
const AWAY_COUNT = 30; // 30초 넘게 비우면 이탈 1회
const GOAL_HOURS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12];                    //하루 목표 고르기 (공부하기·설정 화면 같은 목록)
const emptyDay = () => ({ focusSec: 0, awaySec: 0, hours: new Array(24).fill(0), dhours: new Array(24).fill(0), distractions: 0, combos: 0 });

let account = LS.get(K.account, null);
//계정마다 따로 두는 것: 기록·타이머·할 일·일정·과목·D-day (같은 브라우저에서 다른 계정으로 로그인해도 섞이지 않게)
const OWN = ['days', 'timer', 'todos', 'subj', 'plans', 'ddays'];
const ownerOf = (a) => (a ? a.userId : 'guest');
const own = (k) => `${K[k]}:${ownerOf(account)}`;                         //예: build-todos:<userId> / build-todos:guest
(function migrateShared() {                                               //예전 버전: 계정 구분 없이 저장한 것을 지금 주인에게 옮김
  for (const k of OWN) {
    for (const suf of ['', '-at']) {
      const old = K[k] && LS.get(K[k] + suf, undefined);
      if (old === undefined) continue;
      if (LS.get(own(k) + suf, undefined) === undefined) LS.set(own(k) + suf, old);
      LS.del(K[k] + suf);
    }
  }
})();
let settings = { goalMin: 240, checkMin: 60, semesterStart: defaultSemesterStart(), ...LS.get(K.settings, {}) };
if (!settings.v) { settings.checkMin = 60; settings.v = 2; LS.set(K.settings, settings); }  //예전 기본값(25분)으로 저장된 브라우저도 1시간으로
let localDays = LS.get(own('days'), {});
let serverDays = {};
let LG = null;                                                           //하루 리그
let LGM = null;                                                          //한 달 리그
let ext = { present: false, status: null, at: 0 };
let timer = { running: false, comboSec: 0, ...LS.get(own('timer'), {}), lastTs: Date.now(), lastInput: Date.now(), awaySince: null, checking: false, recent: [] };

// ---------- 공통 ----------
function toast(t, ms = 2400) {
  const el = $('#toast');
  el.textContent = t;
  el.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => el.classList.remove('show'), ms);
}
async function api(path, body) {
  const r = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { status: r.status });
  return j;
}
function modal(html) {
  const m = $('#modal');
  if (!html) { m.hidden = true; m.innerHTML = ''; return null; }
  m.innerHTML = `<div class="card">${html}</div>`;
  m.hidden = false;
  return m;
}
function saveAccount(a) {
  const changed = ownerOf(account) !== ownerOf(a);
  account = a; a ? LS.set(K.account, a) : LS.del(K.account);
  if (changed) loadOwn();                                                 //다른 계정(또는 게스트)으로 바뀌면 그 계정의 기록으로
  if (a) postExt('hello', { account });
}  //로그아웃 땐 확장 프로그램에 계정을 다시 달라고 하지 않음
/** 지금 계정(또는 게스트)의 기록·할 일·일정·과목·D-day를 다시 읽음 */
function loadOwn() {
  localDays = LS.get(own('days'), {});
  if (moveGuestTo.just) { moveGuestTo.just = false; saveTimer(); }       //가입: 게스트 때 돌던 타이머를 그대로 이어 감
  else timer = { ...timer, running: false, comboSec: 0, base: undefined, ...LS.get(own('timer'), {}), running: false };
  subj = { list: [], current: '', log: {}, ...LS.get(own('subj'), {}) };
  todos = LS.get(own('todos'), []).filter((t) => !t.done || t.doneDate === dateKey());
  todosAt = LS.get(own('todos') + '-at', 0);
  plans = LS.get(own('plans'), []);
  plansAt = LS.get(own('plans') + '-at', 0);
  dday = LS.get(own('ddays'), []);
  ddayAt = LS.get(own('ddays') + '-at', 0);
}
/** 게스트로 쓰던 것을 막 가입한 계정으로 옮김 (가입할 때만) */
function moveGuestTo(a) {
  for (const k of OWN) for (const suf of ['', '-at']) {
    const v = LS.get(`${K[k]}:guest${suf}`, undefined);
    if (v === undefined) continue;
    LS.set(`${K[k]}:${a.userId}${suf}`, v);
    LS.del(`${K[k]}:guest${suf}`);
  }
  moveGuestTo.just = true;
}  //로그아웃 땐 확장 프로그램에 계정을 다시 달라고 하지 않음
function saveSettings() { LS.set(K.settings, settings); }
const saveDays = () => { LS.set(own('days'), localDays); LS.set(own('subj'), subj); };

//과목별 공부 시간: 고른 과목에 공부 시간을 더함 (log: 날짜 → 과목 → 초)
let subj = { list: [], current: '', log: {}, ...LS.get(own('subj'), {}) };
function addSubj(date, sec) {
  if (!subj.current || !(sec > 0)) return;
  const d = (subj.log[date] ||= {});
  d[subj.current] = (d[subj.current] || 0) + sec;
}
function takeSubj(date, sec) {                                             //자리 비움으로 뺀 시간은 과목에서도 뺌
  const d = subj.log[date];
  if (!d || !subj.current || !d[subj.current]) return;
  d[subj.current] = Math.max(0, d[subj.current] - sec);
}
let extSeen = { date: '', sec: 0 };                                       //확장 프로그램 모드: 지난번 본 오늘 공부 시간
const saveTimer = () => LS.set(own('timer'), { running: timer.running, comboSec: timer.comboSec, base: timer.base });

// ---------- 확장 프로그램 연결 ----------
function postExt(type, data = {}) { window.postMessage({ source: 'build-site', type, ...data }, location.origin); }
const badAccounts = new Set();                                            //확장 프로그램이 줬지만 서버가 거절한 계정
const extLinked = () => !!account && ext.present && ext.status?.profile?.userId === account?.userId && Date.now() - ext.at < 8000;
window.addEventListener('message', (e) => {
  if (e.source !== window || e.data?.source !== 'build-ext') return;
  const m = e.data;
  if (m.type === 'status') {
    const was = extLinked();
    ext = { present: true, status: m.data, at: Date.now() };
    //확장 프로그램이 잰 만큼을 지금 고른 과목에 더함
    const t = m.data?.today, k = dateKey();
    if (t && extLinked()) {
      const dlt = (t.focusSec || 0) - extSeen.sec;
      if (extSeen.date === k && dlt > 0 && dlt < 600) addSubj(k, dlt);
      extSeen = { date: k, sec: t.focusSec || 0 };
    }
    // 확장 프로그램이 재기 시작하면 웹 타이머는 내려놓음 (두 곳에서 같이 재지 않게)
    if (extLinked() && timer.running) {
      timer.running = false; timer.awaySince = null; saveTimer();
      // 지금까지 웹에서 잰 기록이 서버에 들어간 뒤에 확장 프로그램을 켜야, 확장 프로그램이 그 값부터 이어서 잼
      const handOff = m.data.state === 'off';
      sendBeat(false).finally(() => { if (handOff) postExt('toggle', { on: true }); });
    }
    if (was !== extLinked()) render();
  } else if (m.type === 'account' && m.account && !account) {
    //확장 프로그램이 준 계정이 지금도 쓸 수 있는지 먼저 확인 (지운 계정·다른 곳에서 로그인해 끊긴 계정이면 받지 않고 확장 프로그램도 끊음)
    const a = m.account;
    if (badAccounts.has(a.userId)) return;
    api('/api/me', { userId: a.userId, token: a.token }).then(() => {
      if (account) return;
      saveAccount(a);
      toast('확장 프로그램 계정으로 연결했어요');
      boot();
    }).catch((err) => {
      if (err.status !== 401) return;
      badAccounts.add(a.userId);
      postExt('unlink', { userId: a.userId });
    });
  } else if (m.type === 'linked') {
    toast('확장 프로그램과 연결됐어요. 이제 다른 탭의 공부도 자동으로 재요');
  }
});

// ---------- 기록 ----------
function today() {
  const k = dateKey();
  return (localDays[k] ||= emptyDay());
}
function allDays() {
  const out = {};
  for (const src of [serverDays, localDays]) {
    // 순공은 자리 비움으로 줄 수 있으므로, 어느 쪽이 최신인지는 총시간(순공 + 뺀 시간)으로 비교
    for (const [k, d] of Object.entries(src)) if (!out[k] || gross(d) > gross(out[k])) out[k] = d;
  }
  if (extLinked()) {
    const k = dateKey();
    const t = ext.status.today;
    const base = out[k] || emptyDay();
    if (gross(t) >= gross(base)) out[k] = { ...base, focusSec: t.focusSec, awaySec: t.awaySec || 0, combos: t.combos, distractions: t.distractions };
  }
  return out;
}
const isActive = () => document.visibilityState === 'visible' && document.hasFocus();
function stateNow() {
  if (extLinked()) return ext.status.state;
  if (!timer.running) return 'off';
  if (timer.checking) return 'away';
  return isActive() ? 'study' : 'outside';
}
function comboNow() { return extLinked() ? ext.status.comboSec || 0 : timer.comboSec; }

function credit(dt, now) {
  const d = today();
  const h = hourOf(now);
  d.focusSec += dt;
  d.hours[h] += dt;
  addSubj(dateKey(now), dt);
  // 자리 확인에 답이 없을 때 마지막 입력 이후 더한 시간을 되돌리려고 최근 기록을 남김
  timer.recent.push([now, dt, h, dateKey(now)]);
  timer.comboSec += dt;
  if (timer.comboSec >= COMBO) {
    timer.comboSec -= COMBO;
    d.combos += 1;
    toast('25분 집중 콤보! 우리 학교 점수 +5');
  }
  if (!d.goalShown && d.focusSec >= settings.goalMin * 60) {
    d.goalShown = true;
    toast(`오늘 목표 ${dur(settings.goalMin * 60)} 달성!`, 4000);
  }
}
function leaveTab(now = Date.now()) {
  if (timer.running && !timer.awaySince && !extLinked()) timer.awaySince = now;
}
function backToTab(now = Date.now()) {
  if (!timer.awaySince) return;
  const away = (now - timer.awaySince) / 1000;
  timer.awaySince = null;
  if (away >= AWAY_COUNT) {
    today().distractions += 1;
    (today().dhours ||= new Array(24).fill(0))[hourOf(now - away * 1000)] += 1; //벗어난 시각의 시간대
    timer.comboSec = 0;
    toast(`${dur(away) === '0분' ? Math.round(away) + '초' : dur(away)} 동안 이 탭을 벗어났어요 · 그 시간은 빠졌어요`, 3500);
  }
  timer.lastInput = now;
}

function loop() {
  const now = Date.now();
  if (timer.running && !extLinked()) {
    const dt = Math.min(5, Math.max(0, (now - timer.lastTs) / 1000));
    if (settings.checkMin > 0 && !timer.checking && (now - timer.lastInput) / 60000 >= settings.checkMin) openCheck();  //0이면 자리 확인 끔
    if (isActive() && !timer.checking) {
      if (timer.awaySince) backToTab(now);
      else credit(dt, now);
    } else if (!timer.checking) leaveTab(now); // 자리 확인 중에는 시간만 멈추고 이탈로 세지 않음
  }
  timer.lastTs = now;
  const keep = ((settings.checkMin || 60) + 6) * 60 * 1000; // 자리 확인 간격 + 답 기다림(5분)보다 조금 길게
  if (timer.recent.length && now - timer.recent[0][0] > keep) timer.recent = timer.recent.filter((x) => now - x[0] < keep);
  if (view === 'study') updateStudy();
  else if (dash) { dash.tick(); if (view === 'battle') updateMini(); }
}

// 자리 확인: 입력이 오래 없으면 물어봄 (책으로 공부 중이면 '계속')
function openCheck() {
  timer.checking = true;
  const m = modal(`<h2>아직 공부 중인가요?</h2><p>${settings.checkMin < 60 ? settings.checkMin + '분' : settings.checkMin / 60 + '시간'} 동안 이 화면에 입력이 없었어요.<br>책이나 노트로 공부 중이었다면 계속을 눌러 주세요. 답이 없으면 5분 뒤 멈춰요.</p><button class="btn go" id="chkYes">계속 공부하기</button><button class="btn line" id="chkNo">여기서 멈추기</button>`);
  const close = (keep, noAnswer) => {
    clearTimeout(openCheck.t);
    if (noAnswer) undoSinceLastInput();
    timer.checking = false;
    timer.awaySince = null; // 질문 창이 떠 있던 시간은 탭 이탈이 아님 (답한 뒤 '이탈 1회'로 세지 않게)
    timer.lastInput = Date.now();
    timer.lastTs = Date.now();
    modal(null);
    if (!keep) stop();
    render();
  };
  $('#chkYes', m).onclick = () => close(true);
  $('#chkNo', m).onclick = () => close(false);
  openCheck.t = setTimeout(() => close(false, true), 5 * 60 * 1000);
}
/** 답이 없으면 자리에 없던 것: 마지막 입력 이후 더한 순공을 빼서 '뺀 시간'으로 옮김 (서버 기록에서도 빠짐) */
function undoSinceLastInput() {
  let back = 0;
  for (const [t, sec, h, k] of timer.recent) {
    const part = Math.min(sec, Math.max(0, (t - timer.lastInput) / 1000));
    if (part > 0 && localDays[k]) { const got = deduct(localDays[k], part, h); takeSubj(k, got); back += got; }
  }
  timer.recent = [];
  timer.comboSec = 0;
  saveDays();
  if (back >= 60) toast(`자리에 없던 ${dur(back)}은 공부 시간에서 뺐어요`, 4000);
}

const markInput = () => { timer.lastInput = Date.now(); };
['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach((ev) => window.addEventListener(ev, markInput, { passive: true }));
let lastMove = 0;
window.addEventListener('pointermove', () => { const n = Date.now(); if (n - lastMove > 2000) { lastMove = n; markInput(); } }, { passive: true });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { leaveTab(); heartbeat(); saveDays(); }
  else { backToTab(); heartbeat(); }
});
window.addEventListener('blur', () => leaveTab());
window.addEventListener('focus', () => backToTab());
window.addEventListener('pagehide', () => {
  saveDays();
  saveTimer();
  if (account && !extLinked()) navigator.sendBeacon?.('/api/heartbeat', JSON.stringify(hbBody(false)));
});

/** 서버에 있는 오늘 기록의 총시간(순공 + 뺀 시간)이 더 크면 그 값부터 이어서 잼 (확장 프로그램·다른 기기에서 잰 시간이 사라지지 않게) */
function baseline() {
  if (mergeToday(today(), serverDays[dateKey()])) saveDays();
}

function start() {
  if (extLinked()) return postExt('toggle', { on: true });
  baseline();
  loadMe().then(() => { if (timer.running) baseline(); });
  timer.running = true;
  timer.lastTs = Date.now();
  timer.lastInput = Date.now();
  timer.awaySince = null;
  saveTimer();
  heartbeat();
  render();
}
function stop() {
  if (extLinked()) return postExt('toggle', { on: false });
  timer.running = false;
  timer.awaySince = null;
  saveTimer();
  saveDays();
  heartbeat();
  render();
}

// ---------- 서버 ----------
function hbBody(studying) {
  const d = today();
  return { userId: account.userId, token: account.token, date: dateKey(), focusSec: Math.floor(d.focusSec), awaySec: Math.floor(d.awaySec || 0), combos: d.combos, distractions: d.distractions, hours: d.hours.map(Math.round), dhours: d.dhours, studying, via: 'web' };
}
let subjSent = '';
async function sendSubj() {
  if (!account) return;
  const date = dateKey(), body = subj.log[date];
  if (!body) return;
  const sig = date + JSON.stringify(body);
  if (sig === subjSent) return;
  try { await api('/api/subjects', { userId: account.userId, token: account.token, date, subj: Object.fromEntries(Object.entries(body).map(([k, v]) => [k, Math.floor(v)])) }); subjSent = sig; } catch {}
}
async function sendBeat(studying) {
  if (!account) return;
  try { await api('/api/heartbeat', hbBody(studying)); } catch (e) { if (e.status === 401) logout(true); }
}
function heartbeat() {
  if (!account || extLinked()) return;
  return sendBeat(timer.running && isActive() && !timer.checking);
}
async function loadMe() {
  if (!account) return;
  try {
    const r = await api('/api/me', { userId: account.userId, token: account.token });
    serverDays = r.days || {};
    //할 일: 서버 쪽이 더 최근에 바뀌었으면 받아옴, 이 브라우저가 더 최근이면 올림
    if (Array.isArray(r.todos) && (r.todosAt || 0) > todosAt) {
      todos = r.todos; todosAt = r.todosAt; LS.set(own('todos'), todos); LS.set(own('todos') + '-at', todosAt);
      if (view === 'study') renderTodos();
    } else if (todosAt > (r.todosAt || 0)) sendTodos();
    //달력 일정도 같은 방식
    if (Array.isArray(r.plans) && (r.plansAt || 0) > plansAt) {
      plans = r.plans; plansAt = r.plansAt; LS.set(own('plans'), plans); LS.set(own('plans') + '-at', plansAt);
    } else if (plansAt > (r.plansAt || 0)) sendPlans();
    //D-day도 같은 방식
    if (Array.isArray(r.ddays) && (r.ddaysAt || 0) > ddayAt) {
      dday = r.ddays; ddayAt = r.ddaysAt; LS.set(own('ddays'), dday); LS.set(own('ddays') + '-at', ddayAt);
      if (view === 'study') renderDdays();
    } else if (ddayAt > (r.ddaysAt || 0)) sendDdays();
    //다른 컴퓨터에서 쌓은 과목 기록 받아오기 (이 브라우저 기록이 더 적은 날만)
    const sum = (o) => Object.values(o || {}).reduce((a, v) => a + v, 0);
    for (const [date, d] of Object.entries(serverDays)) if (d.subj && sum(d.subj) > sum(subj.log[date])) subj.log[date] = { ...d.subj };
    const p = r.profile;
    if (p.school !== account.school || p.schoolStatus !== account.schoolStatus || p.dept !== account.dept || p.nickname !== account.nickname || p.hasPassword !== account.hasPassword) {
      saveAccount({ ...account, ...p });
    }
  } catch (e) {
    if (e.status === 401) logout(true);
  }
}
async function loadLeague() {
  const q = new URLSearchParams({ date: dateKey() });
  if (account) q.set('userId', account.userId);                          //게스트는 순위만 구경
  try {
    const [j, m] = await Promise.all([api('/api/league?' + q), api('/api/league?period=month&' + q).catch(() => null)]);
    LG = { ...j, online: true, fetchedAt: Date.now() };
    LGM = m ? { ...m, online: true, fetchedAt: Date.now() } : null;
    if (account && j.me && (j.me.schoolStatus !== account.schoolStatus || j.me.school !== account.school)) saveAccount({ ...account, school: j.me.school, schoolStatus: j.me.schoolStatus });
  } catch {}
}
/** expired: 서버가 토큰을 받아 주지 않음 (다른 기기에서 로그인했거나 로그아웃됨) */
function logout(expired) {
  if (!expired && account) api('/api/logout', { userId: account.userId, token: account.token }).catch(() => {});
  if (account) postExt('unlink', { userId: account.userId });              //확장 프로그램도 같은 계정에서 로그아웃
  if (timer.running) { timer.running = false; saveTimer(); }
  saveAccount(null);
  serverDays = {};
  LG = null;
  LGM = null;
  if (expired) toast('다른 곳에서 로그인해서 이 기기는 로그아웃됐어요', 4000);
  if (view === 'settings') history.replaceState(null, '', '#battle');    //로그아웃하면 게스트로 대항전
  boot();
}

// ---------- 화면 ----------
let view = 'study';
let dash = null;
function header() {
  $('#top').hidden = view === 'join';                                    //가입 화면은 자체 로고가 있음
  $('#logoutTop').hidden = !account;
  $('#joinTop').hidden = !!account;
  $('#logoutTop').onclick = () => { if (confirm('로그아웃할까요?')) { stop(); logout(); } };
  $('#joinTop').onclick = () => { location.hash = '#join'; };
  $('#who').innerHTML = account
    ? `<b>${esc(account.nickname)}</b><span class="muted">· ${esc(account.school)}${account.dept ? ' ' + esc(account.dept) : ''}</span>`
    : '<b>게스트</b><span class="muted">· 기록은 이 브라우저에만 저장돼요</span>';
  $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.v === view));
  if (view !== 'join') document.title = ({ study: '공부하기', settings: '설정', ...VIEW_TITLES })[view] + ' · BUILD 대학교';
}
const GUEST = { guest: true, nickname: '게스트', school: '', dept: '' };   //가입 전 프로필 자리
/** 날짜별 기록에 과목별 시간을 붙임 (내 기록 화면의 과목별 그래프용) */
function withSubj(days) {
  const out = {};
  for (const [k, d] of Object.entries(days)) out[k] = subj.log[k] ? { ...d, subj: subj.log[k] } : d;
  return out;
}
function dashData() {
  return {
    ST: { profile: account || GUEST, settings: { goalMin: settings.goalMin, semesterStart: settings.semesterStart }, days: withSubj(allDays()) },
    S: { state: stateNow(), comboSec: comboNow() },
    LG,
    LGM,
  };
}

function render() {
  header();
  if (view === 'join') return viewJoin();
  if (view === 'study') return viewStudy();
  if (view === 'settings') return viewSettings();
  dash.setData(dashData());
  dash.render(view);
  if (view === 'battle') renderMini();
}

const BANDS = {
  study: ['공부 중', 'var(--blue)', 'var(--blue-soft)'],
  pending: ['판별 대기', 'var(--slate)', 'var(--soft)'],
  distract: ['딴짓 중 · 시간 멈춤', 'var(--orange)', 'var(--orange-soft)'],
  away: ['자리 확인 중', 'var(--muted)', 'var(--band-away)'],
  outside: ['탭을 벗어남 · 시간 멈춤', 'var(--orange)', 'var(--orange-soft)'],
  neutral: ['측정 멈춤', 'var(--muted)', 'var(--band-gray)'],
  off: ['대기 중', 'var(--muted)', 'var(--card)'],
};

function viewStudy() {
  const now = ymd(); // 한국 날짜
  $('#view').innerHTML = `
  <div class="h1row"><div><div class="sub">${now.m}월 ${now.d}일 · ${account ? esc(account.school) : '게스트'}</div><div class="h1">오늘의 공부</div></div><div class="h1-side"><div class="ddays" id="ddays"></div><div class="sub" id="modeNote"></div></div></div>
  <div class="study">
    <div class="card timer-card" id="tcard">
      <div class="chip-state" id="chip"></div>
      <div class="subj-row" id="subjRow" role="group" aria-label="과목"></div>
      <div class="lbl" id="bigLbl">오늘 공부 시간</div>
      <div class="big-timer" id="bigT">00:00<small>:00</small></div>
      <div class="sub" id="dayTotal" style="margin:-4px 0 14px;font-size:15px"></div>
      <div class="prog"><div class="t"><span class="goal-pick">하루 목표 <select id="goalSel" aria-label="하루 목표">${GOAL_HOURS.map((h) => `<option value="${h * 60}" ${h * 60 === settings.goalMin ? 'selected' : ''}>${h}시간</option>`).join('')}</select></span><span id="goalTxt"></span></div><div class="b"><i id="goalBar"></i></div></div>
      <div class="prog combo"><div class="t"><span>25분 집중 콤보 · 학교 점수 +5</span><span id="comboTxt"></span></div><div class="b"><i id="comboBar"></i></div></div>
      <div id="extTab"></div>
      <div class="go-row"><button class="btn go" id="go"></button><button class="btn line" id="resetT" title="오늘 쌓인 기록은 그대로 두고, 화면의 시계만 0으로 초기화해요">초기화</button></div>
      <div class="how" id="how"></div>
    </div>
    <div class="side-col">
      <div class="panel todo" id="todo"></div>
      <a class="panel mini-rank" href="#battle" style="text-decoration:none;color:inherit" id="rankCard"></a>
      <a class="panel" href="#me" style="text-decoration:none;color:inherit" id="gradeCard"></a>
      <div class="panel ext-card" id="extCard"></div>
    </div>
  </div>`;
  $('#go').onclick = () => (stateNow() === 'off' ? start() : stop());
  renderTodos();
  renderSubjects();
  renderDdays();
  $('#goalSel').onchange = (e) => { settings.goalMin = +e.target.value; saveSettings(); updateStudy(true); };
  $('#resetT').onclick = () => {
    //누적 기록(오늘 합계·학점·학교 점수)은 그대로, 큰 시계만 지금부터 다시
    const key = subj.current || '';
    timer.base = { date: dateKey(), key, sec: key ? shownSubj(key) : shownToday() };  //지금 보는 시계(전체 또는 그 과목)만 0으로
    saveTimer();
    toast('시계를 초기화했어요. 오늘 쌓인 기록은 그대로예요');
    updateStudy(true);
  };
  updateStudy(true);
}

//과목 고르기: 공부하는 동안 고른 과목에 시간이 쌓임
function renderSubjects() {
  const row = $('#subjRow');
  if (!row) return;
  const todayLog = subj.log[dateKey()] || {};
  row.innerHTML = [['', '전체'], ...subj.list.map((n) => [n, n])].map(([v, label]) =>
    `<button type="button" class="subj-chip" data-subj="${esc(v)}" aria-pressed="${subj.current === v}">${esc(label)}${v && todayLog[v] >= 60 ? ` <small data-st="${esc(v)}">${dur(todayLog[v])}</small>` : v ? ` <small data-st="${esc(v)}"></small>` : ''}</button>`).join('')
    + '<button type="button" class="subj-chip add" id="subjEdit">추가</button>';
  $$('#subjRow [data-subj]').forEach((b) => (b.onclick = () => { subj.current = b.dataset.subj; saveDays(); renderSubjects(); updateStudy(true); }));
  $('#subjEdit').onclick = editSubjects;
}
function updateSubjTimes() {
  const todayLog = subj.log[dateKey()] || {};
  $$('#subjRow [data-st]').forEach((el) => { const v = todayLog[el.dataset.st] || 0; el.textContent = v >= 60 ? dur(v) : ''; });
}
function editSubjects() {
  const draw = () => `<h2>과목</h2>
    <form class="todo-add" id="sbForm"><input class="input" id="sbIn" maxlength="20" placeholder="예: 자료구조" aria-label="과목 이름" autocomplete="off"><button class="btn line" type="submit">추가</button></form>
    <ul class="todo-list">${subj.list.map((n) => `<li><span style="flex:1;padding:10px 0;font-size:16px">${esc(n)}</span><button type="button" class="todo-del" data-sdel="${esc(n)}" aria-label="${esc(n)} 지우기">×</button></li>`).join('')}</ul>
    ${subj.list.length ? '' : '<p style="color:var(--ink2)">공부할 과목을 넣어 두면 공부하기 화면에서 골라서 잴 수 있어요. 지금까지 쌓인 과목 기록은 지워지지 않아요.</p>'}
    <button class="btn go" id="sbDone" style="margin-top:12px">추가하기</button>`;
  const m = modal(draw());
  const bind = () => {
    $('#sbForm', m).onsubmit = (e) => {
      e.preventDefault();
      const n = $('#sbIn', m).value.replace(/[<>]/g, '').trim();
      if (!n || subj.list.includes(n)) return;
      if (subj.list.length >= 8) return toast('과목은 8개까지 넣을 수 있어요');
      subj.list.push(n); saveDays(); m.querySelector('.card').innerHTML = draw(); bind(); $('#sbIn', m).focus();
    };
    $$('[data-sdel]', m).forEach((b) => (b.onclick = () => {
      subj.list = subj.list.filter((x) => x !== b.dataset.sdel);
      if (subj.current === b.dataset.sdel) subj.current = '';
      saveDays(); m.querySelector('.card').innerHTML = draw(); bind();
    }));
    $('#sbDone', m).onclick = () => { modal(null); renderSubjects(); };
  };
  bind();
  $('#sbIn', m).focus();
}

//D-day: 시험 날짜까지 남은 날 (가까운 것부터 3개까지, 지난 날짜는 저절로 빠짐)
const dayNum = (k) => Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10)) / 86400000;
let dday = LS.get(own('ddays'), []);
let ddayAt = LS.get(own('ddays') + '-at', 0);
if (settings.dday) { if (!dday.length) { dday = settings.dday; ddayAt = Date.now(); LS.set(own('ddays'), dday); LS.set(own('ddays') + '-at', ddayAt); } delete settings.dday; saveSettings(); } //예전엔 브라우저 설정에 있었음
function saveDdays() {
  ddayAt = Date.now();
  LS.set(own('ddays'), dday);
  LS.set(own('ddays') + '-at', ddayAt);
  clearTimeout(saveDdays.t);
  saveDdays.t = setTimeout(sendDdays, 800);
}
async function sendDdays() {
  if (!account) return;
  try { await api('/api/ddays', { userId: account.userId, token: account.token, ddays: dday, at: ddayAt }); } catch {}
}
function ddays() {
  const t = dayNum(dateKey());
  return (dday || []).filter((x) => dayNum(x.date) >= t).sort((a, b) => a.date.localeCompare(b.date));
}
function renderDdays() {
  const box = $('#ddays');
  if (!box) return;
  const t = dayNum(dateKey());
  const list = ddays();
  box.innerHTML = list.map((x) => { const n = dayNum(x.date) - t; return `<button type="button" class="dday" data-dd>${esc(x.name)} <b>${n === 0 ? 'D-day' : 'D-' + n}</b></button>`; }).join('')
    + `<button type="button" class="dday add" data-dd>${list.length ? '+' : '+ D-day'}</button>`;
  $$('#ddays [data-dd]').forEach((b) => (b.onclick = editDdays));
}
function editDdays() {
  const draw = () => `<h2>D-day</h2>
    <form class="dd-form" id="ddForm"><input class="input" id="ddName" maxlength="12" placeholder="예: 기말고사" aria-label="이름" autocomplete="off"><input class="input" type="date" id="ddDate" aria-label="날짜" min="${dateKey()}"><button class="btn line" type="submit">추가</button></form>
    <ul class="todo-list">${ddays().map((x) => `<li><span style="flex:1;padding:10px 0;font-size:16px">${esc(x.name)} · ${x.date.slice(5).replace('-', '월 ')}일</span><button type="button" class="todo-del" data-ddel="${esc(x.name)}|${x.date}" aria-label="${esc(x.name)} 지우기">×</button></li>`).join('')}</ul>
    <button class="btn go" id="ddDone" style="margin-top:12px">완료</button>`;
  const m = modal(draw());
  const bind = () => {
    $('#ddForm', m).onsubmit = (e) => {
      e.preventDefault();
      const name = $('#ddName', m).value.replace(/[<>]/g, '').trim() || '시험';
      const date = $('#ddDate', m).value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return toast('날짜를 골라 주세요');
      dday = [...ddays(), { name, date }].slice(-3);
      saveDdays(); m.querySelector('.card').innerHTML = draw(); bind();
    };
    $$('[data-ddel]', m).forEach((b) => (b.onclick = () => {
      dday = ddays().filter((x) => `${x.name}|${x.date}` !== b.dataset.ddel);
      saveDdays(); m.querySelector('.card').innerHTML = draw(); bind();
    }));
    $('#ddDone', m).onclick = () => { modal(null); renderDdays(); };
  };
  bind();
}

//공부 달력 일정 (시험·과제·일정). 이 브라우저에 저장하고 가입했으면 서버와 맞춤
let plans = LS.get(own('plans'), []);
let plansAt = LS.get(own('plans') + '-at', 0);
function savePlans() {
  plansAt = Date.now();
  LS.set(own('plans'), plans);
  LS.set(own('plans') + '-at', plansAt);
  clearTimeout(savePlans.t);
  savePlans.t = setTimeout(sendPlans, 800);
  if (view === 'me') { dash.setData(dashData()); dash.render(view); }
}
async function sendPlans() {
  if (!account) return;
  try { await api('/api/plans', { userId: account.userId, token: account.token, plans, at: plansAt }); } catch {}
}
const KIND = [['exam', '시험'], ['task', '과제'], ['etc', '일정']];
/** 일정 추가 창 (date: 달력에서 누른 날짜) */
function editPlan(date) {
  let kind = 'exam';
  const day = date || dateKey();
  const draw = () => `<h2>일정 추가</h2>
    <form class="plan-form" id="planForm">
      <input class="input" id="plTitle" maxlength="20" placeholder="예: 자료구조 기말고사" aria-label="일정 이름" autocomplete="off">
      <div class="plan-row"><label class="pd"><span>시작</span><input class="input" type="date" id="plDate" value="${day}" aria-label="시작 날짜"></label><label class="pd"><span>끝 (선택)</span><input class="input" type="date" id="plEnd" min="${day}" aria-label="끝나는 날짜"></label></div>
      <div class="plan-row">
        <div class="seg" role="group" aria-label="종류">${KIND.map(([k, n]) => `<button type="button" data-kind="${k}" class="${k === kind ? 'on' : ''}">${n}</button>`).join('')}</div></div>
      <button class="btn go" type="submit">추가하기</button>
    </form>
    ${plans.filter((p) => p.date <= day && (p.end || p.date) >= day).length ? `<div class="lbl" style="margin:16px 0 4px">${Number(day.slice(5, 7))}월 ${Number(day.slice(8))}일 일정</div><ul class="todo-list">${plans.filter((p) => p.date <= day && (p.end || p.date) >= day).map((p) => `<li><span style="flex:1;padding:10px 0;font-size:16px">${esc(p.title)}</span><button type="button" class="todo-del" data-pdel="${esc(p.id)}" aria-label="${esc(p.title)} 지우기">×</button></li>`).join('')}</ul>` : ''}
    <button class="btn line" id="plClose" style="margin-top:12px;width:100%">닫기</button>`;
  const m = modal(draw());
  const bind = () => {
    $('#plTitle', m).focus();
    $('#plDate', m).onchange = (e) => { $('#plEnd', m).min = e.target.value; };
    $$('[data-kind]', m).forEach((b) => (b.onclick = () => { kind = b.dataset.kind; $$('[data-kind]', m).forEach((x) => x.classList.toggle('on', x === b)); }));
    $('#planForm', m).onsubmit = (e) => {
      e.preventDefault();
      const title = $('#plTitle', m).value.replace(/[<>]/g, '').trim();
      const d = $('#plDate', m).value;
      const end = $('#plEnd', m).value;
      if (!title) return toast('일정 이름을 적어 주세요');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return toast('날짜를 골라 주세요');
      if (end && end < d) return toast('끝나는 날은 시작하는 날 뒤로 골라 주세요');
      if (end && (parseKey(end) - parseKey(d)) / 86400000 > 92) return toast('기간은 3달 안으로 정해 주세요');
      if (plans.length >= 60) return toast('일정은 60개까지 적을 수 있어요');
      plans.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: d, ...(end && end > d ? { end } : {}), title, kind });
      plans.sort((a, b) => a.date.localeCompare(b.date));
      savePlans();
      modal(null);
      const md = (x) => `${Number(x.slice(5, 7))}월 ${Number(x.slice(8))}일`;
      toast(end && end > d ? `${md(d)} ~ ${md(end)}에 '${title}'을 넣었어요` : `${md(d)}에 '${title}'을 넣었어요`);
    };
    $$('[data-pdel]', m).forEach((b) => (b.onclick = () => { plans = plans.filter((p) => p.id !== b.dataset.pdel); savePlans(); m.querySelector('.card').innerHTML = draw(); bind(); }));
    $('#plClose', m).onclick = () => modal(null);
  };
  bind();
}

//오늘 할 일 체크리스트 (이 브라우저에 저장, 어제 끝낸 일은 다음 날 자동으로 정리)
let todos = LS.get(own('todos'), []).filter((t) => !t.done || t.doneDate === dateKey());
let todosAt = LS.get(own('todos') + '-at', 0);                                  //마지막으로 바꾼 시각 (서버와 비교해 최신 쪽을 씀)
function saveTodos() {
  todosAt = Date.now();
  LS.set(own('todos'), todos);
  LS.set(own('todos') + '-at', todosAt);
  clearTimeout(saveTodos.t);
  saveTodos.t = setTimeout(sendTodos, 800);                                 //연달아 바꾸면 한 번에 보냄
}
async function sendTodos() {
  if (!account) return;
  try { await api('/api/todos', { userId: account.userId, token: account.token, todos, at: todosAt }); } catch {}
}
function renderTodos() {
  const box = $('#todo');
  if (!box) return;
  todos = todos.filter((t) => !t.done || t.doneDate === dateKey());     //날짜가 바뀌면 끝낸 일은 정리
  const done = todos.filter((t) => t.done).length;
  box.innerHTML = `
    <div class="ph"><h2>오늘 할 일 체크리스트</h2><span class="sub">${todos.length ? `${done}/${todos.length}` : ''}</span></div>
    <form class="todo-add" id="todoForm"><input class="input" id="todoIn" maxlength="60" placeholder="할 일을 적고 Enter" aria-label="할 일 추가" autocomplete="off"><button class="btn line" type="submit">추가</button></form>
    <ul class="todo-list">${todos.map((t) => `<li class="${t.done ? 'done' : ''}">
      <label><input type="checkbox" data-id="${t.id}" ${t.done ? 'checked' : ''}><span>${esc(t.text)}</span></label>
      <button type="button" class="todo-del" data-del="${t.id}" aria-label="${esc(t.text)} 지우기">×</button></li>`).join('')}</ul>
`;
  $('#todoForm').onsubmit = (e) => {
    e.preventDefault();
    const text = $('#todoIn').value.trim();
    if (!text) return;
    if (todos.length >= 30) return toast('할 일은 30개까지 적을 수 있어요');
    todos.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text, done: false });
    saveTodos();
    renderTodos();
    $('#todoIn').focus();
  };
  $$('#todo input[type=checkbox]').forEach((c) => (c.onchange = () => {
    const t = todos.find((x) => x.id === c.dataset.id);
    if (!t) return;
    t.done = c.checked;
    t.doneDate = c.checked ? dateKey() : undefined;
    saveTodos();
    renderTodos();
    if (c.checked && todos.every((x) => x.done)) toast('오늘 할 일을 다 끝냈어요!');
  }));
  $$('#todo [data-del]').forEach((b) => (b.onclick = () => {
    todos = todos.filter((x) => x.id !== b.dataset.del);
    saveTodos();
    renderTodos();
  }));
}

/** 화면에 보이는 오늘 그 과목 공부 시간 (확장 프로그램 모드면 마지막 상태 이후 흐른 시간까지) */
function shownSubj(key) {
  const v = subj.log[dateKey()]?.[key] || 0;
  return v + (key === subj.current && extLinked() && stateNow() === 'study' ? (Date.now() - ext.at) / 1000 : 0);
}
/** 화면에 보이는 오늘 공부 시간 (확장 프로그램 모드면 마지막 상태 이후 흐른 시간까지) */
function shownToday() {
  const d = allDays()[dateKey()] || emptyDay();
  return d.focusSec + (extLinked() && stateNow() === 'study' ? (Date.now() - ext.at) / 1000 : 0);
}
let lastSig = '';
function updateStudy(force) {
  if (!$('#bigT')) return;
  const linked = extLinked();
  const st = stateNow();
  const days = allDays();
  const d = days[dateKey()] || emptyDay();
  // 확장 프로그램 모드에서는 마지막 상태 이후 흐른 시간을 화면에서만 더해 보여줌
  const extra = linked && st === 'study' ? (Date.now() - ext.at) / 1000 : 0;
  //큰 시계: '전체'면 오늘 합계, 과목을 고르면 그 과목의 오늘 시간 (과목마다 따로 흐름)
  const key = subj.current || '';
  const cur = key ? shownSubj(key) : d.focusSec + extra;
  const base = timer.base?.date === dateKey() && (timer.base.key || '') === key ? timer.base.sec : 0;  //초기화를 누른 때의 값
  const t = hms(Math.max(0, cur - base));
  $('#bigT').innerHTML = `${pad(t.h)}:${pad(t.m)}<small>:${pad(t.s)}</small>`;
  $('#bigLbl').textContent = key ? `${key}${base ? ' · 이번 공부' : ' 공부 시간'}` : base ? '이번 공부' : '오늘 공부 시간';
  updateSubjTimes();
  $('#dayTotal').textContent = key || base ? `오늘 합계 ${clock(d.focusSec + extra)}` : '';
  const goal = settings.goalMin * 60;
  $('#goalBar').style.width = Math.min(100, ((d.focusSec + extra) / goal) * 100) + '%';
  $('#goalTxt').textContent = d.focusSec >= goal ? '달성!' : `${dur(goal - d.focusSec)} 남음`;
  const c = comboNow() + extra;
  $('#comboBar').style.width = Math.min(100, (c / COMBO) * 100) + '%';
  $('#comboTxt').textContent = `${Math.floor(c / 60)}/25분 · 오늘 ${d.combos}회`;

  const sig = [st, linked, timer.running, ext.status?.tab?.title, LG?.fetchedAt, account?.schoolStatus].join('|');
  if (!force && sig === lastSig) return;
  lastSig = sig;
  let [label, color, bg] = BANDS[st] || BANDS.neutral;
  if (linked && st === 'neutral' && ext.status.tab?.source === 'BUILD 사이트') [label, color, bg] = ['공부 모드 켜짐 · 공부할 탭으로 가면 재기 시작해요', 'var(--blue)', 'var(--card)'];
  $('#tcard').style.background = bg;
  $('#chip').innerHTML = `<span class="dot ${st === 'study' ? 'live' : ''}" style="background:${color};color:${color}"></span><span style="color:${color}">${label}</span>`;
  const on = st !== 'off';
  $('#go').textContent = on ? '공부 멈추기' : '공부 시작';
  $('#go').classList.toggle('stop', on);
  $('#modeNote').innerHTML = linked ? '<span class="badge"><span class="dot live" style="width:8px;height:8px;background:var(--live);color:var(--live)"></span>확장 프로그램으로 자동 판별 중</span>' : '';
  $('#how').innerHTML = linked
    ? '<b>확장 프로그램이 자동으로 재는 중이에요.</b> 인강·LMS·백준·노션처럼 공부로 판별된 탭에 있는 시간만 더하고 딴짓 탭은 빼요. 이 사이트는 닫아 둬도 돼요.'
    : `<b>이 탭을 열어 둔 채로 공부하세요.</b> 다른 탭이나 프로그램으로 넘어가면 시간이 멈추고 ${AWAY_COUNT}초 넘게 비우면 이탈 1회예요.`;
  const tab = linked && ext.status.tab;
  $('#extTab').innerHTML = tab && on ? `<div class="tabnow"><span class="lbl">지금 탭</span><span class="ttl">${esc(tab.title || '브라우저')}</span><span class="tag">${esc(tab.source || tab.label || '')}</span></div>` : '';

  // 학교 순위
  const lg = LG ? ranked(LG.schools) : [];
  const me = lg.find((s) => s.me);
  const rival = me && me.rank > 1 ? lg[me.rank - 2] : null;
  $('#rankCard').innerHTML = !account
    ? `<div class="lbl">학교 대항전</div><div style="font-size:20px;font-weight:700;margin:6px 0">게스트는 구경만 해요</div><div class="sub">${lg[0] ? `지금 1위 ${esc(lg[0].name)} · ` : ''}가입하면 내 공부 시간이 우리 학교 점수가 돼요</div>`
    : account.schoolStatus && account.schoolStatus !== 'ok'
    ? `<div class="lbl">우리 학교 오늘</div><div style="font-size:22px;font-weight:700;margin:6px 0">등록 대기</div><div class="sub">${esc(account.school)} · 승인되면 대항전 점수에 더해져요</div>`
    : me ? `<div class="lbl">우리 학교 오늘 · ${esc(me.name)}</div><div style="display:flex;align-items:baseline;gap:10px;margin:6px 0"><span class="r">${me.rank}위</span><span class="mono" style="font-weight:700;font-size:18px">${fmtNum(me.score)}점</span></div><div class="sub">${rival ? `위 ${esc(rival.name)}까지 ${fmtNum(rival.score - me.score)}점 · 대항전 보기 →` : '오늘 1위! 대항전 보기 →'}</div>`
      : '<div class="lbl">우리 학교 오늘</div><div class="sub" style="margin-top:8px">순위 불러오는 중…</div>';
  const w = weekReport(days);
  $('#gradeCard').innerHTML = `<div class="lbl">이번 주 예상 학점</div><div style="display:flex;align-items:baseline;gap:10px;margin:6px 0"><span class="kpi" style="font-size:44px">${w.grade}</span><span class="sub">${w.total}점</span></div><div class="prog"><div class="b"><i style="width:${Math.min(100, (w.hours / TARGET_HOURS) * 100)}%"></i></div><div class="t"><span>${w.hours.toFixed(1)} / ${TARGET_HOURS}시간</span><span>내 기록 →</span></div></div>`;
  const card = $('#extCard');
  card.classList.toggle('on', linked);
  if (linked) card.innerHTML = '<div class="lbl">확장 프로그램</div><div style="font-weight:700;margin:6px 0">연결됨 · 탭 자동 판별 중</div><div class="sub">공부 사이트 목록·AI 판별은 확장 프로그램 설정에서 바꿔요.</div>';
  else if (!account) card.innerHTML = '<div class="lbl">탭 자동 판별 (선택)</div><div style="font-weight:700;margin:6px 0">확장 프로그램은 가입 후 연결돼요</div><div class="sub">게스트는 이 탭을 보고 있는 시간만 재요. 가입하면 확장 프로그램으로 다른 탭의 공부도 자동으로 잴 수 있어요.</div>';
  else if (ext.present && ext.status?.profile) card.innerHTML = `<div class="lbl">확장 프로그램</div><div style="font-weight:700;margin:6px 0">다른 계정과 연결돼 있어요</div><div class="sub" style="margin-bottom:10px">확장 프로그램: ${esc(ext.status.profile.nickname)} · ${esc(ext.status.profile.school)}</div><button class="btn line" id="linkExt">이 계정으로 연결하기</button>`;
  else card.innerHTML = '<div class="lbl">탭 자동 판별 (선택)</div><div style="font-weight:700;margin:6px 0">다른 탭에서 공부한다면</div><div class="sub" style="margin-bottom:10px">인강·PDF·백준처럼 다른 탭에서 공부하면 웹 타이머는 멈춰요. 확장 프로그램을 설치하면 공부 탭에 있는 시간만 자동으로 더해요.</div><button class="btn line" id="howExt">설치 방법</button>';
  if ($('#linkExt')) $('#linkExt').onclick = () => postExt('link', { account });
  if ($('#howExt')) $('#howExt').onclick = showExtGuide;
}

//대항전 화면 아래 '오늘의 공부' (지금 내가 공부하는 상태를 바로 보여 줌)
function renderMini() {
  const slot = $('#studySlot');
  if (!slot) return;
  slot.innerHTML = `
  <div class="panel mini-study" id="mini">
    <div class="ph"><h2>오늘의 공부</h2><span class="sub" id="mNote"></span></div>
    <div class="mini-in">
      <div class="mini-t"><div class="chip-state" id="mChip"></div><div class="big-timer" id="mT">00:00<small>:00</small></div></div>
      <div class="mini-p">
        <div class="prog"><div class="t"><span>하루 목표 ${dur(settings.goalMin * 60)}</span><span id="mGoalTxt"></span></div><div class="b"><i id="mGoalBar"></i></div></div>
        <div class="prog combo"><div class="t"><span>25분 집중 콤보</span><span id="mComboTxt"></span></div><div class="b"><i id="mComboBar"></i></div></div>
        <div class="mini-s" id="mStat"></div>
      </div>
      <div class="mini-b"><button class="btn go" id="mGo"></button><a class="linkbtn" href="#study">크게 보기 →</a></div>
    </div>
  </div>`;
  $('#mGo').onclick = () => (stateNow() === 'off' ? start() : stop());
  updateMini(true);
}
let miniSig = '';
function updateMini(force) {
  if (!$('#mT')) return;
  const linked = extLinked();
  const st = stateNow();
  const d = allDays()[dateKey()] || emptyDay();
  const extra = linked && st === 'study' ? (Date.now() - ext.at) / 1000 : 0;  //확장 프로그램 상태 이후 흐른 시간
  const t = hms(d.focusSec + extra);
  $('#mT').innerHTML = `${pad(t.h)}:${pad(t.m)}<small>:${pad(t.s)}</small>`;
  const goal = settings.goalMin * 60;
  $('#mGoalBar').style.width = Math.min(100, ((d.focusSec + extra) / goal) * 100) + '%';
  $('#mGoalTxt').textContent = d.focusSec >= goal ? '달성!' : `${dur(goal - d.focusSec)} 남음`;
  const c = comboNow() + extra;
  $('#mComboBar').style.width = Math.min(100, (c / COMBO) * 100) + '%';
  $('#mComboTxt').textContent = `${Math.floor(c / 60)}/25분`;
  $('#mStat').textContent = `이탈 ${d.distractions}회 · 콤보 ${d.combos}회${account ? ` · 오늘 학교에 +${fmtNum(userScore(d.focusSec, d.combos))}점` : ''}`;
  const tab = linked && ext.status.tab;
  const sig = [st, linked, tab?.title, !!account].join('|');
  if (!force && sig === miniSig) return;
  miniSig = sig;
  let [label, color, bg] = BANDS[st] || BANDS.neutral;
  if (linked && st === 'neutral' && tab?.source === 'BUILD 사이트') [label, color, bg] = ['공부 모드 켜짐 · 공부할 탭으로 가면 재기 시작해요', 'var(--blue)', 'var(--card)'];
  $('#mini').style.background = bg;
  $('#mChip').innerHTML = `<span class="dot ${st === 'study' ? 'live' : ''}" style="background:${color};color:${color}"></span><span style="color:${color}">${label}</span>`;
  const on = st !== 'off';
  $('#mGo').textContent = on ? '공부 멈추기' : '공부 시작';
  $('#mGo').classList.toggle('stop', on);
  $('#mNote').textContent = linked ? (tab && on ? `지금 탭: ${tab.title || '브라우저'}` : '확장 프로그램으로 자동 판별 중') : '';
}

function showExtGuide() {
  const m = modal(`<h2>확장 프로그램 설치</h2><p style="text-align:left">1. BUILD 폴더의 <b>extension</b> 폴더를 받아요.<br>2. 크롬 주소창에 <b>chrome://extensions</b> → 오른쪽 위 <b>개발자 모드</b> 켜기<br>3. <b>압축해제된 확장 프로그램을 로드합니다</b> → extension 폴더 선택<br>4. 이 페이지를 새로고침하면 <b>이 계정으로 자동 연결</b>돼요.<br><br>크롬 웹 스토어에 올라가면 "Chrome에 추가" 한 번으로 설치돼요.</p><button class="btn" id="okGuide">알겠어요</button>`);
  $('#okGuide', m).onclick = () => modal(null);
}

// ---------- 가입 ----------
function schoolPicker(root, initial = '') {
  const box = $('#school', root), list = $('#schoolList', root), hint = $('#schoolHint', root);
  let items = [], active = -1;
  const st = { requested: initial && !resolveSchool(initial) ? initial : null };
  box.value = initial;
  const setHint = () => {
    const v = box.value.trim();
    const hit = resolveSchool(v);
    if (hit) { hint.className = 'hint ok-hint'; hint.textContent = `✓ ${hit}`; }
    else if (st.requested && st.requested === v) { hint.className = 'hint pend-hint'; hint.textContent = '목록에 없는 학교예요. 등록 요청으로 시작하고 승인되면 학교 대항전 점수에 더해져요.'; }
    else { hint.className = 'hint'; hint.textContent = ''; }
  };
  const open = (show) => { list.hidden = !show; box.setAttribute('aria-expanded', String(show)); };
  const draw = () => {
    const v = box.value.trim();
    if (!v) { items = []; open(false); return; }
    items = searchSchools(v).map((s) => ({ name: s.name, region: s.region }));
    if (!resolveSchool(v)) items.push({ req: v });
    active = items.length && !items[0].req ? 0 : -1;
    list.innerHTML = items.map((it, i) => it.req
      ? `<li role="option" class="req" data-i="${i}" aria-selected="${i === active}">'${esc(it.req)}' 목록에 없어요 · 등록 요청하기</li>`
      : `<li role="option" data-i="${i}" aria-selected="${i === active}"><span>${esc(it.name)}</span><small>${esc(it.region)}</small></li>`).join('');
    open(true);
  };
  const choose = (i) => {
    const it = items[i];
    if (!it) return;
    if (it.req) { st.requested = it.req; box.value = it.req; } else { st.requested = null; box.value = it.name; }
    open(false);
    setHint();
  };
  box.addEventListener('input', () => { st.requested = null; draw(); setHint(); });
  box.addEventListener('focus', draw);
  box.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      [...list.children].forEach((li, i) => li.setAttribute('aria-selected', String(i === active)));
    } else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') open(false);
  });
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li'); if (li) { e.preventDefault(); choose(+li.dataset.i); } });
  box.addEventListener('blur', () => { setTimeout(() => open(false), 100); const hit = resolveSchool(box.value); if (hit) { box.value = hit; setHint(); } });
  setHint();
  return {
    value() {
      const v = box.value.trim();
      return resolveSchool(v) || (st.requested === v ? v : '');
    },
    focus() { box.focus(); draw(); },
  };
}
const schoolField = (label = '학교') => `<div class="field combo-wrap"><label for="school">${label}</label><input class="input" id="school" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="schoolList" placeholder="학교 검색 (예: 충북대, 카이스트)" autocomplete="off"><ul class="sug" id="schoolList" role="listbox" hidden></ul><span class="hint" id="schoolHint"></span></div>`;

function viewJoin() {
  document.title = 'BUILD 대학교 — 공부한 시간이 학점이 되는 곳';
  $('#view').innerHTML = `
  <div class="join">
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:28px"><span class="logo"><i class="mark" aria-hidden="true"></i><b>BUILD</b></span><button class="theme-btn" data-theme-toggle aria-label="라이트/다크 모드 전환">${$('.top .theme-btn').innerHTML}</button></div>
    <div class="cols">
      <form class="card main" id="joinForm" autocomplete="off">
        <h1>회원가입</h1>
        <div class="row2">${schoolField()}
          <div class="field"><label for="dept">학과 <span class="hint" style="font-weight:400">(선택)</span></label><input class="input" id="dept" list="depts" placeholder="예: 소프트웨어학부"><datalist id="depts">${DEPTS.map((d) => `<option value="${esc(d)}">`).join('')}</datalist></div>
        </div>
        <div class="row2">
          <div class="field"><label for="nick">이름 (닉네임)</label><input class="input" id="nick" maxlength="12" placeholder="랭킹에 보일 이름" autocomplete="username"></div>
          <div class="field"><label for="pw">비밀번호</label><input class="input" id="pw" type="password" minlength="4" maxlength="32" placeholder="4자 이상" autocomplete="new-password"></div>
        </div>
        <div class="consent">
          <label><input type="checkbox" id="terms"><span><b>[필수]</b> <a href="/terms" target="_blank" rel="noopener">이용약관</a>에 동의해요.</span></label>
          <label><input type="checkbox" id="agree"><span><b>[필수]</b> <a href="/privacy" target="_blank" rel="noopener">개인정보 처리방침</a>을 읽었고, 개인정보 수집·이용과 국외 이전(일본·싱가포르)에 동의해요.</span></label>
          <label><input type="checkbox" id="age14"><span><b>[필수]</b> 만 14세 이상이에요.</span></label>
          <a class="privacy-link" href="/privacy" target="_blank" rel="noopener">개인정보 처리방침 보기 ›</a>
        </div>
        <div class="err" id="err" role="alert"></div>
        <div class="join-actions">
          <button class="btn go" type="submit" id="joinBtn">가입하고 공부 시작</button>
          <div class="or"><span>또는</span></div>
          <div class="alt"><button type="button" class="btn line" id="loginBtn">로그인</button><a class="btn line" href="#battle" id="guestBtn">가입 없이 둘러보기</a></div>
        </div>
      </form>
    </div>
  </div>`;
  const picker = schoolPicker($('#view'));
  $('#loginBtn').onclick = showLogin;
  $('#joinForm').onsubmit = async (e) => {
    e.preventDefault();
    const school = picker.value();
    const nickname = $('#nick').value.trim();
    const dept = $('#dept').value.trim();
    if (!school) { picker.focus(); return ($('#err').textContent = "학교를 목록에서 골라 주세요. 없으면 '등록 요청하기'를 눌러요."); }
    if (!nickname) return ($('#err').textContent = '이름을 적어 주세요.');
    const password = $('#pw').value;
    if (password.length < 4) return ($('#err').textContent = '비밀번호는 4자 이상으로 정해 주세요.');
    if (!$('#terms').checked) return ($('#err').textContent = '이용약관에 동의해야 가입할 수 있어요.');
    if (!$('#agree').checked) return ($('#err').textContent = '개인정보 처리방침에 동의해야 가입할 수 있어요.');
    if (!$('#age14').checked) return ($('#err').textContent = '만 14세 미만은 가입할 수 없어요.');
    $('#joinBtn').disabled = true;
    try {
      const r = await api('/api/register', { school, dept, nickname, password, terms: true, agree: true, age14: true });
      moveGuestTo(r);                                                     //게스트로 쓰던 할 일·일정·D-day·기록은 새 계정으로 이어 감
      saveAccount({ userId: r.userId, token: r.token, school: r.school, schoolStatus: r.schoolStatus, dept, nickname });
      history.replaceState(null, '', '#battle');                         //가입 뒤 첫 화면은 대항전
      await boot();
      start();
      toast('가입 완료! 공부를 시작했어요');
    } catch (err) {
      $('#err').textContent = err.status === 409 ? '이미 쓰고 있는 이름이에요. 다른 이름을 골라 주세요.' : err.status === 429 ? '가입 요청이 너무 많아요. 잠시 뒤에 다시 해 주세요.' : err.status === 400 ? '입력한 내용을 다시 확인해 주세요.' : '서버에 연결하지 못했어요. 잠시 후 다시 시도해 주세요.';
      $('#joinBtn').disabled = false;
    }
  };
}

function showLogin() {
  const m = modal(`<h2>로그인</h2><p>가입할 때 정한 이름과 비밀번호를 넣어요. 다른 컴퓨터에서 로그인하면 이전 컴퓨터는 자동으로 로그아웃돼요.</p>
    <form class="login-form" id="loginForm">
      <input class="input" id="lgName" placeholder="이름 (닉네임)" maxlength="12" autocomplete="username">
      <input class="input" id="lgPw" type="password" placeholder="비밀번호" maxlength="32" autocomplete="current-password">
      <div class="err" id="lgErr" role="alert"></div>
      <div class="row"><button class="btn" type="submit" id="lgGo">로그인</button><button class="btn line" type="button" id="lgX">닫기</button></div>
    </form>`);
  $('#lgX', m).onclick = () => modal(null);
  $('#lgName', m).focus();
  $('#loginForm', m).onsubmit = async (e) => {
    e.preventDefault();
    const nickname = $('#lgName', m).value.trim(), password = $('#lgPw', m).value;
    if (!nickname || !password) return ($('#lgErr', m).textContent = '이름과 비밀번호를 넣어 주세요.');
    $('#lgGo', m).disabled = true;
    try {
      const r = await api('/api/login', { nickname, password });
      saveAccount({ userId: r.userId, token: r.token, school: r.school, schoolStatus: r.schoolStatus, dept: r.dept, nickname: r.nickname });
      modal(null);
      if (view === 'join') history.replaceState(null, '', '#battle');
      await boot();
      toast(`${r.nickname}님, 다시 오셨네요`);
    } catch (err) {
      $('#lgErr', m).textContent = err.status === 429 ? '여러 번 틀려서 잠시 잠갔어요. 5분 뒤에 다시 해 주세요.' : err.status === 401 ? '이름 또는 비밀번호가 맞지 않아요.' : '서버에 연결하지 못했어요.';
      $('#lgGo', m).disabled = false;
    }
  };
}

// ---------- 설정 ----------
function viewSettings() {
  const t = window.BuildTheme?.get() || 'system';
  $('#view').innerHTML = `
  <div class="set">
    <div class="h1row"><div class="h1">설정</div></div>
    ${account ? '' : `<section class="card sec">
      <h2>게스트 모드</h2>
      <div class="row"><div><b>기록은 이 브라우저에만 저장돼요</b></div><button class="btn" id="goJoin" style="white-space:nowrap">가입 / 로그인</button></div>
      <div class="row"><span class="hint" style="font-size:15px">이 브라우저에 저장된 공부 기록을 모두 지워요. 되돌릴 수 없어요.</span><button class="btn danger" id="wipe">기록 지우기</button></div>
    </section>`}
    ${account ? `<section class="card sec">
      <h2>소속</h2>
      <div class="grid3">${schoolField()}
        <div class="field"><label for="dept">학과 <span class="hint" style="font-weight:400">(선택)</span></label><input class="input" id="dept" list="depts" value="${esc(account.dept || '')}" placeholder="예: 소프트웨어학부"><datalist id="depts">${DEPTS.map((d) => `<option value="${esc(d)}">`).join('')}</datalist></div>
        <div class="field"><label for="nick">닉네임</label><input class="input" id="nick" maxlength="12" value="${esc(account.nickname)}"></div>
      </div>
      <button class="btn line" id="saveP">소속 저장</button>
    </section>` : ''}
    <section class="card sec">
      <h2>공부</h2>
      <div class="row"><div><b>하루 목표</b></div><select class="input" id="goalMin">${GOAL_HOURS.map((h) => `<option value="${h * 60}" ${h * 60 === settings.goalMin ? 'selected' : ''}>${h}시간</option>`).join('')}</select></div>
      <div class="row"><div><b>자리 확인 간격</b><span class="hint">이 시간 동안 입력이 없으면 "아직 공부 중인가요?"를 물어봐요.</span></div><select class="input" id="checkMin">${[10, 25, 40, 60, 90, 120, 0].map((m) => `<option value="${m}" ${m === settings.checkMin ? 'selected' : ''}>${m === 0 ? '끄기' : m < 60 ? m + '분' : m / 60 + '시간'}</option>`).join('')}</select></div>
      <div class="row"><div><b>개강일</b></div><input class="input" type="date" id="sem" value="${settings.semesterStart}"></div>
    </section>
    <section class="card sec">
      <h2>화면</h2>
      <div class="row"><div><b>테마</b></div><div class="seg" id="themeSeg"><button data-t="system" class="${t === 'system' ? 'on' : ''}">시스템 설정</button><button data-t="light" class="${t === 'light' ? 'on' : ''}">라이트</button><button data-t="dark" class="${t === 'dark' ? 'on' : ''}">다크</button></div></div>
    </section>
    <section class="card sec">
      <h2>확장 프로그램 (선택)</h2>
      <div class="row"><div><b>${extLinked() ? '연결됨 · 탭 자동 판별 중' : ext.present ? (account ? '설치됨 · 다른 계정과 연결' : '설치됨 · 가입하면 연결돼요') : '설치 안 됨'}</b><span class="hint">설치하면 다른 탭에서 하는 공부도 자동으로 판별해서 재요. 이 사이트를 열면 같은 계정으로 자동 연결돼요.</span></div>${extLinked() ? '' : ext.present ? (account ? '<button class="btn line" id="linkExt2">이 계정으로 연결</button>' : '') : '<button class="btn line" id="howExt2">설치 방법</button>'}</div>
    </section>
    ${account ? `<section class="card sec">
      <h2>비밀번호</h2>
      <p class="hint" style="font-size:15px;margin:4px 0 12px">로그인은 이름 + 비밀번호로 해요. 한 번에 한 컴퓨터에서만 로그인돼요.</p>
      <form class="login-form" id="pwForm" style="max-width:420px">
        ${account.hasPassword === false ? '' : '<input class="input" id="pwCur" type="password" placeholder="지금 비밀번호" autocomplete="current-password">'}
        <input class="input" id="pwNew" type="password" placeholder="새 비밀번호 (4자 이상, 숫자만도 돼요)" maxlength="32" autocomplete="new-password">
        <div class="row"><button class="btn line" type="submit">${account.hasPassword === false ? '비밀번호 정하기' : '비밀번호 바꾸기'}</button></div>
      </form>
    </section>
    <section class="card sec">
      <h2>계정</h2>
      <div class="row"><span class="hint" style="font-size:15px">로그아웃해도 기록은 서버에 남아요. 이름과 비밀번호로 다시 로그인하면 이어져요.</span><button class="btn line" id="logout">로그아웃</button></div>
      <div class="row"><span class="hint" style="font-size:15px">계정을 지우면 모든 기록이 지워지고 되돌릴 수 없어요.</span><button class="btn danger" id="del" style="white-space:nowrap">계정 삭제</button></div>
    </section>` : ''}
  </div>`;
  $('#goalMin').onchange = (e) => { settings.goalMin = +e.target.value; saveSettings(); };
  $('#checkMin').onchange = (e) => { settings.checkMin = +e.target.value; saveSettings(); };
  $('#sem').onchange = (e) => { if (e.target.value) { settings.semesterStart = e.target.value; saveSettings(); } };
  $$('#themeSeg button').forEach((b) => (b.onclick = () => { window.BuildTheme.set(b.dataset.t); render(); }));
  if ($('#howExt2')) $('#howExt2').onclick = showExtGuide;
  if (!account) {
    //게스트 설정
    $('#goJoin').onclick = () => { location.hash = '#join'; };
    $('#wipe').onclick = () => {
      if (!confirm('이 브라우저의 공부 기록을 모두 지울까요? 되돌릴 수 없어요.')) return;
      timer.running = false; timer.comboSec = 0; saveTimer();
      localDays = {}; LS.del(own('days'));
      toast('이 브라우저의 기록을 지웠어요');
      render();
    };
    return;
  }
  const picker = schoolPicker($('#view'), account.school);
  $('#saveP').onclick = async () => {
    const school = picker.value();
    const nickname = $('#nick').value.trim();
    if (!school) return toast("학교를 목록에서 골라 주세요. 없으면 '등록 요청하기'");
    if (!nickname) return toast('닉네임을 적어 주세요');
    try {
      const r = await api('/api/profile', { userId: account.userId, token: account.token, school, dept: $('#dept').value.trim(), nickname });
      saveAccount({ ...account, school: r.school, schoolStatus: r.schoolStatus, dept: $('#dept').value.trim(), nickname });
      await loadLeague();
      toast(r.schoolStatus === 'ok' ? `${r.school}로 저장했어요` : `'${r.school}' 등록을 요청했어요`);
      render();
    } catch (err) { toast(err.status === 409 ? '이미 쓰고 있는 이름이에요' : '저장하지 못했어요'); }
  };
  if ($('#linkExt2')) $('#linkExt2').onclick = () => postExt('link', { account });
  $('#pwForm').onsubmit = async (e) => {
    e.preventDefault();
    const password = $('#pwNew').value;
    if (password.length < 4) return toast('새 비밀번호는 4자 이상으로 정해 주세요');
    try {
      await api('/api/password', { userId: account.userId, token: account.token, current: $('#pwCur')?.value, password });
      saveAccount({ ...account, hasPassword: true });
      toast('비밀번호를 저장했어요');
      render();
    } catch (err) { toast(err.status === 403 ? '지금 비밀번호가 맞지 않아요' : '저장하지 못했어요'); }
  };
  $('#logout').onclick = () => { if (confirm('로그아웃할까요?')) { stop(); logout(); } };
  $('#del').onclick = async () => {
    if (!confirm('계정과 서버 기록을 모두 지울까요? 되돌릴 수 없어요.')) return;
    try { await api('/api/delete', { userId: account.userId, token: account.token }); } catch {}
    for (const k of OWN) { LS.del(own(k)); LS.del(own(k) + '-at'); }     //이 계정의 브라우저 기록도 지움
    localDays = {}; timer.running = false;
    logout();
  };
}

// ---------- 시작 ----------
function route() {
  const v = (location.hash || '#battle').slice(1);
  view = ['study', 'me', 'battle', 'campus', 'settings', 'join'].includes(v) ? v : 'battle';  //첫 화면은 대항전
  if (view === 'join' && account) view = 'battle';                       //이미 로그인했으면 가입 화면 대신 대항전
  window.scrollTo(0, 0);
  lastSig = '';
  render();
}
window.addEventListener('hashchange', route);

async function boot() {
  //게스트도 바로 쓸 수 있음 (확장 프로그램에 계정이 있으면 'account' 메시지로 받아서 다시 boot)
  await Promise.all([loadMe(), loadLeague()]);
  route();
}

dash = createDash({
  root: $('#view'),
  settingsHref: '#settings',
  startLabel: '공부 시작하고 참전하기',
  comboHint: '25분 연속 공부',
  period: settings.period,                                                //대항전 하루/한 달 (마지막으로 고른 것)
  fetchMonth: (ym) => {                                                    //지난달 대항전 (그달 마지막 날 기준)
    const [y, m] = ym.split('-').map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const q = new URLSearchParams({ period: 'month', date: `${ym}-${String(last).padStart(2, '0')}` });
    if (account) q.set('userId', account.userId);
    return api('/api/league?' + q).then((j) => ({ ...j, online: true }));
  },
  onPeriod: (p) => { settings.period = p; saveSettings(); if (view === 'battle') renderMini(); },
  onStart: () => start(),                                                //대항전 화면 아래 '오늘의 공부'에서 바로 보임
  onJoin: () => { location.hash = '#join'; },
  studySlot: true,
  subjects: true,                                                       //과목별 공부 시간 칸 (과목은 사이트에서만 고름)
  plans: () => plans,                                                   //공부 달력 일정
  onPlan: (date) => editPlan(date),
  onPlanDel: (id) => { plans = plans.filter((p) => p.id !== id); savePlans(); },
});
document.addEventListener('themechange', () => { if (view === 'settings') render(); });
await boot();
postExt('hello', { account });
setInterval(loop, 1000);
setInterval(() => { saveDays(); saveTimer(); }, 5000);
setInterval(sendSubj, 60000);
setInterval(heartbeat, 30000);
setInterval(async () => {
  await loadLeague();
  if (view === 'battle' || view === 'me') { dash.setData(dashData()); dash.render(view); if (view === 'battle') renderMini(); }
}, 6000);
setInterval(loadMe, 60000);
