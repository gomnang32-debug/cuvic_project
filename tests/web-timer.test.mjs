// 3) 웹 타이머 테스트 — 실제 브라우저(Chromium)로 사이트를 열고 가입 → 측정 → 탭 이탈을 확인
// 시간은 Playwright의 가짜 시계(page.clock)로 빨리 감아서 몇 초 만에 끝냄.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { startServer, api, todayKey } from './helpers.mjs';

let srv, browser;
before(async () => {
  srv = await startServer();
  browser = await chromium.launch();
});
after(async () => {
  await browser?.close();
  await srv?.stop();
});

/** 사이트를 열고 화면에서 직접 가입 (가입하면 바로 공부가 시작됨) */
async function openAndJoin(nick = '테스트' + Math.random().toString(36).slice(2, 8)) {
  const page = await browser.newPage();
  // 이 탭이 '보고 있는 탭'인지 여부를 테스트에서 조절할 수 있게 함 (실제 탭 전환 대신)
  await page.addInitScript(() => {
    //자리 확인 간격 테스트는 25분 기준 (기본값은 1시간)
    if (!localStorage.getItem('build-web-settings')) localStorage.setItem('build-web-settings', JSON.stringify({ checkMin: 25, v: 2 }));
    window.__focus = true;
    document.hasFocus = () => window.__focus;
  });
  await page.clock.install();
  await page.goto(srv.url + '/#join');                                   //첫 화면은 게스트 대항전이라 가입 화면으로 바로 감
  await page.fill('#school', '충북대');
  await page.press('#school', 'Tab'); // 칸을 벗어나면 공식 이름으로 바뀜
  await page.fill('#nick', nick);
  await page.fill('#pw', '1234');
  await page.check('#terms');
  await page.check('#agree');
  await page.check('#age14');
  await page.click('#joinBtn');
  //가입하면 대항전 화면으로 가고, 그 아래 '오늘의 공부'에서 공부가 시작된 게 보임
  await page.waitForFunction(() => document.querySelector('#mGo')?.textContent === '공부 멈추기');
  await page.evaluate(() => (location.hash = '#study'));
  await page.waitForFunction(() => document.querySelector('#go')?.textContent === '공부 멈추기');
  return page;
}
//브라우저 기록은 계정마다 따로: 'build-web-days:<userId>' (게스트는 ':guest')
const ownKey = (base) => `${base}:${(JSON.parse(localStorage.getItem('build-account') || 'null') || { userId: 'guest' }).userId}`;
const days = (page) => page.evaluate((f) => JSON.parse(localStorage.getItem(new Function('base', `return (${f})(base)`)('build-web-days')) || '{}'), ownKey.toString());
//테스트 중에 자정을 넘기면(밤 11시 반 이후에 돌리면) 기록이 이틀로 나뉘므로 날짜별 값을 더함
const todayOf = async (page) => {
  const all = Object.values(await days(page));
  if (!all.length) return { focusSec: 0, distractions: 0 };
  const sum = (k) => all.reduce((a, d) => a + (d[k] || 0), 0);
  return { ...all[0], focusSec: sum('focusSec'), awaySec: sum('awaySec'), distractions: sum('distractions') };
};
/** 탭을 벗어남 / 돌아옴 흉내 */
const leave = (page) => page.evaluate(() => { window.__focus = false; window.dispatchEvent(new Event('blur')); });
const back = (page) => page.evaluate(() => { window.__focus = true; window.dispatchEvent(new Event('focus')); });

test('FR3 웹 타이머: 가입 후 이 탭을 보고 있는 동안 순공 시간이 쌓임', async () => {
  const page = await openAndJoin('웹측정');
  await page.clock.runFor(20_000);
  const d = await todayOf(page);
  assert.ok(d.focusSec >= 15 && d.focusSec <= 25, `20초 뒤 순공 ${d.focusSec}초`);
  await page.close();
});

