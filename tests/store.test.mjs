// 기록 저장소: Supabase에 저장하면 서버가 재시작·재배포돼도 기록이 남는지 (가짜 Supabase REST로 확인)
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, startFakeSupabase, api, todayKey } from './helpers.mjs';

let sb;
before(async () => (sb = await startFakeSupabase()));
after(async () => sb.stop());
const env = () => ({ SUPABASE_URL: sb.url, SUPABASE_SECRET_KEY: sb.key });
const me = (srv, u) => api(srv.url, '/api/me', { userId: u.userId, token: u.token });

test('Supabase 저장: 서버를 껐다 켜도 계정·오늘 기록·학교 요청이 그대로 남음', async () => {
  const s1 = await startServer({ env: env() });
  const u = (await api(s1.url, '/api/register', { agree: true, age14: true, school: '충북대', dept: '소프트웨어학부', nickname: '재시작' })).json;
  const odd = (await api(s1.url, '/api/register', { agree: true, age14: true, school: '없는대학교', nickname: '요청자' })).json;
  await api(s1.url, '/api/heartbeat', { userId: u.userId, token: u.token, date: todayKey(), focusSec: 40, combos: 0 });
  const before = (await me(s1, u)).json.days[todayKey()];
  assert.ok(before.focusSec > 0);
  await s1.stop(); // 재배포처럼 SIGTERM → 남은 변경 저장 후 종료
  assert.match(s1.log(), /Supabase/);

  const s2 = await startServer({ env: env() }); // 새 서버 (DATA_DIR도 새 빈 폴더)
  try {
    const r = await me(s2, u);
    assert.equal(r.status, 200, '재시작 뒤 로그인 실패');
    assert.equal(r.json.days[todayKey()].focusSec, before.focusSec);
    assert.equal((await me(s2, odd)).status, 200);
    const admin = (await api(s2.url, '/api/admin/requests')).json; // 127.0.0.1 이라 관리 권한
    assert.ok(JSON.stringify(admin).includes('없는대학교'), '학교 등록 요청이 사라짐');
  } finally {
    await s2.stop();
  }
});

test('Supabase 저장: 토큰은 해시로만 저장되고, 탈퇴하면 그 사람 기록이 지워짐', async () => {
  const s1 = await startServer({ env: env() });
  try {
    const u = (await api(s1.url, '/api/register', { agree: true, age14: true, school: '충북대', nickname: '탈퇴' })).json;
    await api(s1.url, '/api/heartbeat', { userId: u.userId, token: u.token, date: todayKey(), focusSec: 10 });
    await new Promise((r) => setTimeout(r, 1600)); // 저장(1초 모아서) 기다림
    const row = sb.tables.build_users.get(u.userId);
    assert.ok(row, 'Supabase에 사용자가 저장되지 않음');
    assert.ok(!JSON.stringify(row).includes(u.token), '토큰 원문이 저장됨');
    assert.ok([...sb.tables.build_days.values()].some((d) => d.user_id === u.userId));

    assert.equal((await api(s1.url, '/api/delete', { userId: u.userId, token: u.token })).status, 200);
    await new Promise((r) => setTimeout(r, 1600));
    assert.equal(sb.tables.build_users.has(u.userId), false);
    assert.ok(![...sb.tables.build_days.values()].some((d) => d.user_id === u.userId), '탈퇴했는데 하루 기록이 남음');
  } finally {
    await s1.stop();
  }
});

test('Supabase 저장: 바뀐 행만 올림 (변화가 없으면 쓰지 않음)', async () => {
  const s1 = await startServer({ env: env() });
  try {
    const u = (await api(s1.url, '/api/register', { agree: true, age14: true, school: '충북대', nickname: '변경분' })).json;
    await new Promise((r) => setTimeout(r, 1600));
    sb.calls.length = 0;
    await api(s1.url, '/api/heartbeat', { userId: u.userId, token: u.token, date: todayKey(), focusSec: 5 });
    await new Promise((r) => setTimeout(r, 1600));
    const posts = sb.calls.filter((c) => c.startsWith('POST'));
    assert.ok(posts.includes('POST build_days'));
    assert.ok(!posts.includes('POST build_users'), '바뀌지 않은 사용자 표까지 다시 씀');
  } finally {
    await s1.stop();
  }
});

test('Supabase 저장: 비밀 키가 틀리면 빈 기록으로 시작하지 않고 서버가 뜨지 않음', async () => {
  await assert.rejects(startServer({ env: { SUPABASE_URL: sb.url, SUPABASE_SECRET_KEY: 'wrong' } }), /서버가 뜨지 않았어요/);
});

test('파일 저장: Supabase 설정이 없으면 예전처럼 db.json에 저장', async () => {
  const s = await startServer();
  try {
    assert.match(s.log(), /파일/);
  } finally {
    await s.stop();
  }
});

test('개인정보: 마지막 이용 후 보관 기간이 지난 계정은 서버가 시작할 때 자동 삭제', async () => {
  const old = 'old-user-1', fresh = 'fresh-user-1';
  const ago = (d) => new Date(Date.now() - d * 86400000 + 9 * 3600000).toISOString().slice(0, 10);
  sb.tables.build_users.set(old, { id: old, data: { tokenHash: 'x', school: '충북대학교', nickname: '오래됨', createdAt: Date.now() - 500 * 86400000, lastDay: ago(400) } });
  sb.tables.build_users.set(fresh, { id: fresh, data: { tokenHash: 'y', school: '충북대학교', nickname: '최근', createdAt: Date.now() - 500 * 86400000, lastDay: ago(10) } });
  sb.tables.build_days.set(ago(400) + '|' + old, { date: ago(400), user_id: old, data: { focusSec: 100 } });
  const s = await startServer({ env: { ...env(), RETENTION_DAYS: '365' } });
  try {
    await new Promise((r) => setTimeout(r, 1600));
    assert.equal(sb.tables.build_users.has(old), false, '1년 넘게 안 쓴 계정이 남음');
    assert.ok(![...sb.tables.build_days.values()].some((d) => d.user_id === old), '그 계정의 기록이 남음');
    assert.equal(sb.tables.build_users.has(fresh), true, '최근 쓴 계정까지 지움');
  } finally {
    await s.stop();
  }
});
