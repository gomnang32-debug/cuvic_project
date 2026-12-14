// 2) 대항전 서버 테스트 — 실제 서버를 임시 기록 폴더로 띄워서 API를 호출
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, api, todayKey } from './helpers.mjs';

let srv;
before(async () => { srv = await startServer({ env: { REGISTER_LIMIT: '1000' } }); });
after(async () => { await srv?.stop(); });

const join = (school, nickname = '테스터', dept = '소프트웨어학부') => api(srv.url, '/api/register', { agree: true, age14: true, password: '1234', school, nickname, dept });
const beat = (u, extra) => api(srv.url, '/api/heartbeat', { userId: u.userId, token: u.token, date: todayKey(), combos: 0, distractions: 0, studying: true, ...extra });

test('FR1 가입: 줄임말로 가입해도 공식 학교 이름으로 저장', async () => {
  const r = await join('충북대');
  assert.equal(r.status, 200);
  assert.equal(r.json.school, '충북대학교');
  assert.equal(r.json.schoolStatus, 'ok');
});

test('FR1 가입: 학교·닉네임이 없으면 거부', async () => {
  assert.equal((await join('', '이름')).status, 400);
  assert.equal((await join('충북대학교', '')).status, 400);
});

test('FR1 학교 등록: 목록에 없는 학교는 대기, 3명이 요청하면 자동 승인', async () => {
  const a = await join('테스트예술대학교', '하나');
  assert.equal(a.json.schoolStatus, 'pending');
  await join('테스트예술대학교', '둘');
  const c = await join('테스트예술대학교', '셋');
  assert.equal(c.json.schoolStatus, 'ok');
});

test('기록 조작 방지: 지난 보고 이후 흐른 시간보다 많이 늘릴 수 없음', async () => {
  const u = (await join('충북대학교', '조작시도')).json;
  // 첫 보고: 60초 (자정 이후 흐른 시간 안이라 인정)
  const first = await beat(u, { focusSec: 60 });
  assert.equal(first.status, 200);
  // 바로 10시간이라고 보고 → 지난 보고 이후 몇 초밖에 안 지났으므로 거의 늘지 않아야 함
  const second = await beat(u, { focusSec: 36000, combos: 20 });
  const me = await api(srv.url, '/api/me', { userId: u.userId, token: u.token });
  const d = me.json.days[todayKey()];
  assert.ok(d.focusSec <= 60 + 95, `부풀린 기록이 반영됨: ${d.focusSec}초`);
  // 25분 콤보도 실제 순공 시간보다 많이 인정되지 않음
  assert.equal(d.combos, 0);
  assert.ok(second.json.score <= 2);
});

test('기록 조작 방지: 이미 쌓인 기록은 줄어들지 않음', async () => {
  const u = (await join('충북대학교', '감소시도')).json;
  await beat(u, { focusSec: 60 }); // 가입 직후라 여유 시간(90초) 안에서만 인정됨
  await beat(u, { focusSec: 10 });
  const d = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.ok(d.focusSec >= 60);
});

test('인증: 토큰이 틀리면 기록을 받지 않음', async () => {
  const u = (await join('충북대학교', '토큰')).json;
  const r = await beat({ ...u, token: 'wrong' }, { focusSec: 30 });
  assert.equal(r.status, 401);
});

test('지난 날짜 기록은 받지 않음', async () => {
  const u = (await join('충북대학교', '어제')).json;
  const r = await beat(u, { focusSec: 30, date: '2000-01-01' });
  assert.equal(r.json.ignored, 'date');
});

test('FR6 대항전: 점수가 학교 순위에 반영되고, 닉네임·학과만 공개(토큰 비공개)', async () => {
  const u = (await join('충북대학교', '공개확인', '컴퓨터공학과')).json;
  await beat(u, { focusSec: 600 });
  const lg = await api(srv.url, '/api/league?userId=' + u.userId);
  assert.equal(lg.status, 200);
  const text = JSON.stringify(lg.json);
  assert.ok(text.includes('충북대학교'));
  assert.ok(text.includes('공개확인'));
  assert.ok(!text.includes(u.token), '토큰이 공개 응답에 들어 있음');
});

test('비기능: 서버에 방문 기록(주소·제목)을 보내도 저장하지 않음', async () => {
  const u = (await join('충북대학교', '방문기록')).json;
  await beat(u, { focusSec: 30, url: 'https://secret.example.com/page', title: '비밀 제목' });
  const me = await api(srv.url, '/api/me', { userId: u.userId, token: u.token });
  const text = JSON.stringify(me.json);
  assert.ok(!text.includes('secret.example.com') && !text.includes('비밀 제목'));
});