test('FR3 웹 타이머: 다른 탭·창으로 가면 멈추고, 돌아오면 다시 흐름', async () => {
  const page = await openAndJoin('웹이탈');
  await page.clock.runFor(10_000);
  const t1 = (await todayOf(page)).focusSec;
  await leave(page);
  await page.clock.runFor(20_000); // 20초 동안 다른 곳에 있음
  const t2 = (await todayOf(page)).focusSec;
  assert.ok(t2 - t1 <= 1, `벗어난 동안에도 ${t2 - t1}초가 쌓임`);
  await back(page);
  await page.clock.runFor(10_000);
  const t3 = (await todayOf(page)).focusSec;
  assert.ok(t3 - t2 >= 8, `돌아온 뒤 ${t3 - t2}초만 쌓임`);
  await page.close();
});

test('FR4 웹 타이머: 30초 넘게 벗어나면 이탈 1회, 30초 미만은 이탈 아님', async () => {
  const page = await openAndJoin('웹30초');
  await page.clock.runFor(3_000);
  await leave(page);
  await page.clock.runFor(10_000);
  await back(page);
  await page.clock.runFor(6_000);
  assert.equal((await todayOf(page)).distractions, 0, '10초 이탈이 이탈로 잡힘');
  await leave(page);
  await page.clock.runFor(31_000);
  await back(page);
  await page.clock.runFor(6_000);
  assert.equal((await todayOf(page)).distractions, 1, '31초 이탈이 이탈로 안 잡힘');
  await page.close();
});

test('FR4 웹 타이머: 25분 동안 입력이 없으면 "아직 공부 중인가요?"를 묻고, 5분 답이 없으면 멈춤', async () => {
  const page = await openAndJoin('웹자리비움');
  await page.clock.runFor(25 * 60_000 + 2_000);
  await assert.doesNotReject(page.waitForSelector('#modal:not([hidden]) >> text=아직 공부 중인가요?', { timeout: 3000 }));
  const before = (await todayOf(page)).focusSec;
  await page.clock.runFor(5 * 60_000 + 2_000);
  assert.equal(await page.textContent('#go'), '공부 시작', '5분 뒤에도 멈추지 않음');
  const afterSec = (await todayOf(page)).focusSec;
  assert.ok(afterSec - before <= 2, `물어보는 동안에도 ${afterSec - before}초가 쌓임`);
  await page.close();
});

test('FR6 웹 타이머: 공부한 시간이 서버(학교 대항전)에 보고됨', async () => {
  const page = await openAndJoin('웹보고');
  await page.clock.runFor(35_000); // 30초마다 서버로 보고
  const acc = await page.evaluate(() => JSON.parse(localStorage.getItem('build-account')));
  // 서버 쪽 기록이 생길 때까지 잠깐 기다림 (실제 네트워크 요청)
  let d;
  for (let i = 0; i < 20 && !(d?.focusSec > 0); i++) {
    d = (await api(srv.url, '/api/me', { userId: acc.userId, token: acc.token })).json.days?.[todayKey()];
    if (!(d?.focusSec > 0)) await new Promise((r) => setTimeout(r, 200));
  }
  assert.ok(d && d.focusSec > 0, '서버에 오늘 기록이 없음');
  assert.equal(acc.school, '충북대학교');
  await page.close();
});

test('FR4 웹 타이머: "아직 공부 중인가요?"에 답이 없으면 마지막 입력 이후 시간은 순공에서 뺌', async () => {
  const page = await openAndJoin('웹무응답');
  await page.clock.runFor(25 * 60_000 + 2_000);
  await page.waitForSelector('#modal:not([hidden]) >> text=아직 공부 중인가요?', { timeout: 3000 });
  await page.clock.runFor(5 * 60_000 + 2_000);
  const d = await todayOf(page);
  // 가입(마지막 입력) 뒤 25분은 자리에 없던 시간 → 순공에서 빠지고 '뺀 시간'으로 옮겨짐
  assert.ok(d.focusSec <= 5, `답이 없었는데 순공 ${d.focusSec}초가 남음`);
  assert.ok(d.awaySec >= 24 * 60, `뺀 시간이 ${d.awaySec}초`);
  await page.close();
});

