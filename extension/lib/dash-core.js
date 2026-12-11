// 대시보드 화면 (내 기록 · 대항전 · 캠퍼스) — 확장 프로그램과 사이트가 같이 씀
import { dateKey, addDays, pad, dur, fmtNum, hms, clock, weekdayOf, kstMidnight, ymd, hourOf, weekStart, parseKey } from './util.js';
// 날짜는 한국 시간으로 표시 (주·날짜 계산과 같은 기준)
const md = (t) => { const x = ymd(t); return `${x.m}/${x.d}`; };
import { weekReport, finalizedWeeks, gpa, semesterWeek, sumWeek, TARGET_HOURS } from './grade.js';
import { ranked, userScore } from './sim.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const DOW = ['월', '화', '수', '목', '금', '토', '일'];
const RAMP = ['var(--soft)', 'var(--h1)', 'var(--h2)', 'var(--h3)', 'var(--h4)'];
export const VIEW_TITLES = { me: '내 기록', battle: '학교 대항전', campus: '내 캠퍼스' };

/**
 * @param {{ root: HTMLElement, settingsHref: string, startLabel: string, comboHint: string, onStart: () => any, onJoin?: () => any, studySlot?: boolean }} opts
 * 데이터: ST = { profile, settings: { goalMin, semesterStart, ranking }, days }, S = { state, comboSec }, LG = 리그
 */