test('보안: userId가 __proto__·constructor여도 토큰 없이 통과하지 못함', async () => {
  for (const userId of ['__proto__', 'constructor', 'toString']) {
    const r = await api(srv.url, '/api/profile', { userId, school: '서울대', nickname: 'pwn' });
    assert.equal(r.status, 401, userId);
  }
  assert.equal({}.school, undefined, 'Object.prototype이 오염됨');
});

test('기록 조작 방지: 가입 전 시간은 인정하지 않음 (첫 보고에 몇 시간을 주장해도 거의 0)', async () => {
  const u = (await join('충북대학교', '새벽가입')).json;
  await beat(u, { focusSec: 5 * 3600 });
  const d = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.ok(d.focusSec <= 95, `가입 직후 ${d.focusSec}초가 인정됨`);
});

test('기록 조작 방지: 짧은 간격으로 여러 번 보내도 여유 시간(90초)이 쌓이지 않음', async () => {
  const u = (await join('충북대학교', '연타')).json;
  for (let i = 0; i < 30; i++) await beat(u, { focusSec: 86400 });
  const d = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.ok(d.focusSec <= 100, `연타로 ${d.focusSec}초까지 늘어남`);
});

test('KST 기준: 서버가 UTC로 돌아도 한국 날짜로 보낸 기록을 받음', async () => {
  const utc = await startServer({ env: { TZ: 'UTC' } });
  try {
    const u = (await api(utc.url, '/api/register', { agree: true, age14: true, password: '1234', school: '충북대', nickname: 'utc' })).json;
    const r = await api(utc.url, '/api/heartbeat', { userId: u.userId, token: u.token, date: todayKey(), focusSec: 30 });
    assert.equal(r.status, 200);
    assert.equal(r.json.ignored, undefined);
  } finally {
    await utc.stop();
  }
});

test('가입 횟수 제한: 한 IP에서 1시간에 정해진 수 이상은 가입 불가', async () => {
  const lim = await startServer({ env: { REGISTER_LIMIT: '2' } });
  try {
    let n = 0;
    const go = () => api(lim.url, '/api/register', { agree: true, age14: true, password: '1234', school: '충북대', nickname: 'x' + n++ });
    assert.equal((await go()).status, 200);
    assert.equal((await go()).status, 200);
    assert.equal((await go()).status, 429);
  } finally {
    await lim.stop();
  }
});

test('자리 비움: 확장 프로그램이 나중에 뺀 시간(awaySec)은 서버 순공에서도 빠짐', async () => {
  const u = (await join('충북대학교', '자리비움')).json;
  await beat(u, { focusSec: 60, awaySec: 0 });
  // 자리 비움을 알아채고 40초를 뺌: 순공 20 + 뺀 시간 40 (총시간은 그대로 60)
  const r = await beat(u, { focusSec: 20, awaySec: 40 });
  assert.equal(r.status, 200);
  let d = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.equal(d.focusSec, 20);
  assert.equal(d.awaySec, 40);
  // 뺀 시간을 0으로 되돌려 보내도 다시 늘지 않음
  await beat(u, { focusSec: 60, awaySec: 0 });
  d = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.equal(d.focusSec, 20);
});

test('자리 비움: 뺀 시간을 부풀려도 측정 총시간 상한은 그대로 (순공이 늘지 않음)', async () => {
  const u = (await join('충북대학교', '총시간')).json;
  await beat(u, { focusSec: 60, awaySec: 0 });
  await beat(u, { focusSec: 60, awaySec: 99999 });
  const d = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.ok(d.focusSec + d.awaySec <= 60 + 95, `총시간이 ${d.focusSec + d.awaySec}초`);
  assert.ok(d.focusSec <= 60);
});