test('FR4 웹 타이머: "계속 공부하기"를 누르면 그 시간은 그대로 인정', async () => {
  const page = await openAndJoin('웹계속');
  await page.clock.runFor(25 * 60_000 + 2_000);
  await page.click('#chkYes');
  const d = await todayOf(page);
  assert.ok(d.focusSec >= 24 * 60, `계속을 눌렀는데 순공이 ${d.focusSec}초`);
  assert.ok(!d.awaySec, '계속을 눌렀는데 뺀 시간이 생김');
  await page.close();
});

test('FR4 웹 타이머: 자리 확인 창에 늦게 답해도 탭 이탈로 세지 않음', async () => {
  const page = await openAndJoin('웹늦은답');
  await page.clock.runFor(25 * 60_000 + 2_000);
  await page.waitForSelector('#modal:not([hidden])');
  await page.clock.runFor(60_000); // 1분 뒤에 답함
  await page.click('#chkYes');
  await page.clock.runFor(3_000);
  assert.equal((await todayOf(page)).distractions, 0, '자리 확인 시간이 이탈 1회로 기록됨');
  await page.close();
});

test('가입: 개인정보 처리방침 동의·만 14세 확인 없이는 가입되지 않음', async () => {
  const page = await browser.newPage();
  await page.goto(srv.url + '/#join');
  await page.fill('#school', '충북대');
  await page.press('#school', 'Tab');
  await page.fill('#nick', '동의안함');
  await page.fill('#pw', '1234');
  await page.click('#joinBtn');
  await page.waitForTimeout(300);
  assert.match(await page.textContent('#err'), /이용약관/);
  await page.check('#terms');
  await page.click('#joinBtn');
  await page.waitForTimeout(300);
  assert.match(await page.textContent('#err'), /처리방침/);
  await page.check('#agree');
  await page.click('#joinBtn');
  await page.waitForTimeout(300);
  assert.match(await page.textContent('#err'), /14세/);
  assert.equal(await page.evaluate(() => localStorage.getItem('build-account')), null);
  await page.close();
});

test('대항전: 오른쪽 위 스위치로 하루 ↔ 한 달 전환, 고른 것은 기억', async () => {
  const page = await openAndJoin('스위치');
  await page.evaluate(() => (location.hash = '#battle'));
  await page.waitForSelector('.pswitch button[data-period="month"]');
  assert.match(await page.textContent('.hero .tagl'), /오늘의 학교 대항전/);
  await page.click('.pswitch button[data-period="month"]');
  assert.match(await page.textContent('.hero .tagl'), /월 학교 대항전/);
  assert.match(await page.textContent('.hero .right .lbl'), /이번 달 판 마감까지/);
  assert.match(await page.textContent('#cd'), /^\d+일 \d\d:\d\d:\d\d$|^\d\d:\d\d:\d\d$/);
  await page.reload();
  await page.evaluate(() => (location.hash = '#battle'));
  await page.waitForSelector('.pswitch button.on');
  assert.equal(await page.getAttribute('.pswitch button.on', 'data-period'), 'month', '고른 기간을 기억하지 못함');
  await page.close();
});