export function createDash(opts) {
  let ST = null, S = null, LG = null;
  let LGday = null, LGmonth = null;                                     //하루 리그 · 한 달 리그
  let period = opts.period === 'month' ? 'month' : 'day';               //대항전 화면에서 보는 리그
  let rankBy = 'score';
  let monthOff = 0;                                                        //내 기록 잔디 달력: 0 = 이번 달
  let weekOff = 0;                                                         //내 기록 요일별 그래프: 0 = 이번 주, -1 = 지난주 …
  let view = 'me';
  /** 지금 화면에 쓸 리그: 대항전에서 '한 달'을 골랐으면 한 달 리그, 나머지는 하루 리그 */
  let lmOff = 0;                                                          //대항전 한 달: 0 = 이번 달, -1 = 지난달 …
  const pastLG = new Map();                                               //지난달 순위 (한 번 받으면 기억, 끝난 판이라 안 바뀜)
  function pick() {
    LG = view === 'battle' && period === 'month' && LGmonth ? (lmOff < 0 && pastLG.get(monthOf(lmOff)) || LGmonth) : LGday;
  }
  /** 이번 달에서 off달 떨어진 달 'YYYY-MM' */
  function monthOf(off) {
    const [y, m] = (LGmonth?.month || dateKey().slice(0, 7)).split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 + off, 1));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`;
  }
  const isPast = () => LG?.period === 'month' && LG.month !== LGmonth?.month;  //지난달 판을 보는 중

  function liveScore(s) {
    if (!LG || isPast()) return s.score;                                   //끝난 판은 점수가 더 오르지 않음
    const mins = (Date.now() - LG.fetchedAt) / 60000;
    return s.score + s.studying * mins;
  }
  function league(by = 'score') {
    if (!LG) return [];
    const arr = LG.schools.map((s) => ({ ...s, live: liveScore(s), liveAvg: s.members ? liveScore(s) / s.members : 0 }));
    return ranked(arr, by === 'score' ? 'live' : 'liveAvg');
  }
  function onlineBadge() {
    if (!LG) return '';
    return LG.online
      ? ''                                                                  //연결돼 있으면 따로 표시하지 않음
      : `<span class="badge off">오프라인 리그${LG.demo ? ' · 데모 학교 포함' : ''}</span>`;
  }

  // ---------- 캠퍼스 SVG (첨부 디자인의 아이소메트릭 블록) ----------
  //공부 잔디 달력: 하루 공부 시간이 하루 목표에 가까울수록 진하게
  function calendarPanel(now) {
    const t = ymd(now);
    const first = new Date(Date.UTC(t.y, t.m - 1 + monthOff, 1));
    const y = first.getUTCFullYear(), m = first.getUTCMonth() + 1;
    const nDays = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const lead = (first.getUTCDay() + 6) % 7;                               //월요일 시작
    const goal = ST.settings.goalMin * 60;
    const todayK = dateKey(now);
    const plans = opts.plans ? opts.plans() : null;                         //달력 일정 (사이트만)
    const ym = `${y}-${pad(m)}`;
    const byDate = {};                                                     //날짜 → 그날 걸친 일정들 (여러 날 일정은 기간 안 모든 날에)
    const monthList = [];
    const mFirst = `${ym}-01`, mLast = `${ym}-${pad(nDays)}`;
    for (const p of plans || []) {
      const end = p.end && p.end > p.date ? p.end : p.date;
      if (end < mFirst || p.date > mLast) continue;
      monthList.push(p);
      for (let t = parseKey(p.date > mFirst ? p.date : mFirst).getTime(); dateKey(t) <= (end < mLast ? end : mLast); t += 86400000) (byDate[dateKey(t)] ||= []).push(p);
    }
    //일정마다 색을 하나씩 (시작 순서대로 돌려 써서 겹치는 일정끼리는 색이 다름)
    const color = new Map();
    monthList.sort((a, b) => a.date.localeCompare(b.date) || (b.end || b.date).localeCompare(a.end || a.date) || String(a.id).localeCompare(String(b.id)));
    monthList.forEach((p, i) => color.set(p, PLAN_COLORS[i % PLAN_COLORS.length]));
    //일정마다 줄 자리(0, 1, 2…)를 정함: 긴 일정부터, 기간 동안 비어 있는 가장 위 줄 → 줄이 날마다 위아래로 튀지 않음
    const lane = new Map(), used = {};
    for (const p of [...monthList].sort((a, b) => a.date.localeCompare(b.date) || (b.end || b.date).localeCompare(a.end || a.date))) {
      const ds = Object.keys(byDate).filter((k) => byDate[k].includes(p));
      let i = 0;
      while (ds.some((k) => used[k]?.has(i))) i++;
      for (const k of ds) (used[k] ||= new Set()).add(i);
      lane.set(p, i);
    }
    let total = 0, studied = 0;
    const cells = [];
    for (let i = 0; i < lead; i++) cells.push('<span class="cal-c empty" aria-hidden="true"></span>');
    for (let d = 1; d <= nDays; d++) {
      const k = `${y}-${pad(m)}-${pad(d)}`;
      const sec = ST.days[k]?.focusSec || 0;
      total += sec; if (sec >= 60) studied++;
      const lv = sec < 60 ? 0 : sec < goal * 0.25 ? 1 : sec < goal * 0.5 ? 2 : sec < goal ? 3 : 4;
      const ps = byDate[k] || [];
      const tip = `${m}월 ${d}일 · ${sec >= 60 ? dur(sec) : '공부 안 함'}${ps.map((p) => ' · ' + p.title).join('')}`;
      //일정 줄 (3줄까지): 여러 날 일정은 칸을 이어 색 막대로, 이름은 시작일·월요일·1일에만 (막대 길이만큼 글자가 넘어가도 됨)
      const wd = (lead + d - 1) % 7;                                        //0 = 월요일
      const evs = ps.filter((p) => lane.get(p) < 3).map((p) => {
        const end = p.end && p.end > p.date ? p.end : p.date;
        const multi = end > p.date;
        const head = p.date === k || wd === 0 || d === 1;
        const segDays = Math.min(7 - wd, Math.round((parseKey(end < mLast ? end : mLast) - parseKey(k)) / 86400000) + 1); //이 주에서 이어지는 칸 수
        return `<i class="ev${multi ? ' multi' : ''}${p.date === k ? ' s' : ''}${end === k ? ' e' : ''}${wd === 0 ? ' ws' : ''}${wd === 6 ? ' we' : ''}" style="--c:${color.get(p)};top:${24 + lane.get(p) * 19}px">${head ? `<span style="max-width:calc(${segDays * 100}% + ${(segDays - 1) * 6}px - 8px)">${esc(p.title)}</span>` : ''}</i>`;
      }).join('');
      const hidden = ps.filter((p) => lane.get(p) >= 3).length;
      cells.push(`<${plans ? `button type="button" data-cal="${k}"` : 'span'} class="cal-c l${lv}${plans ? ' tall' : ''}${k === todayK ? ' today' : ''}${k > todayK ? ' future' : ''}${ps.length ? ' has-plan' : ''}" title="${esc(tip)}"><span class="dn">${d}</span>${evs}${hidden ? `<b class="ev-more">+${hidden}</b>` : ''}</${plans ? 'button' : 'span'}>`);
    }
    const firstKey = Object.keys(ST.days).sort()[0];
    const minM = firstKey ? (Number(firstKey.slice(0, 4)) - t.y) * 12 + (Number(firstKey.slice(5, 7)) - t.m) : 0;
    return `<div class="panel">
      <div class="ph"><h2>공부 달력</h2>
        <div class="wknav"><button data-mo="-1" aria-label="이전 달" ${monthOff <= Math.min(0, minM) ? 'disabled' : ''}>‹</button><span>${y}년 ${m}월 · ${studied}일 · ${(total / 3600).toFixed(1)}시간</span><button data-mo="1" aria-label="다음 달" ${monthOff >= 0 ? 'disabled' : ''}>›</button></div></div>
      <div class="cal-h">${DOW.map((d) => `<span>${d}</span>`).join('')}</div>
      <div class="cal">${cells.join('')}</div>
      <div class="cal-legend"><span>적음</span>${[0, 1, 2, 3, 4].map((l) => `<i class="cal-c l${l}"></i>`).join('')}<span>많음 (하루 목표 ${dur(goal)})</span></div>
      ${plans ? planList(monthList, todayK, m, color) : ''}
    </div>`;
  }
  const KIND = { exam: '시험', task: '과제', etc: '일정' };
  const PLAN_COLORS = ['#3B82F6', '#F59E0B', '#10B981', '#EF4444', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316']; //일정 색 (돌려 씀)
  /** 달력 아래 그달 일정 목록 */
  function planList(list, todayK, m, color) {
    const md2 = (x) => `${Number(x.slice(5, 7))}/${Number(x.slice(8))}`;
    const dd = (p) => {
      const end = p.end && p.end > p.date ? p.end : p.date;
      if (end < todayK) return '지남';
      if (p.date <= todayK && end > p.date) return '진행 중';
      const n = Math.round((parseKey(p.date) - parseKey(todayK)) / 86400000);
      return n === 0 ? 'D-DAY' : `D-${n}`;
    };
    return `<div class="plans">
      <div class="plans-h"><b>${m}월 일정</b><button type="button" class="btn line sm" data-plan-add>+ 일정 추가</button></div>
      ${list.length ? `<ul>${list.map((p) => `<li class="${(p.end && p.end > p.date ? p.end : p.date) < todayK ? 'past' : ''}"><i class="sw" style="--c:${color.get(p)}"></i><i class="kd">${KIND[p.kind] || '일정'}</i><span class="t">${esc(p.title)}</span><span class="d">${md2(p.date)}${p.end && p.end > p.date ? ` – ${md2(p.end)}` : ''} · ${dd(p)}</span><button type="button" class="todo-del" data-plan-del="${esc(p.id)}" aria-label="${esc(p.title)} 지우기">×</button></li>`).join('')}</ul>` : '<div class="plans-empty">날짜를 누르면 시험·과제 일정을 적을 수 있어요.</div>'}
    </div>`;
  }

  //과목별 공부 시간 (요일별 그래프에서 고른 주)
  function subjectPanel(gStart, gLabel) {
    const tot = {};
    for (let i = 0; i < 7; i++) {
      const s = ST.days[dateKey(addDays(gStart, i))]?.subj || {};
      for (const [k, v] of Object.entries(s)) tot[k] = (tot[k] || 0) + v;
    }
    const rows = Object.entries(tot).filter(([, v]) => v >= 60).sort((a, b) => b[1] - a[1]);
    const max = Math.max(1, ...rows.map(([, v]) => v));
    return `<div class="panel">
      <div class="ph"><h2>과목별 공부 시간</h2><span class="sub">${gLabel}</span></div>
      ${rows.length ? `<div class="subj-bars">${rows.map(([k, v]) => `<div class="sb"><span class="nm">${esc(k)}</span><div class="b"><i style="width:${(v / max) * 100}%"></i></div><span class="mono">${dur(v)}</span></div>`).join('')}</div>`
        : '<div class="empty">공부하기 화면에서 과목을 고르고 공부하면 여기에 과목별 시간이 쌓여요.</div>'}
    </div>`;
  }

  //캠퍼스 픽셀 아트: 확정된 주마다 부지 하나에 건물 한 동 (그림은 tools/campus/export.py 로 만듦)
  const LOTS = [[2, 1], [1, 1], [3, 1], [1, 0], [2, 0], [3, 0], [2, 2], [0, 0], [0, 1], [4, 0], [1, 2], [3, 2], [0, 2], [4, 1], [1, 3], [3, 3], [0, 3], [4, 2], [2, 3], [4, 3]];  //들어서는 순서 (가운데부터)
  const BUILDINGS = ['본관', '중앙도서관', '공학관', '자연과학관', '인문관', '경영관', '학생회관', '기숙사', '국제기숙사', '체육관', '대강당', '미술관', '음악관', '천문대', '학생식당', '카페', '분수 광장', '연구동', '정문', '운동장'];
  const buildingOf = (k) => BUILDINGS[k % BUILDINGS.length];
  function campusArt(weeks, cur) {
    const base = opts.assetBase || '/assets/campus/';
    const shown = weeks.slice(-(LOTS.length - (cur ? 1 : 0)));              //20칸이 넘으면 최근 주만
    const off = weeks.length - shown.length;
    const pct = (v, all) => ((v / all) * 100).toFixed(3) + '%';
    const lots = LOTS.map(([i, j], k) => {
      const x = i * 52, y = j * 52;
      const sx = 240 + (x - y), sy = 70 + (x + y) / 2;                      //부지 모서리의 화면 위치 (540×330 기준)
      const w = shown[k];
      let img, badge = '', tip = '';
      if (w) {
        const name = buildingOf(k + off);
        img = w.grade === 'F' ? 'dirt' : 'b' + pad((k + off) % BUILDINGS.length);
        tip = `${md(w.start)} 주 · ${w.grade === 'F' ? '공사 중단' : name} · ${w.grade} · ${w.hours.toFixed(1)}시간`;
        badge = `<span class="gb g${w.grade[0]}" style="left:${pct(sx, 540)};top:${pct(sy + 20, 330)}">${w.grade}</span>`;
      } else if (cur && k === shown.length) {
        img = 'cur';
        tip = `이번 주 공사 중 · 예상 ${cur.grade} · ${cur.hours.toFixed(1)}시간`;
        badge = `<span class="gb now" style="left:${pct(sx, 540)};top:${pct(sy + 20, 330)}">공사 중</span>`;
      } else img = 'empty' + (k % 3);
      return { d: i + j, badge, html: `<img src="${base}${img}.png" alt="" style="left:${pct(sx - 55, 540)};top:${pct(sy - 46, 330)};width:${pct(110, 540)}" ${tip ? `title="${esc(tip)}"` : ''}>` };
    });
    lots.sort((a, b) => a.d - b.d);
    return `<div class="iso-campus" role="img" aria-label="확정된 주 ${weeks.length}개로 지은 캠퍼스"><img src="${base}base.png" alt="" style="left:0;top:0;width:100%">${lots.map((l) => l.html).join('')}${lots.map((l) => l.badge).join('')}</div>`;  //팻말은 건물에 가리지 않게 맨 위에
  }

  // ---------- 내 기록 ----------
  function viewMe() {
    const now = new Date();
    const w = weekReport(ST.days, now);
    const weeks = finalizedWeeks(ST.days, now);
    const g = gpa(weeks);
    const today = ST.days[dateKey()] || { focusSec: 0, distractions: 0, combos: 0 };
    const goal = ST.settings.goalMin * 60;
    const left = goal - today.focusSec;
    const end = addDays(w.start, 6);
    const sw = semesterWeek(ST.settings.semesterStart, now);
    //요일별 그래프는 고른 주로 (지난주들도 볼 수 있음)
    const firstKey = Object.keys(ST.days).sort()[0];
    const minOff = firstKey ? -Math.max(0, Math.round((weekStart(now) - weekStart(new Date(firstKey + 'T12:00:00+09:00'))) / (7 * 86400000))) : 0;
    weekOff = Math.max(minOff, Math.min(0, weekOff));
    const gStart = addDays(weekStart(now), weekOff * 7);
    const gEnd = addDays(gStart, 6);
    const gw = weekOff === 0 ? w : sumWeek(ST.days, gStart);
    const gHours = (weekOff === 0 ? w.hours : gw.focusSec / 3600);
    const gDist = weekOff === 0 ? w.distractions : gw.perDayDist.reduce((a, b) => a + b, 0);
    const gLabel = weekOff === 0 ? '이번 주' : weekOff === -1 ? '지난주' : `${-weekOff}주 전`;
    const todayIdx = weekOff === 0 ? (weekdayOf(now) + 6) % 7 : 7;            //지난 주는 모든 요일이 지남
    const maxH = Math.max(8, ...gw.perDay.map((x) => x / 3600), ST.settings.goalMin / 60 + 1);
    const H = 200;
    const bars = gw.perDay.map((sec, i) => {
      const h = sec / 3600;
      const fut = i > todayIdx;
      const isT = i === todayIdx;
      const goal = ST.settings.goalMin * 60;
      const lv = sec < 60 ? 0 : sec < goal * 0.25 ? 1 : sec < goal * 0.5 ? 2 : sec < goal ? 3 : 4;
      return `<div class="c">${fut ? '' : `<span class="v" style="${isT ? 'font-weight:700' : ''}">${h.toFixed(1)}</span>`}<div class="bar ${fut ? '' : 'cal-c l' + lv}" style="height:${fut ? 6 : Math.max(2, Math.round((h / maxH) * H))}px;${fut ? 'background:transparent;border:1px dashed var(--line2)' : ''}"></div></div>`;
    }).join('');
    const goalY = Math.round(((ST.settings.goalMin / 60) / maxH) * H);
    const hm = Math.max(...gw.heat, 1);
    const heat = gw.heat.map((v, i) => `<i title="${i}시 · ${dur(v)}" style="background:${RAMP[v <= 0 ? 0 : Math.min(4, 1 + Math.floor((v / hm) * 3.99))]}"></i>`).join('');
    //이탈 횟수 그래프 (요일별 · 시간대별)
    const dMax = Math.max(1, ...gw.perDayDist);
    const distBars = gw.perDayDist.map((n, i) => i > todayIdx
      ? '<div class="dc"></div>'
      : `<div class="dc" title="${DOW[i]} · 이탈 ${n}회"><div class="dbar" style="height:${n ? Math.max(3, Math.round((n / dMax) * 30)) : 0}px"></div><span class="dn">${n}</span></div>`).join('');
    const dhMax = Math.max(1, ...gw.dheat);
    const dheat = gw.dheat.map((n, i) => `<i title="${i}시 · 이탈 ${n}회" style="background:${n ? `color-mix(in srgb, var(--orange) ${Math.round(25 + (n / dhMax) * 75)}%, var(--soft))` : 'var(--soft)'}"></i>`).join('');
    const worstH = gw.dheat.some((n) => n > 0) ? gw.dheat.indexOf(dhMax) : -1;
    return `
    <div class="h1row">
      <div><div class="sub">${ymd(w.start).m}월 ${ymd(w.start).d}일 – ${ymd(end).m}월 ${ymd(end).d}일 · ${sw > 0 ? sw + '주차' : '개강 전'}</div><div class="h1">이번 주 공부 현황</div></div>
    </div>
    <div class="grid3">
      <div class="panel dark col">
        <div class="lbl">이번 주 예상 학점</div>
        <div style="display:flex;align-items:baseline;gap:14px"><span class="kpi" style="color:var(--yellow);font-size:64px">${w.grade}</span><span style="font-size:16px">${w.total}점 · 평점 ${w.point.toFixed(1)}</span></div>
        <div class="meter"><div class="t"><span>시간 점수</span><span class="mono">${w.timeScore} / 80</span></div><div class="b"><i style="width:${(w.timeScore / 80) * 100}%"></i></div></div>
        <div class="meter"><div class="t"><span>집중도 점수</span><span class="mono">${w.focusScore} / 20</span></div><div class="b"><i style="width:${(w.focusScore / 20) * 100}%"></i></div></div>
      </div>
      <div class="panel col">
        <div class="lbl">누적 평점</div>
        <div style="display:flex;align-items:baseline;gap:8px"><span class="kpi">${g == null ? '–' : g.toFixed(2)}</span><span class="sub" style="font-size:15px">/ 4.5</span></div>
        <div style="font-size:15px;color:var(--ink2)">${weeks.length ? `확정된 ${weeks.length}주 평균 · 공부 0분인 주는 빼요` : ''}</div>
        <div class="chips" style="margin-top:20px">${weeks.slice(-8).map((x) => `<span class="chip" title="${md(x.start)} 주 · ${x.hours.toFixed(1)}시간" style="background:${x.grade[0] === 'A' ? 'var(--inv)' : 'var(--soft)'};color:${x.grade[0] === 'A' ? 'var(--yellow)' : 'var(--ink)'};border:1px solid ${x.grade[0] === 'A' ? 'var(--inv-line)' : 'transparent'}">${x.grade}</span>`).join('')}</div>
      </div>
      <div class="panel col">
        <div class="lbl">오늘 공부 시간</div>
        <div class="kpi" id="todayKpi">${clock(today.focusSec).replace(/^0/, '')}</div>
        <div style="font-size:15px;color:var(--ink2)">딴짓 이탈 ${today.distractions}회 · 콤보 ${today.combos}회</div>
        <div style="margin-top:auto;padding-top:16px"><span class="pill">${left > 0 ? `목표 ${dur(goal)}까지 ${dur(left)}` : `목표 ${dur(goal)} 달성`}</span></div>
      </div>
    </div>
    <div class="grid2">
      <div class="panel">
        <div class="ph"><h2>요일별 공부 시간</h2>
          <div class="wknav"><button data-wk="-1" aria-label="이전 주" ${weekOff <= minOff ? 'disabled' : ''}>‹</button><span>${gLabel} · ${md(gStart)} – ${md(gEnd)} · ${gHours.toFixed(1)}시간</span><button data-wk="1" aria-label="다음 주" ${weekOff >= 0 ? 'disabled' : ''}>›</button></div></div>
        <div class="bars">${bars}<div class="goal-line" style="bottom:${goalY}px"><span>목표 ${ST.settings.goalMin / 60}h</span></div></div>
        <div class="days">${DOW.map((d, i) => `<span style="font-weight:${i === todayIdx ? 700 : 400}">${d}${i === todayIdx ? '<span class="today-tag"> (오늘)</span>' : ''}</span>`).join('')}</div>
        <div class="cal-legend"><span>적음</span>${[0, 1, 2, 3, 4].map((l) => `<i class="cal-c l${l}"></i>`).join('')}<span>많음 (하루 목표 ${dur(ST.settings.goalMin * 60)})</span></div>
        <div class="dlabel"><span>요일별 이탈</span><span class="sub">${gLabel} ${gDist}회</span></div>
        <div class="dbars">${distBars}</div>
        <div style="margin-top:28px;font-size:15px;font-weight:700">시간대별 · ${gLabel} 합계</div>
        <div class="hrow"><span class="hl">공부</span><div class="heat">${heat}</div></div>
        <div class="hrow"><span class="hl">이탈</span><div class="heat dheat">${dheat}</div></div>
        <div class="hrow"><span class="hl"></span><div class="heatx"><span>0시</span><span>6시</span><span>12시</span><span>18시</span><span>24시</span></div></div>
        ${worstH >= 0 ? `<div class="dnote">${gLabel}에는 <b>${worstH}시</b>대에 가장 많이 이탈했어요 (${dhMax}회)</div>` : ''}
      </div>
      <div class="panel">
        <div class="ph"><h2>내 캠퍼스</h2><a class="more-link" href="${opts.campusHref || '#campus'}">크게 보기 →</a></div>
        <div class="campus">${campusArt(weeks, w)}</div>
        <div class="camp-stats">
          <div><span class="lbl">완공한 건물</span><b>${weeks.filter((x) => x.grade !== 'F').length}동</b></div>
          <div><span class="lbl">누적 평점</span><b>${weeks.length ? g.toFixed(2) : '–'}</b></div>
          <div><span class="lbl">이번 주 예상</span><b>${w.grade}</b></div>
        </div>
        <div class="camp-recent">
          <div class="lbl">최근 완공</div>
          ${weeks.length ? weeks.slice(-6).map((x, i, arr) => { const k = weeks.length - arr.length + i; return `<div class="cr"><span class="nm">${esc(x.grade === 'F' ? '공사 중단' : buildingOf(k))}</span><span class="dt">${md(x.start)} 주 · ${x.hours.toFixed(1)}시간</span><span class="gb g${x.grade[0]}">${x.grade}</span></div>`; }).reverse().join('') : '<div class="plans-empty">한 주를 마치면 첫 건물이 들어서요.</div>'}
        </div>
      </div>
    </div>
    <div class="${opts.subjects ? 'grid2' : ''}">
      ${calendarPanel(now)}
      ${opts.subjects ? subjectPanel(gStart, gLabel) : ''}
    </div>
    </div>`;
  }

  // ---------- 대항전 ----------
  function untilMidnight() {
    //하루 판은 한국 시간 0시, 한 달 판은 다음 달 1일 0시에 마감 (서버가 알려 준 마감 시각 우선)
    const n = Date.now();
    const end = LG?.ends || kstMidnight(n) + 86400000;
    return Math.max(0, (end - n) / 1000);
  }
  const isMonth = () => LG?.period === 'month';
  /** 이번 달 내 점수 합계 (내 기록 기준) */
  function myMonthPts() {
    const prefix = (isPast() ? LG.month : dateKey().slice(0, 7)) + '-';
    let pts = 0;
    for (const [k, d] of Object.entries(ST.days || {})) if (k.startsWith(prefix)) pts += userScore(d.focusSec || 0, d.combos || 0);
    return pts;
  }

  function viewBattle() {
    const lg = league(rankBy);
    const byScore = rankBy === 'score' ? lg : league('score');
    const me = byScore.find((s) => s.me);
    const avgRank = league('avg').find((s) => s.me)?.rank;
    const today = ST.days[dateKey()] || { focusSec: 0, combos: 0 };
    const myPts = isMonth() ? myMonthPts() : userScore(today.focusSec, today.combos);
    const share = me && me.live > 0 ? (myPts / me.live) * 100 : 0;
    const comboPct = Math.min(100, ((S.comboSec || 0) / 1500) * 100);
    const guest = !!ST.profile.guest;                                     //가입 안 한 게스트 (대항전은 구경만)

    const shown = lg.slice(0, 15);
    const meRow = lg.find((s) => s.me);
    const maxScore = Math.max(1, ...lg.map((s) => (rankBy === 'score' ? s.live : s.liveAvg)));
    const row = (s) => {
      const v = rankBy === 'score' ? s.live : s.liveAvg;
      return `<div class="rk ${s.me ? 'me' : ''}" data-row="${esc(s.name)}"><span class="n ${s.rank <= 3 ? 'top' : ''}">${s.rank}</span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(s.name)}</span><span class="st">${s.studying ? `<span class="dot live"></span>${fmtNum(s.studying)}명` : '<span style="color:var(--faint)">–</span>'}</span><span class="bw"><i style="width:${(v / maxScore) * 100}%"></i></span><span class="v" data-live="${esc(s.name)}" data-by="${rankBy}">${fmtNum(v)}점</span></div>`;
    };
    const boardRows = shown.map(row).join('') + (meRow && meRow.rank > 15 ? `<div class="sep">• • •</div>${row(meRow)}` : '');
    const users = LG?.users || [];
    const events = LG?.events || [];

    return `
    <div class="hero" id="hero">
      ${LGmonth ? `<div class="pswitch" role="tablist" aria-label="대항전 기간"><button role="tab" data-period="day" aria-selected="${!isMonth()}" class="${isMonth() ? '' : 'on'}">하루</button><button role="tab" data-period="month" aria-selected="${isMonth()}" class="${isMonth() ? 'on' : ''}">한 달</button></div>` : ''}
      <div style="position:relative;z-index:1">
        <span class="tagl"><span class="dot live" style="background:#F97316;color:#F97316;width:8px;height:8px"></span>${isMonth() ? `${Number(LG.month.slice(5))}월 학교 대항전` : '오늘의 학교 대항전'}</span>${isMonth() && opts.fetchMonth ? `<span class="wknav mnav"><button data-lm="-1" aria-label="이전 달" ${monthOf(lmOff) <= (LGmonth.firstMonth || '0') ? 'disabled' : ''}>‹</button><button data-lm="1" aria-label="다음 달" ${lmOff >= 0 ? 'disabled' : ''}>›</button></span>` : ''}
        <h1>공부한 만큼, <em>학교 점수가 올라요</em></h1>
        <div class="sub">${isPast() ? `${LG.month.slice(0, 4)}년 ${Number(LG.month.slice(5))}월 판의 최종 순위예요.` : isMonth() ? '한 달 동안 매일의 점수가 쌓여요. 매달 1일 0시에 초기화돼요.' : '공부 1분이 우리 학교 1점. 매일 0시에 초기화돼요.'}</div>
        ${!me && ST.profile.schoolStatus && ST.profile.schoolStatus !== 'ok' ? `<div class="box" style="margin-top:18px"><div class="lbl">${ST.profile.schoolStatus === 'rejected' ? '등록이 거절된 학교' : '학교 등록 대기 중'}</div><div style="font-size:22px;font-weight:700;margin:4px 0">${esc(ST.profile.school)}</div><div class="lbl">${ST.profile.schoolStatus === 'rejected' ? '설정 › 랭킹·계정에서 목록에 있는 학교를 다시 골라 주세요.' : '목록에 없는 학교라 승인되면 대항전 점수에 더해져요. 같은 학교 학생 3명이 가입하면 자동 승인돼요. 그동안 공부 기록과 학점은 그대로 쌓여요.'}</div></div>` : ''}
        ${me ? `<div class="rankbig"><span class="r">${me.rank}위</span><div><div class="s" data-live="${esc(me.name)}" data-by="score">${fmtNum(me.live)}점</div><div class="u">${esc(me.name)} · ${fmtNum(byScore.length)}개 학교 중 · 1인 평균 ${avgRank}위</div></div></div>
        <div class="meta"><span><span class="dot live green" style="width:8px;height:8px;background:#4ADE80;color:#4ADE80"></span> 지금 공부 중 <b>${fmtNum(me.studying)}</b>명</span><span>참여 <b>${fmtNum(me.members)}</b>명</span><span>분당 <b>+${fmtNum(me.studying)}</b>점</span></div>` : ''}
      </div>
      <div class="right">
        <div class="box"><div class="lbl">${isPast() ? `${Number(LG.month.slice(5))}월 판` : isMonth() ? '이번 달 판 마감까지' : '오늘 판 마감까지'}</div><div class="cd" ${isPast() ? '' : 'id="cd"'}>${isPast() ? '마감' : '--:--:--'}</div></div>
        ${guest ? `<div class="box">
          <div class="lbl">게스트로 구경 중</div>
          <div style="font-size:18px;font-weight:700;margin:6px 0 4px">가입하면 내 공부 시간이 우리 학교 점수가 돼요</div>
          <div class="lbl">지금 기록은 이 브라우저에만 저장돼요.</div>
          <button class="btn" id="joinNow" style="margin-top:12px;background:var(--yellow);color:var(--on-yellow);width:100%">가입하고 참전하기</button>
        </div>` : `<div class="box">
          <div class="lbl">${isPast() ? `${Number(LG.month.slice(5))}월 내 기여` : isMonth() ? '이번 달 내 기여' : '내 기여'} · ${esc(ST.profile.nickname)}</div>
          <div style="display:flex;align-items:baseline;gap:10px;margin-top:4px"><span class="cd" style="color:var(--yellow)" id="myPts">${fmtNum(myPts)}점</span><span class="lbl">${me ? `우리 학교 점수의 ${share.toFixed(2)}%` : '학교 승인 후 더해져요'}</span></div>
          <div class="lbl" style="margin-top:8px">다음 콤보(+5점)까지 ${S.state === 'study' ? `${25 - Math.floor((S.comboSec || 0) / 60)}분` : opts.comboHint}</div>
          <div class="bar"><i style="width:${comboPct}%"></i></div>
          ${S.state === 'study' ? '' : `<button class="btn" id="startNow" style="margin-top:12px;background:var(--yellow);color:var(--on-yellow);width:100%">${opts.startLabel}</button>`}
        </div>`}
      </div>
    </div>
    ${opts.studySlot ? '<div id="studySlot"></div>' : ''}


    <div class="grid2">
      <div class="panel board">
        <div class="ph"><h2>전체 학교 순위 ${onlineBadge()}</h2><div class="seg"><button data-by="score" class="${rankBy === 'score' ? 'on' : ''}">총점</button><button data-by="avg" class="${rankBy === 'avg' ? 'on' : ''}">1인 평균</button></div></div>
        <div id="board">${boardRows}</div>
        <div class="foot">${rankBy === 'score' ? '총점은 참여 인원이 많을수록 유리해요. 1인 평균에서는 작은 학교도 1위를 할 수 있어요.' : '1인 평균 = 학교 총점 ÷ 참여 인원.'} 숫자는 공부 중인 인원만큼 실시간으로 올라가요.${LG.seeds ? ' 시연용 데모 사용자가 함께 표시돼요.' : ''}</div>
      </div>
      <div style="display:flex;flex-direction:column;gap:16px;min-width:0">
        <div class="panel">
          <div class="ph"><h2>${guest ? '우리 학교' : esc(ST.profile.school)} 기여 TOP</h2><span class="sub">오늘 점수</span></div>
          <div class="users">${guest ? '<div class="empty">가입하면 우리 학교에서 누가 많이 기여했는지 보여요.</div>' : users.length ? users.slice(0, 6).map((u, i) => `<div class="u ${u.me ? 'me' : ''}"><span class="n">${i + 1}</span><span>${esc(u.nickname)} <span class="sub">${esc(u.dept)}</span>${u.me ? ' <span class="tag">나</span>' : ''}</span><span class="v">${fmtNum(u.score)}</span></div>`).join('') : '<div class="empty">아직 기여한 사람이 없어요. 첫 점수를 올려 보세요.</div>'}</div>
        </div>
        <div class="panel">
          <div class="ph"><h2>실시간 소식</h2></div>
          <div class="feed">${events.length ? events.map((e) => { const d = new Date(e.t); return `<div class="e"><span class="t">${pad(hourOf(e.t))}:${pad(d.getMinutes())}</span><span><b>${esc(e.school)}</b> ${esc(e.text)}</span></div>`; }).join('') : '<div class="empty">조용하네요. 먼저 치고 나가 볼까요?</div>'}</div>
        </div>
      </div>
    </div>

    <div class="panel">
      <div class="ph"><h2>점수 규칙</h2></div>
      <div class="rules">
        <div><b>1분 = 1점</b>공부 탭에 머문 1분이 우리 학교 점수 1점이 돼요.</div>
        <div><b>+5 콤보</b>딴짓 없이 25분을 이어서 공부할 때마다 보너스 5점을 받아요.</div>
        <div><b>0점</b>딴짓하거나 자리를 비운 시간, 브라우저 밖에 있던 시간은 점수가 없어요.</div>
        <div><b>0시 리셋</b>매일 0시에 초기화돼요. 총점 순위와 1인 평균 순위를 함께 봐요.</div>
      </div>
    </div>`;
  }

  // ---------- 캠퍼스 ----------
  function viewCampus() {
    const weeks = finalizedWeeks(ST.days);
    const w = weekReport(ST.days);
    const nameAt = (k) => (weeks[k].grade === 'F' ? '공사 중단' : buildingOf(k));
    return `
    <div class="h1row"><div class="h1">내 캠퍼스</div></div>
    <div class="panel campus-intro">
      <p><b>한 주를 마칠 때마다 캠퍼스에 건물이 하나씩 들어서요.</b> 월요일 0시에 지난주 학점이 정해지면 그 주의 건물이 완공되고, 본관·도서관·공학관 순서로 20동까지 지어져요.</p>
      <p>건물 앞 팻말에는 그 주의 학점이 적혀 있어요. F를 받은 주는 공사가 멈춰서 흙바닥으로 남아요. 지금 짓고 있는 자리는 이번 주 공부 시간에 따라 학점이 정해져요. 건물에 마우스를 올리면 그 주 기록을 볼 수 있어요.</p>
    </div>
    <div class="panel" style="margin-bottom:16px"><div class="campus big">${campusArt(weeks, w)}</div></div>
    <div class="panel">
      <div class="ph"><h2>동별 기록</h2><span class="sub">${weeks.length}주</span></div>
      <div class="wk" style="color:var(--muted);font-size:13px"><span>주 · 건물</span><span>공부 시간</span><span>점수</span><span>학점</span></div>
      <div class="wk" style="background:var(--yellow-soft);border-radius:8px;padding-left:8px"><span>이번 주 · ${esc(buildingOf(weeks.length))} (공사 중)</span><span>${w.hours.toFixed(1)}시간</span><span class="mono">${w.total}</span><span class="mono">${w.grade}</span></div>
      ${weeks.map((x, k) => `<div class="wk"><span>${md(x.start)} 주 · ${esc(nameAt(k))}</span><span>${x.hours.toFixed(1)}시간</span><span class="mono">${x.total}</span><span class="mono">${x.grade}</span></div>`).reverse().join('') }
    </div>`;
  }
  function tick() {
    pick();
    $$('[data-live]').forEach((el) => {
      const s = LG?.schools.find((x) => x.name === el.dataset.live);
      if (!s) return;
      const v = el.dataset.by === 'avg' ? (s.members ? liveScore(s) / s.members : 0) : liveScore(s);
      const suffix = el.classList.contains('sc') ? '' : '점';
      el.textContent = fmtNum(v) + suffix;
    });
    if ($('#cd')) {
      const sec = untilMidnight();
      const days = Math.floor(sec / 86400);
      const t = hms(sec - days * 86400);
      $('#cd').textContent = `${days ? days + '일 ' : ''}${pad(t.h)}:${pad(t.m)}:${pad(t.s)}`;
    }
  }



  function render(v = view) {
    view = v;
    pick();
    if (!ST) return;
    const html = view === 'battle' ? viewBattle() : view === 'campus' ? viewCampus() : viewMe();
    opts.root.innerHTML = html;
    $$('.seg button', opts.root).forEach((b) => (b.onclick = () => { rankBy = b.dataset.by; render(); }));
    $$('[data-wk]', opts.root).forEach((b) => (b.onclick = () => { weekOff += Number(b.dataset.wk); render(); }));
    $$('[data-mo]', opts.root).forEach((b) => (b.onclick = () => { monthOff += Number(b.dataset.mo); render(); }));
    $$('[data-cal]', opts.root).forEach((b) => (b.onclick = () => opts.onPlan?.(b.dataset.cal)));          //날짜를 누르면 그날 일정 추가
    $$('[data-plan-add]', opts.root).forEach((b) => (b.onclick = () => opts.onPlan?.(null)));
    $$('[data-plan-del]', opts.root).forEach((b) => (b.onclick = () => opts.onPlanDel?.(b.dataset.planDel)));
    $$('[data-lm]', opts.root).forEach((b) => (b.onclick = async () => {
      const off = Math.min(0, lmOff + Number(b.dataset.lm));
      const key = monthOf(off);
      if (off < 0 && !pastLG.has(key)) {
        b.disabled = true;
        const lg = await opts.fetchMonth(key).catch(() => null);           //그달 마지막 날 기준 한 달 순위
        if (!lg) { b.disabled = false; return; }
        pastLG.set(key, { ...lg, fetchedAt: Date.now() });
      }
      lmOff = off;
      pick();
      render();
    }));
    $$('.pswitch button', opts.root).forEach((b) => (b.onclick = () => {
      if (b.dataset.period === period) return;
      period = b.dataset.period;
      render();
      opts.onPeriod?.(period);                                          //고른 기간 기억 (사이트는 여기서 '오늘의 공부'를 다시 그림)
    }));
    const start = $('#startNow', opts.root);
    if (start) start.onclick = () => opts.onStart();
    const join = $('#joinNow', opts.root);
    if (join) join.onclick = () => opts.onJoin?.();
    tick();
  }

  return {
    setData(d) { ST = d.ST; S = d.S; if (d.LG) LGday = d.LG; if ('LGM' in d) LGmonth = d.LGM; pick(); },
    render,
    tick,
    get view() { return view; },
  };
}