test('가입 횟수 제한: x-forwarded-for 앞부분을 바꿔도 프록시가 붙인 실제 IP로 셈', async () => {
  const lim = await startServer({ env: { TRUST_PROXY: '1', REGISTER_LIMIT: '2' } });
  try {
    let n = 0;
    const go = (xff) => fetch(lim.url + '/api/register', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': xff }, body: JSON.stringify({ agree: true, age14: true, password: '1234', school: '충북대', nickname: 'ip' + n++ }) }).then((r) => r.status);
    const codes = [];
    for (let i = 1; i <= 4; i++) codes.push(await go(`10.0.0.${i}, 1.2.3.4`)); // 실제 IP는 마지막 1.2.3.4
    assert.deepEqual(codes, [200, 200, 429, 429]);
    assert.equal(await go('5.6.7.8'), 200, '다른 실제 IP는 따로 셈');
  } finally {
    await lim.stop();
  }
});

test('하루 상한: 1인 하루 순공은 DAY_CAP_HOURS를 넘지 않음', async () => {
  const cap = await startServer({ env: { DAY_CAP_HOURS: '0.01' } }); // 36초
  try {
    const u = (await api(cap.url, '/api/register', { agree: true, age14: true, password: '1234', school: '충북대', nickname: 'cap' })).json;
    await api(cap.url, '/api/heartbeat', { userId: u.userId, token: u.token, date: todayKey(), focusSec: 80 });
    const d = (await api(cap.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
    assert.ok(d.focusSec <= 36, `상한을 넘음: ${d.focusSec}초`);
  } finally {
    await cap.stop();
  }
});

test('신규 계정: MIN_ACCOUNT_AGE_HOURS 동안은 순위 목록에만 보이고 학교 총점에는 안 들어감', async () => {
  const s2 = await startServer({ env: { MIN_ACCOUNT_AGE_HOURS: '1' } });
  try {
    const u = (await api(s2.url, '/api/register', { agree: true, age14: true, password: '1234', school: '충북대', nickname: '새계정' })).json;
    await api(s2.url, '/api/heartbeat', { userId: u.userId, token: u.token, date: todayKey(), focusSec: 60 });
    const lg = (await api(s2.url, '/api/league?userId=' + u.userId)).json;
    const me = lg.schools.find((x) => x.name === '충북대학교');
    assert.equal(me?.score || 0, 0, '신규 계정 점수가 학교 총점에 들어감');
    assert.ok(lg.users.some((x) => x.nickname === '새계정' && x.score > 0), '순위 목록에 안 보임');
  } finally {
    await s2.stop();
  }
});

test('출처별 기록: 사이트에서 뺀 시간이 확장 프로그램이 잰 순공을 깎지 않음', async () => {
  const u = (await join('충북대학교', '두출처')).json;
  await beat(u, { via: 'ext', focusSec: 60, awaySec: 0 });
  await beat(u, { via: 'web', focusSec: 10, awaySec: 30 });
  const d = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.equal(d.focusSec, 60);
  // 두 곳이 같은 시간을 잰 경우에도 더하지 않음
  await beat(u, { via: 'web', focusSec: 60, awaySec: 30 });
  const d2 = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.ok(d2.focusSec <= 60 + 2, `두 출처가 더해짐: ${d2.focusSec}초`);
});

test('개인정보: 처리방침 동의·만 14세 확인 없이는 가입 불가', async () => {
  const base = { school: '충북대', nickname: '동의' };
  assert.equal((await api(srv.url, '/api/register', base)).status, 400);
  assert.equal((await api(srv.url, '/api/register', { ...base, agree: true })).status, 400);
  assert.equal((await api(srv.url, '/api/register', { ...base, age14: true })).status, 400);
  assert.equal((await api(srv.url, '/api/register', { ...base, agree: 'true', age14: 1 })).status, 400);
  assert.equal((await api(srv.url, '/api/register', { ...base, agree: true, age14: true })).status, 400, '비밀번호 없이 가입됨');
  assert.equal((await api(srv.url, '/api/register', { ...base, agree: true, age14: true, password: '1234' })).status, 200);
});

test('로그인: 이름 + 비밀번호(숫자 4자리도 됨), 이름 중복 불가', async () => {
  const u = (await api(srv.url, '/api/register', { agree: true, age14: true, school: '충북대', nickname: '로그인왕', password: '0427' })).json;
  assert.ok(u.token);
  assert.equal((await api(srv.url, '/api/register', { agree: true, age14: true, school: '서울대', nickname: ' 로그인 왕 ', password: '9999' })).status, 409, '띄어쓰기만 다른 이름이 중복 가입됨');
  assert.equal((await api(srv.url, '/api/register', { agree: true, age14: true, school: '충북대', nickname: '짧은비번', password: '123' })).status, 400, '3자리 비밀번호가 통과함');
  const r = await api(srv.url, '/api/login', { nickname: '로그인왕', password: '0427' });
  assert.equal(r.status, 200);
  assert.equal(r.json.userId, u.userId);
  assert.equal((await api(srv.url, '/api/login', { nickname: '로그인왕', password: '0428' })).status, 401);
  assert.equal((await api(srv.url, '/api/login', { nickname: '없는사람', password: '0427' })).status, 401);
  assert.equal((await api(srv.url, '/api/login', { nickname: 'seed-0001', password: 'seed-no-login' })).status, 401);
});

test('로그인: 최근에 로그인한 기기만 쓸 수 있음 (이전 기기는 401), 로그아웃하면 토큰 무효', async () => {
  await api(srv.url, '/api/register', { agree: true, age14: true, school: '충북대', nickname: '두기기', password: '5555' });
  const a = (await api(srv.url, '/api/login', { nickname: '두기기', password: '5555' })).json;
  const b = (await api(srv.url, '/api/login', { nickname: '두기기', password: '5555' })).json;
  assert.notEqual(a.token, b.token);
  assert.equal((await api(srv.url, '/api/me', { userId: a.userId, token: a.token })).status, 401, '이전 기기가 계속 쓸 수 있음');
  assert.equal((await api(srv.url, '/api/me', { userId: b.userId, token: b.token })).status, 200);
  assert.equal((await api(srv.url, '/api/logout', { userId: b.userId, token: b.token })).status, 200);
  assert.equal((await api(srv.url, '/api/me', { userId: b.userId, token: b.token })).status, 401, '로그아웃했는데 토큰이 살아 있음');
});

test('로그인: 비밀번호를 5번 틀리면 잠시 잠김 (맞는 비밀번호도 거부)', async () => {
  await api(srv.url, '/api/register', { agree: true, age14: true, school: '충북대', nickname: '잠금', password: '1111' });
  for (let i = 0; i < 5; i++) assert.equal((await api(srv.url, '/api/login', { nickname: '잠금', password: String(2000 + i) })).status, 401);
  assert.equal((await api(srv.url, '/api/login', { nickname: '잠금', password: '1111' })).status, 429);
});

test('한 달 대항전: 이번 달 점수 합계와 다음 달 1일 0시 마감 시각', async () => {
  const u = (await join('충북대학교', '한달러')).json;
  await beat(u, { focusSec: 60 });
  const day = (await api(srv.url, '/api/league?userId=' + u.userId)).json;
  const month = (await api(srv.url, '/api/league?period=month&userId=' + u.userId)).json;
  assert.equal(day.period, 'day');
  assert.equal(month.period, 'month');
  assert.equal(month.month, todayKey().slice(0, 7));
  const s = (lg) => lg.schools.find((x) => x.name === '충북대학교').score;
  assert.ok(s(month) >= s(day), '한 달 점수가 오늘 점수보다 작음');
  const end = new Date(month.ends + 9 * 3600000);
  assert.equal(end.getUTCDate(), 1, '마감이 1일이 아님');
  assert.equal(end.getUTCHours(), 0);
  assert.ok(month.ends > Date.now());
});

test('개인정보: 탈퇴하면 내 닉네임이 든 실시간 소식과 학교 등록 요청 기록도 지워짐', async () => {
  const u = (await join('없는탈퇴대학교', '소식주인')).json;
  await beat(u, { focusSec: 10, studying: true }); // '공부 모드를 켰어요' 소식
  let lg = (await api(srv.url, '/api/league')).json;
  assert.ok(JSON.stringify(lg).includes('소식주인'), '소식이 안 생김');
  assert.ok(!JSON.stringify(lg).includes(u.userId), '소식에 사용자 ID가 나감');
  assert.equal((await api(srv.url, '/api/delete', { userId: u.userId, token: u.token })).status, 200);
  lg = (await api(srv.url, '/api/league')).json;
  assert.ok(!JSON.stringify(lg).includes('소식주인'), '탈퇴했는데 닉네임이 든 소식이 남음');
  const rq = (await api(srv.url, '/api/admin/requests')).json.requests.find((r) => r.name === '없는탈퇴대학교');
  assert.equal(rq?.count || 0, 0, '학교 등록 요청자 목록에 남음');
});

test('개인정보: 처리방침 페이지에 보관 기간·국외 이전·문의처가 들어감', async () => {
  const s2 = await startServer({ env: { PRIVACY_CONTACT: 'build@example.com', RETENTION_DAYS: '365' } });
  try {
    const html = await (await fetch(s2.url + '/privacy')).text();
    for (const w of ['build@example.com', '365일', 'Supabase Inc.', '일본', '만 14세 미만', '거부하는 방법']) assert.ok(html.includes(w), w);
    assert.ok(!html.includes('{{'), '채우지 않은 자리가 남음');
  } finally {
    await s2.stop();
  }
});

test('FR7: 시간대별 이탈 횟수(dhours)를 저장하고, 합이 하루 이탈 횟수를 넘으면 받지 않음', async () => {
  const u = (await join('충북대학교', '이탈시간대')).json;
  const dh = new Array(24).fill(0);
  dh[14] = 2;
  await beat(u, { focusSec: 30, distractions: 2, dhours: dh });
  let d = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.deepEqual(d.dhours, dh);
  const bad = new Array(24).fill(0);
  bad[3] = 50;
  await beat(u, { focusSec: 40, distractions: 2, dhours: bad });
  d = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[todayKey()];
  assert.deepEqual(d.dhours, dh, '이탈 횟수보다 많은 시간대 기록을 받음');
});

test('관리자: 비밀번호(기본 1234)가 있어야 하고, 데모 데이터(시드 사용자)를 끄면 대항전에서 빠졌다가 켜면 돌아옴', async () => {
  const s = await startServer({ env: { SEED_USERS: '40' } });
  try {
    assert.equal((await api(s.url, '/api/admin/config', undefined, '')).status, 403, '비밀번호 없이 관리자 API가 열림');
    assert.equal((await api(s.url, '/api/admin/config', undefined, '0000')).status, 403, '틀린 비밀번호로 열림');
    assert.equal((await api(s.url, '/api/admin/requests', undefined, '')).status, 403);
    assert.equal((await fetch(s.url + '/admin')).status, 200, '관리자 페이지(비밀번호 입력 화면)는 열려야 함');
    const cfg = (await api(s.url, '/api/admin/config')).json;
    assert.equal(cfg.seeds, true);
    assert.equal(cfg.seedUsers, 40);
    //지난 기록으로 확인 (오늘은 시간대에 따라 시드가 아직 공부를 안 했을 수 있음)
    const y = new Date(Date.now() - 86400000);
    const date = todayKey(y);
    const people = async () => (await api(s.url, `/api/league?date=${date}`)).json.schools.reduce((n, x) => n + x.members, 0);
    const on = await people();
    assert.ok(on > 0, '시드 사용자가 대항전에 없음');
    assert.equal((await api(s.url, '/api/admin/config', { seeds: false })).json.seeds, false);
    assert.equal(await people(), 0, '데모 데이터를 껐는데 대항전에 남아 있음');
    await api(s.url, '/api/admin/config', { seeds: true });
    assert.equal(await people(), on, '다시 켰는데 돌아오지 않음');
  } finally { await s.stop(); }
});

test('관리자: 크롬 밖 프로그램도 공부로 치기는 기본 꺼짐이고 관리자만 바꿀 수 있으며, 대항전 응답으로 확장 프로그램에 전달됨', async () => {
  assert.equal((await api(srv.url, '/api/admin/config')).json.outsideStudy, false);
  assert.equal((await api(srv.url, '/api/league')).json.outsideStudy, false);
  assert.equal((await api(srv.url, '/api/admin/config', { outsideStudy: true }, '')).status, 403, '비밀번호 없이 바뀜');
  assert.equal((await api(srv.url, '/api/admin/config', { outsideStudy: true })).json.outsideStudy, true);
  assert.equal((await api(srv.url, '/api/league')).json.outsideStudy, true);
  await api(srv.url, '/api/admin/config', { outsideStudy: false });
  assert.equal((await api(srv.url, '/api/league')).json.outsideStudy, false);
});

test('안정성: 깨진 주소(%가 잘못된 것)를 받아도 서버가 꺼지지 않음', async () => {
  const r = await fetch(srv.url + '/app/%E0%A4%A');
  assert.equal(r.status, 404);
  assert.equal((await fetch(srv.url + '/api/health')).status, 200);    //그 뒤에도 계속 응답
});

test('과목별 기록: 본인만 저장, 그날 공부 시간보다 많으면 그 안으로 줄임, /api/me로 돌려받음', async () => {
  const u = (await join('충북대', '과목' + Date.now().toString(36).slice(-5))).json;
  const date = todayKey();
  await beat(u, { focusSec: 300, via: 'web' });
  const meDay = async () => (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json.days[date];
  const sec = (await meDay()).focusSec;
  assert.equal((await api(srv.url, '/api/subjects', { userId: u.userId, token: 'x', date, subj: { 확통: 10 } })).status, 401);
  assert.equal((await api(srv.url, '/api/subjects', { userId: u.userId, token: u.token, date, subj: { 확통: sec + 999, 영어: sec + 999 } })).status, 200);
  const sub = (await meDay()).subj;
  assert.ok(sub['확통'] + sub['영어'] <= sec, '그날 공부 시간보다 많이 저장됨');
  assert.equal((await api(srv.url, '/api/subjects', { userId: u.userId, token: u.token, date, subj: { '<b>확통</b>': Math.min(sec, 60) } })).status, 200);
  assert.deepEqual(Object.keys((await meDay()).subj), ['b확통/b']);
});

test('시드 데이터: 서울대가 1위, 충북대가 2위 (하루·한 달 모두, 가입자 한 명이 더해져도 뒤집히지 않을 만큼 차이)', async () => {
  const s = await startServer({ env: { SEED_USERS: '500' } });
  try {
    const y = todayKey(new Date(Date.now() - 86400000));
    for (const q of [`date=${y}`, 'period=month']) {
      const top = (await api(s.url, `/api/league?${q}`)).json.schools.sort((a, b) => b.score - a.score);
      assert.deepEqual(top.slice(0, 2).map((x) => x.name), ['서울대학교', '충북대학교'], q);
      assert.ok(top[0].score - top[1].score > 2000, `${q} 1·2위 차이 ${top[0].score - top[1].score}`);
    }
  } finally { await s.stop(); }
});

test('달력 일정: 저장하면 /api/me로 돌려받고, 이상한 값은 정리됨', async () => {
  const u = (await join('충북대', '일정테스트')).json;
  const r = await api(srv.url, '/api/plans', { userId: u.userId, token: u.token, at: Date.now(), plans: [{ id: 'a', date: '2026-12-14', end: '2026-12-18', title: '<b>기말</b>', kind: 'exam' }, { date: 'x', title: '', kind: 'zzz', end: '2026-01-01' }, { date: '2026-12-01', end: '2026-11-01', title: '거꾸로' }] });
  assert.equal(r.status, 200);
  const me = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json;
  assert.equal(me.plans.length, 3);
  assert.equal(me.plans[0].kind, 'exam');
  assert.equal(me.plans[0].end, '2026-12-18', '여러 날 일정의 끝 날짜가 저장 안 됨');
  assert.equal(me.plans[2].end, undefined, '끝이 시작보다 앞이면 하루 일정으로');
  assert.equal(me.plans[1].kind, 'etc');
  assert.match(me.plans[1].date, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(!me.plans[0].title.includes('<'));
});

test('관리자 예시 기록: 지난 주들을 채우고(오늘은 그대로), 지우기로 예시만 지움', async () => {
  const u = (await join('충북대', '예시계정')).json;
  await api(srv.url, '/api/heartbeat', { userId: u.userId, token: u.token, date: todayKey(), focusSec: 30 });
  assert.equal((await api(srv.url, '/api/admin/sample-history', { nickname: '예시계정', weeks: 10 }, 'wrong')).status, 403);
  const f = (await api(srv.url, '/api/admin/sample-history', { nickname: '예시계정', weeks: 10 })).json;
  assert.ok(f.days > 40, `채운 날이 너무 적음: ${f.days}`);
  const me = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json;
  const { finalizedWeeks } = await import('../extension/lib/grade.js');
  assert.ok(finalizedWeeks(me.days).length >= 10, '캠퍼스 건물(확정된 주)이 10개가 안 됨');
  assert.ok(me.days[todayKey()], '오늘 기록이 사라짐');
  const past = Object.keys(me.days).filter((k) => k < todayKey()).sort().at(-1);
  const lg = (await api(srv.url, `/api/league?date=${past}&userId=${u.userId}`)).json;
  assert.ok(!lg.users?.some((x) => x.nickname === '예시계정'), '예시 기록이 대항전 점수에 들어감');
  assert.equal(lg.schools.find((x) => x.name === '충북대학교')?.score || 0, 0, '예시 기록이 학교 점수에 더해짐');
  const c = (await api(srv.url, '/api/admin/sample-clear', { nickname: '예시계정' })).json;
  assert.equal(c.days, f.days);
  const me2 = (await api(srv.url, '/api/me', { userId: u.userId, token: u.token })).json;
  assert.deepEqual(Object.keys(me2.days), [todayKey()]);
});