test('로그인: 상단 로그아웃 → 이름+비밀번호로 다시 로그인, 다른 곳에서 로그인하면 이 기기는 로그아웃', async () => {
  const page = await openAndJoin('재로그인');
  page.on('dialog', (d) => d.accept());
  await page.click('#logoutTop');
  await page.waitForSelector('#joinTop:not([hidden])');                  //로그아웃하면 게스트로 돌아감
  await page.click('#joinTop');
  await page.waitForSelector('#joinBtn');
  await page.click('#loginBtn');
  await page.fill('#lgName', '재로그인');
  await page.fill('#lgPw', '9999');
  await page.click('#lgGo');
  await page.waitForFunction(() => /맞지 않아요/.test(document.querySelector('#lgErr')?.textContent || ''));
  await page.fill('#lgPw', '1234');
  await page.click('#lgGo');
  await page.waitForSelector('#logoutTop:not([hidden])');
  const acc = await page.evaluate(() => JSON.parse(localStorage.getItem('build-account')));
  assert.equal(acc.nickname, '재로그인');
  //다른 기기에서 로그인 → 이 페이지는 다음 서버 요청에서 로그아웃됨
  const r = await fetch(srv.url + '/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nickname: '재로그인', password: '1234' }) });
  assert.equal(r.status, 200);
  await page.clock.runFor(61_000);
  await page.waitForSelector('#joinTop:not([hidden])', { timeout: 5000 });
  assert.match(await page.textContent('#toast'), /다른 곳에서 로그인/);
  await page.close();
});

test('FR7 웹 타이머: 이탈하면 그 시간대에 기록되고, 내 기록 화면에 요일별·시간대별 이탈 그래프가 나옴', async () => {
  const page = await openAndJoin('이탈그래프');
  await page.clock.runFor(3_000);
  const hourAtLeave = await page.evaluate(() => (new Date(Date.now() + 9 * 3600000)).getUTCHours());
  await leave(page);
  await page.clock.runFor(31_000);
  await back(page);
  await page.clock.runFor(6_000);
  const d = await todayOf(page);
  assert.equal(d.distractions, 1);
  assert.equal(d.dhours?.[hourAtLeave], 1, '이탈한 시간대에 기록되지 않음');
  await page.evaluate(() => (location.hash = '#me'));
  await page.waitForSelector('.dbars');
  assert.match(await page.textContent('.dlabel'), /이번 주 1회/);
  assert.equal(await page.locator('.dheat i').count(), 24);
  assert.match(await page.textContent('.dnote'), new RegExp(`${hourAtLeave}시`));
  await page.close();
});

test('게스트: 가입 없이 첫 화면(대항전)에서 공부 시작 → 기록·학점·이탈 그래프·캠퍼스가 이 브라우저에만 쌓임', async () => {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.__focus = true;
    document.hasFocus = () => window.__focus;
  });
  await page.clock.install();
  const posted = [];
  page.on('request', (r) => { if (r.method() === 'POST') posted.push(new URL(r.url()).pathname); });
  await page.goto(srv.url + '/');
  //첫 화면 = 대항전, 바로 아래 '오늘의 공부'
  await page.waitForSelector('#hero');
  await page.waitForSelector('#studySlot #mini');
  assert.equal(await page.isVisible('#joinTop'), true, '게스트인데 가입 / 로그인 버튼이 없음');
  assert.equal(await page.isVisible('#logoutTop'), false);
  assert.equal(await page.locator('#who .av').count(), 0, '이름 옆 동그라미가 남아 있음');
  assert.doesNotMatch(await page.textContent('#nav'), /LIVE/);
  assert.doesNotMatch(await page.textContent('.hero .tagl'), /LIVE/);
  assert.equal(await page.isVisible('#joinNow'), true, '대항전에 가입 안내가 없음');
  await page.click('#mGo');
  await page.waitForFunction(() => document.querySelector('#mGo')?.textContent === '공부 멈추기');
  await page.clock.runFor(20_000);
  assert.match(await page.textContent('#mT'), /^00:00:(1[5-9]|2\d)/);
  await leave(page);
  await page.clock.runFor(31_000);
  await back(page);
  await page.clock.runFor(35_000);
  const d = await todayOf(page);
  assert.ok(d.focusSec >= 40, `게스트 순공 ${d.focusSec}초`);
  assert.equal(d.distractions, 1);
  assert.equal(await page.evaluate(() => localStorage.getItem('build-account')), null);
  assert.deepEqual(posted, [], `게스트인데 서버로 보냄: ${posted}`);
  await page.evaluate(() => (location.hash = '#me'));
  await page.waitForSelector('.dbars');
  assert.match(await page.textContent('.dlabel'), /이번 주 1회/);
  await page.evaluate(() => (location.hash = '#campus'));
  await page.waitForSelector('.campus .iso-campus img');
  await page.evaluate(() => (location.hash = '#settings'));
  await page.waitForSelector('#goJoin');
  assert.equal(await page.inputValue('#checkMin'), '60', '자리 확인 간격 기본값이 1시간이 아님');
  //가입 화면에서 둘러보기로 돌아갈 수 있음
  await page.click('#goJoin');
  await page.waitForSelector('#guestBtn');
  await page.click('#guestBtn');
  await page.waitForSelector('#hero');
  await page.close();
});

test('공부하기: "초기화"는 큰 시계만 0으로, 오늘 누적 기록은 그대로 · 하루 목표를 이 화면에서 바꿈', async () => {
  const page = await openAndJoin();
  await page.clock.runFor(30_000);
  const before = (await todayOf(page)).focusSec;
  assert.ok(before >= 25);
  await page.click('#resetT');
  assert.match(await page.textContent('#bigT'), /^00:00:0\d/);
  assert.match(await page.textContent('#dayTotal'), /오늘 합계/);
  await page.clock.runFor(10_000);
  assert.match(await page.textContent('#bigT'), /^00:00:(0[8-9]|1\d)/);
  assert.ok((await todayOf(page)).focusSec >= before + 8, '누적 기록이 줄어듦');
  await page.selectOption('#goalSel', '360');
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('build-web-settings')).goalMin), 360);
  await page.close();
});

test('자리 확인 간격: 예전 기본값(25분)으로 저장된 브라우저도 1시간으로 바뀌고, "끄기"를 고르면 묻지 않음', async () => {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('x')) { localStorage.setItem('build-web-settings', JSON.stringify({ checkMin: 25 })); sessionStorage.setItem('x', '1'); }
    window.__focus = true;
    document.hasFocus = () => window.__focus;
  });
  await page.clock.install();
  await page.goto(srv.url + '/#settings');
  await page.waitForSelector('#checkMin');
  assert.equal(await page.inputValue('#checkMin'), '60');
  await page.selectOption('#checkMin', '0');
  await page.evaluate(() => (location.hash = '#study'));
  await page.click('#go');
  await page.clock.runFor(130 * 60_000);
  assert.equal(await page.locator('#chkYes').count(), 0, '끄기로 했는데 자리 확인 창이 뜸');
  assert.equal(await page.textContent('#go'), '공부 멈추기');
  await page.close();
});

test('공부하기: 오늘 할 일 추가·체크·지우기, 새로고침해도 남고, 끝낸 일은 다음 날 정리', async () => {
  const page = await browser.newPage();
  await page.goto(srv.url + '/#study');
  await page.waitForSelector('#todoIn');
  for (const t of ['자료구조 과제', '확통 3장 복습']) { await page.fill('#todoIn', t); await page.press('#todoIn', 'Enter'); }
  assert.equal(await page.locator('.todo-list li').count(), 2);
  await page.check('.todo-list li:first-child input[type=checkbox]');
  assert.match(await page.textContent('#todo .ph'), /1\/2/);
  await page.reload();
  await page.waitForSelector('.todo-list li');
  assert.equal(await page.locator('.todo-list li.done').count(), 1, '새로고침하면 체크가 사라짐');
  await page.click('.todo-list li:last-child .todo-del');
  assert.equal(await page.locator('.todo-list li').count(), 1);
  //어제 끝낸 일은 정리, 못 끝낸 일은 남음
  await page.evaluate((f) => localStorage.setItem(new Function('base', `return (${f})(base)`)('build-todos'), JSON.stringify([{ id: 'a', text: '어제 끝냄', done: true, doneDate: '2000-01-01' }, { id: 'b', text: '아직 남음', done: false }])), ownKey.toString());
  await page.reload();
  await page.waitForSelector('.todo-list li');
  assert.deepEqual(await page.locator('.todo-list li span').allTextContents(), ['아직 남음']);
  await page.close();
});

test('과목별 타이머: 과목을 고르고 공부하면 그 과목에 쌓이고, 내 기록에 과목별·달력으로 보임 · 가입하면 서버에도 저장', async () => {
  const page = await openAndJoin();
  await page.click('#subjEdit');
  for (const n of ['자료구조', '확통']) { await page.fill('#sbIn', n); await page.press('#sbIn', 'Enter'); }
  await page.click('#sbDone');
  await page.click('[data-subj="자료구조"]');
  await page.clock.runFor(70_000);
  await page.click('[data-subj="확통"]');
  await page.clock.runFor(130_000);
  const log = await page.evaluate((f) => JSON.parse(localStorage.getItem(new Function('base', `return (${f})(base)`)('build-subjects'))).log, ownKey.toString());
  const t = Object.values(log)[0];
  assert.ok(t['자료구조'] >= 60 && t['자료구조'] < 80, `자료구조 ${t['자료구조']}`);
  assert.ok(t['확통'] >= 120, `확통 ${t['확통']}`);
  assert.match(await page.textContent('[data-subj="확통"]'), /2분/);
  await page.evaluate(() => (location.hash = '#me'));
  await page.waitForSelector('.subj-bars .sb');
  assert.deepEqual(await page.locator('.subj-bars .nm').allTextContents(), ['확통', '자료구조']);
  assert.ok(await page.locator('.cal .cal-c.today').count() === 1, '달력에 오늘 칸이 없음');
  //1분마다 서버로 보냄
  await page.clock.runFor(61_000);
  const acc = await page.evaluate(() => JSON.parse(localStorage.getItem('build-account')));
  const me = await (await fetch(srv.url + '/api/me', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: acc.userId, token: acc.token }) })).json();
  const day = Object.values(me.days).find((d) => d.subj);
  assert.ok(day && '확통' in day.subj, '과목 기록이 서버에 저장되지 않음');  //테스트는 시계를 빨리 돌려서 서버가 인정한 시간이 짧음
  await page.close();
});

test('D-day: 공부하기 화면에서 시험 날짜를 넣으면 D-N으로 보임', async () => {
  const page = await browser.newPage();
  await page.goto(srv.url + '/#study');
  await page.click('#ddays [data-dd]');
  const d = new Date(Date.now() + 9 * 3600e3 + 5 * 86400e3).toISOString().slice(0, 10);
  await page.fill('#ddName', '기말고사');
  await page.fill('#ddDate', d);
  await page.click('#ddForm button[type=submit]');
  await page.click('#ddDone');
  assert.match(await page.textContent('#ddays'), /기말고사\s*D-5/);
  await page.reload();
  await page.waitForSelector('#ddays .dday');
  assert.match(await page.textContent('#ddays'), /기말고사\s*D-5/);
  await page.close();
});

test('오늘 할 일 체크리스트: 가입한 사람은 서버에 저장돼서 다른 컴퓨터에서 로그인해도 보임', async () => {
  const nick = '할일' + Math.random().toString(36).slice(2, 6);
  const page = await openAndJoin(nick);
  await page.fill('#todoIn', '운영체제 과제');
  await page.press('#todoIn', 'Enter');
  await page.check('.todo-list li:first-child input[type=checkbox]');
  await page.clock.runFor(2000);                                         //모아서 보내기
  await page.waitForTimeout(500);
  //다른 컴퓨터(새 브라우저)에서 로그인
  const ctx = await browser.newContext();
  const p2 = await ctx.newPage();
  await p2.goto(srv.url + '/#join');
  await p2.click('#loginBtn');
  await p2.fill('#lgName', nick);
  await p2.fill('#lgPw', '1234');
  await p2.click('#lgGo');
  await p2.waitForSelector('#logoutTop:not([hidden])');
  await p2.evaluate(() => (location.hash = '#study'));
  await p2.waitForSelector('.todo-list li');
  assert.deepEqual(await p2.locator('.todo-list li span').allTextContents(), ['운영체제 과제']);
  assert.equal(await p2.locator('.todo-list li.done').count(), 1);
  await ctx.close();
  await page.close();
});

test('확장 프로그램이 지운 계정을 넘겨줘도 받지 않고(화면 깜빡임 방지), 확장 프로그램에 그 계정을 놓으라고 알림', async () => {
  const page = await browser.newPage();
  await page.addInitScript(() => {
    window.__sent = [];
    window.addEventListener('message', (e) => { if (e.data?.source === 'build-site') window.__sent.push(e.data); });
  });
  await page.goto(srv.url + '/#battle');
  await page.waitForSelector('#joinTop:not([hidden])');
  for (let k = 0; k < 3; k++) {
    await page.evaluate(() => window.postMessage({ source: 'build-ext', type: 'account', account: { userId: 'gone', token: 'deleted', school: '충북대학교', nickname: '지운계정' } }, location.origin));
    await page.waitForTimeout(400);
  }
  assert.equal(await page.isVisible('#joinTop'), true, '지운 계정으로 로그인됨');
  assert.equal(await page.evaluate(() => localStorage.getItem('build-account')), null);
  const unl = await page.evaluate(() => window.__sent.filter((m) => m.type === 'unlink').map((m) => m.userId));
  assert.deepEqual(unl, ['gone'], '확장 프로그램에 계정을 놓으라고 한 번만 알려야 함');
  await page.close();
});

test('과목을 고르면 큰 시계가 그 과목 시간(처음엔 0초)으로 바뀌고, 과목마다 따로 흐름', async () => {
  const page = await openAndJoin();
  await page.clock.runFor(30_000);                                        //'전체'로 30초
  await page.click('#subjEdit');
  for (const n of ['자료구조', '알고리즘']) { await page.fill('#sbIn', n); await page.press('#sbIn', 'Enter'); }
  await page.click('#sbDone');
  await page.click('[data-subj="자료구조"]');
  assert.match(await page.textContent('#bigT'), /^00:00:00/, '새 과목인데 0초부터 시작하지 않음');
  assert.match(await page.textContent('#bigLbl'), /자료구조/);
  assert.match(await page.textContent('#dayTotal'), /오늘 합계 0:00:3\d|오늘 합계 00:00:3\d|오늘 합계/);
  await page.clock.runFor(20_000);
  assert.match(await page.textContent('#bigT'), /^00:00:(1[89]|2\d)/);
  await page.click('[data-subj="알고리즘"]');
  assert.match(await page.textContent('#bigT'), /^00:00:00/);
  await page.clock.runFor(10_000);
  assert.match(await page.textContent('#bigT'), /^00:00:(0[89]|1\d)/);
  await page.click('[data-subj="자료구조"]');                             //돌아오면 자료구조 시간 그대로
  assert.match(await page.textContent('#bigT'), /^00:00:(1[89]|2\d)/);
  await page.click('[data-subj=""]');                                     //'전체'는 오늘 합계
  assert.match(await page.textContent('#bigT'), /^00:0(0:5\d|1:0\d)/);  //30+20+10초
  await page.close();
});

test('법: 하단에 대학과 관계없음 안내와 약관 링크, 이용약관 페이지, 글꼴은 직접 제공', async () => {
  const page = await browser.newPage();
  const ext = [];
  page.on('request', (r) => { if (!r.url().startsWith(srv.url)) ext.push(r.url()); });
  await page.goto(srv.url + '/#battle');
  await page.waitForSelector('.site-foot');
  assert.match(await page.textContent('.site-foot'), /관계없는 학생 프로젝트/);
  assert.equal(ext.filter((u) => /googleapis|gstatic/.test(u)).length, 0, 'Google Fonts로 요청이 나감');
  const t = await (await fetch(srv.url + '/terms')).text();
  assert.match(t, /이용약관/);
  assert.ok(!t.includes('{{'), '약관에 채워지지 않은 자리가 남음');
  const f = await fetch(srv.url + '/fonts/fonts.css');
  assert.equal(f.status, 200);
  await page.close();
});

test('계정마다 따로: 같은 브라우저에서 다른 계정으로 로그인하면 앞 계정의 할 일·일정·D-day가 안 보이고, 그 계정 서버에도 안 들어감', async () => {
  const A = '계정A' + Math.random().toString(36).slice(2, 5), B = '계정B' + Math.random().toString(36).slice(2, 5);
  //B를 먼저 만들어 둠 (다른 브라우저에서)
  const ctx = await browser.newContext();
  const pb = await ctx.newPage();
  await pb.goto(srv.url + '/#join');
  await pb.fill('#school', '충북대'); await pb.press('#school', 'Tab');
  await pb.fill('#nick', B); await pb.fill('#pw', '1234');
  await pb.check('#terms'); await pb.check('#agree'); await pb.check('#age14');
  await pb.click('#joinBtn');
  await pb.waitForSelector('#logoutTop:not([hidden])');
  await ctx.close();
  //이 브라우저에서 A로 가입하고 할 일·D-day·일정을 넣음
  const page = await openAndJoin(A);
  await page.fill('#todoIn', 'A의 할 일'); await page.press('#todoIn', 'Enter');
  await page.click('#ddays [data-dd]');
  await page.fill('#ddName', 'A시험'); await page.fill('#ddDate', '2099-01-05'); await page.click('#ddForm button');
  await page.click('#ddDone');
  await page.evaluate(() => {
    const k = 'build-plans:' + JSON.parse(localStorage.getItem('build-account')).userId;
    localStorage.setItem(k, JSON.stringify([{ id: 'p1', date: '2099-01-03', title: 'A일정', kind: 'exam' }]));
    localStorage.setItem(k + '-at', String(Date.now()));
  });
  await page.clock.runFor(2000); await page.waitForTimeout(400);
  //로그아웃 → B로 로그인
  page.on('dialog', (d) => d.accept());
  await page.click('#logoutTop');
  await page.waitForSelector('#joinTop:not([hidden])');
  await page.evaluate(() => (location.hash = '#join'));
  await page.click('#loginBtn');
  await page.fill('#lgName', B); await page.fill('#lgPw', '1234'); await page.click('#lgGo');
  await page.waitForSelector('#logoutTop:not([hidden])');
  await page.evaluate(() => (location.hash = '#study'));
  await page.waitForSelector('#todo');
  await page.clock.runFor(2000); await page.waitForTimeout(400);
  assert.equal(await page.locator('.todo-list li').count(), 0, 'B 계정에 A의 할 일이 보임');
  assert.ok(!/A시험/.test(await page.textContent('#ddays')), 'B 계정에 A의 D-day가 보임');
  //B의 서버 기록에도 A의 것이 들어가지 않음
  const acc = await page.evaluate(() => JSON.parse(localStorage.getItem('build-account')));
  const me = await (await fetch(srv.url + '/api/me', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: acc.userId, token: acc.token }) })).json();
  assert.equal(me.todos.length, 0); assert.equal(me.plans.length, 0); assert.equal(me.ddays.length, 0);
  //다시 A로 로그인하면 A의 것이 그대로
  await page.click('#logoutTop');
  await page.waitForSelector('#joinTop:not([hidden])');
  await page.evaluate(() => (location.hash = '#join'));
  await page.click('#loginBtn');
  await page.fill('#lgName', A); await page.fill('#lgPw', '1234'); await page.click('#lgGo');
  await page.waitForSelector('#logoutTop:not([hidden])');
  await page.evaluate(() => (location.hash = '#study'));
  await page.waitForSelector('.todo-list li');
  assert.deepEqual(await page.locator('.todo-list li span').allTextContents(), ['A의 할 일']);
  assert.match(await page.textContent('#ddays'), /A시험/);
  await page.close();
});

test('계정마다 따로: 게스트로 넣은 할 일은 가입하면 새 계정으로 이어지고, 예전 버전의 공용 저장은 지금 계정으로 옮겨짐', async () => {
  const page = await browser.newPage();
  await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('build-todos', JSON.stringify([{ id: 'o', text: '예전 할 일', done: false }])); localStorage.setItem('build-web-settings', JSON.stringify({ v: 2, dday: [{ name: '예전시험', date: '2099-02-01' }] })); } });
  await page.goto(srv.url + '/#study');
  await page.waitForSelector('.todo-list li');
  assert.deepEqual(await page.locator('.todo-list li span').allTextContents(), ['예전 할 일'], '예전 공용 저장이 게스트로 옮겨지지 않음');
  assert.match(await page.textContent('#ddays'), /예전시험/);
  assert.equal(await page.evaluate(() => localStorage.getItem('build-todos')), null, '예전 키가 남아 있음');
  //가입하면 게스트 것이 새 계정으로
  await page.evaluate(() => (location.hash = '#join'));
  await page.fill('#school', '충북대'); await page.press('#school', 'Tab');
  await page.fill('#nick', '게스트이동' + Math.random().toString(36).slice(2, 5)); await page.fill('#pw', '1234');
  await page.check('#terms'); await page.check('#agree'); await page.check('#age14');
  await page.click('#joinBtn');
  await page.waitForSelector('#logoutTop:not([hidden])');
  await page.evaluate(() => (location.hash = '#study'));
  await page.waitForSelector('.todo-list li');
  assert.deepEqual(await page.locator('.todo-list li span').allTextContents(), ['예전 할 일']);
  assert.match(await page.textContent('#ddays'), /예전시험/);
  await page.close();
});
