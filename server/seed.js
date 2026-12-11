//시드(가짜) 사용자 — 대항전 랭킹을 채우는 시연용 계정
//  SEED_USERS=5000 이면 서버가 시작할 때 계정 5000개를 만들고, SEED_FROM(기본 9월 1일)부터 어제까지의 기록을
//  Supabase에 따로 넣어 둔다(서버 메모리에는 올리지 않고 필요할 때 계산). 가입일은 9월 초~12월 초 사이로 흩어 놓음.
//  오늘 기록은 사람마다 정해진 공부 패턴에 맞춰 시간이 갈수록 차오르게 계산한다.
//  같은 ID·같은 날짜면 언제 계산해도 같은 값이 나오므로(결정적 난수) 서버가 재시작돼도 기록이 튀지 않는다.
//  계정에는 seed: true 가 붙고 ID는 'seed-'로 시작 → SEED_USERS=0 이면 서버가 전부 지운다.
import { dateKey, parseKey, hourOf, kstMidnight } from '../extension/lib/util.js';
import { resolveSchool } from '../extension/lib/schools.js';

export const SEED_PREFIX = 'seed-';
export const isSeed = (id, u) => (typeof id === 'string' && id.startsWith(SEED_PREFIX)) || !!u?.seed;

//결정적 난수
function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  return h >>> 0;
}
function rng(...keys) {
  let a = hash(keys.join('|'));
  return () => {                                                       //mulberry32
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
function pickWeighted(r, pairs) {
  const total = pairs.reduce((a, [, w]) => a + w, 0);
  let x = r() * total;
  for (const [v, w] of pairs) if ((x -= w) < 0) return v;
  return pairs[pairs.length - 1][0];
}

//학교 분포: 서울대가 가장 많고(대항전 1위), 충북대가 그다음(2위), 나머지는 지역·규모 섞어서
//  사람 수를 비율대로 정확히 나눠 주므로(무작위가 아님) 순위가 날마다 뒤집히지 않는다
const SCHOOL_WEIGHTS = [
  ['서울대학교', 120], ['충북대학교', 75], ['연세대학교', 24], ['고려대학교', 24], ['한양대학교', 20],
  ['성균관대학교', 20], ['KAIST', 16], ['충남대학교', 18], ['부산대학교', 18], ['경북대학교', 18],
  ['전남대학교', 12], ['전북대학교', 12], ['한밭대학교', 10], ['청주대학교', 12], ['한국교통대학교', 10],
  ['중앙대학교', 14], ['경희대학교', 14], ['건국대학교', 12], ['동국대학교', 10], ['인하대학교', 12],
  ['아주대학교', 10], ['서울시립대학교', 10], ['홍익대학교', 8], ['숭실대학교', 8], ['단국대학교', 8],
  ['포항공과대학교', 8], ['울산과학기술원', 6], ['강원대학교', 8], ['제주대학교', 6], ['서강대학교', 8],
];
const DEPTS = [
  '소프트웨어학부', '컴퓨터공학과', '전자공학부', '정보통신공학부', '기계공학부', '화학공학과', '신소재공학과',
  '건축학과', '토목공학부', '산업공학과', '수학과', '물리학과', '화학과', '생명과학부', '통계학과',
  '경영학부', '경제학과', '행정학과', '심리학과', '사회학과', '국어국문학과', '영어영문학과', '사학과',
  '교육학과', '간호학과', '약학과', '의예과', '식품영양학과', '산업디자인학과', '체육교육과',
];
const NICK_A = ['새벽', '도서관', '열공', '카페인', '올빼미', '새내기', '졸업반', '시험기간', '과탑', '장학금', '중도',
  '아침형', '야행성', '공시', '토익', '복학생', '전공', '기말', '중간', '노트', '형광펜', '아메리카노', '집중', '꾸준',
  '오늘도', '하루', '불꽃', '조용한', '느긋한', '성실한', '열람실', '스터디', '코딩', '수학', '영단어', '자료구조'];
const NICK_B = ['러버', '요정', '지박령', '수집가', '중독', '탐험가', '메이트', '파이터', '장인', '전사', '고양이',
  '곰돌이', '다람쥐', '펭귄', '여우', '부엉이', '토끼', '거북이', '햄스터', '수달', '판다', '공부벌레', '마스터', '기사'];

//공부 시간대 성향: 시간(0~23)별 공부할 가능성
const CHRONO = {
  morning: [0, 0, 0, 0, 0, 0, 1, 3, 5, 6, 6, 5, 2, 3, 4, 4, 3, 2, 1, 1, 1, 0, 0, 0],
  day:     [0, 0, 0, 0, 0, 0, 0, 1, 2, 4, 5, 5, 2, 4, 6, 6, 5, 4, 2, 3, 3, 2, 1, 0],
  night:   [1, 1, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 1, 2, 3, 3, 3, 3, 3, 5, 6, 6, 5, 3],
};

//n명을 학교 비율대로 나눈 뒤, 번호 순서를 섞어 학교가 고르게 섞이게 함
let plan = { n: 0, list: [] };
function schoolPlan(i) { return plan.list[(i - 1) % plan.list.length]; }
function makePlan(n) {
  if (plan.n === n) return;
  const ws = SCHOOL_WEIGHTS.filter(([name]) => resolveSchool(name) === name);
  const total = ws.reduce((a, [, w]) => a + w, 0);
  const counts = ws.map(([name, w]) => [name, Math.floor((w / total) * n), (w / total) * n % 1]);
  let left = n - counts.reduce((a, [, c]) => a + c, 0);
  for (const x of [...counts].sort((a, b) => b[2] - a[2])) { if (left-- <= 0) break; x[1]++; }
  const list = counts.flatMap(([name, c]) => Array(c).fill(name));
  const r = rng('plan', n);
  for (let k = list.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [list[k], list[j]] = [list[j], list[k]]; }
  plan = { n, list };
}

/** 시드 사용자 n번째 계정 (ID만 정하면 학교·닉네임·성향·가입일이 항상 같게 나옴) */
export function seedUser(i, now = Date.now(), from = now - 60 * 86400000) {
  const id = `${SEED_PREFIX}${String(i).padStart(4, '0')}`;
  const r = rng('user', id);
  const school = schoolPlan(i);
  const dept = r() < 0.1 ? '' : pick(r, DEPTS);
  let nickname = pick(r, NICK_A) + pick(r, NICK_B);
  if (r() < 0.35) nickname += Math.floor(r() * 99) + 1;
  nickname = nickname.slice(0, 12);
  const span = 95 * 86400000;                                        //from부터 95일 안에 가입 (초반에 더 많이)
  const createdAt = Math.min(now - 3 * 86400000, from + Math.floor(r() ** 1.6 * span));
  return { id, user: { seed: true, tokenHash: 'seed-no-login', school, dept, nickname, ranking: true, createdAt, lastDay: dateKey(now) } };
}

/** 시드 사용자 1~n번 (닉네임이 겹치면 뒤에 숫자를 붙여 모두 다르게) */
export function seedUsers(n, now = Date.now(), from) {
  makePlan(n);
  const used = new Set();
  const out = [];
  for (let i = 1; i <= n; i++) {
    const x = seedUser(i, now, from);
    let nick = x.user.nickname;
    for (let k = 2; used.has(nick); k++) nick = (x.user.nickname.replace(/\d+$/, '').slice(0, 10) + k).slice(0, 12);
    used.add(nick);
    x.user.nickname = nick;
    out.push(x);
  }
  return out;
}

/** 그 사람의 공부 성향 (사람마다 한 번만 계산) */
const profiles = new Map();
function profile(id) {
  let p = profiles.get(id);
  if (!p) profiles.set(id, (p = makeProfile(id)));
  return p;
}
function makeProfile(id) {
  const r = rng('profile', id);
  const base = Math.exp(Math.log(3.2) + (r() - 0.5) * 1.6);          //하루 평균 순공 시간 (대략 1.5~7시간, 가끔 더)
  return {
    hours: Math.min(9, Math.max(0.6, base)),
    activeProb: 0.55 + r() * 0.4,                                     //공부하는 날 비율
    weekend: 0.4 + r() * 0.8,                                         //주말 배율
    chrono: pickWeighted(r, [['morning', 2], ['day', 5], ['night', 3]]),
    distractRate: 0.2 + r() * 2.2,                                    //공부 1시간당 이탈 횟수
    comboRate: 0.55 + r() * 0.4,                                      //25분 중 콤보로 이어지는 비율
  };
}

/** 그날 시간대별 공부 계획 (초, 0~23시) — 없으면 null (쉬는 날) */
export function dayPlan(id, date) {
  const p = profile(id);
  const r = rng('day', id, date);
  if (r() > p.activeProb) return null;
  const wd = new Date(parseKey(date).getTime() + 9 * 3600000).getUTCDay();
  const exam = /-(06-(0[5-9]|1\d|2[0-1])|12-(0[5-9]|1\d|2[0-1])|04-(1\d|2[0-6])|10-(1\d|2[0-6]))$/.test(date) ? 1.35 : 1; //시험 기간
  let total = p.hours * (0.5 + r()) * (wd === 0 || wd === 6 ? p.weekend : 1) * exam * 3600;
  total = Math.min(total, 12 * 3600);
  //성향대로 2~4번 몰아서 공부 (한 번에 1~3시간)
  const w = CHRONO[p.chrono].map((x) => x * (0.5 + r()));
  const hours = new Array(24).fill(0);
  const sessions = 2 + Math.floor(r() * 3);
  for (let s = 0; s < sessions; s++) {
    const start = pickWeighted(r, w.map((x, h) => [h, x]));
    const len = 1 + Math.floor(r() * 3);
    for (let h = start; h < Math.min(24, start + len); h++) hours[h] += 0.6 + r() * 0.4;
  }
  const sum = hours.reduce((a, x) => a + x, 0);
  return { plan: hours.map((x) => Math.min(3600, (x / sum) * total)), p };
}

/**
 * 그날 기록을 until 시각까지 계산 (until이 그날 이후면 하루 전체)
 * 돌려주는 모양은 실제 사용자의 하루 기록과 같음
 */
export function seedDay(id, date, until = Infinity, d = dayPlan(id, date)) {
  if (!d) return null;
  const start = parseKey(date).getTime();
  const end = start + 86400000;
  const t = Math.min(until, end);
  if (t <= start) return null;
  const curH = t >= end ? 24 : hourOf(t);
  const frac = t >= end ? 0 : (t - kstMidnight(t) - curH * 3600000) / 3600000;
  const hours = d.plan.map((x, h) => (h < curH ? x : h === curH ? x * frac : 0));
  const focusSec = Math.round(hours.reduce((a, x) => a + x, 0));
  if (focusSec < 60) return null;                                    //아직 시작 안 함
  const studying = t < end && d.plan[curH] > 0;
  return {
    focusSec,
    awaySec: 0,
    combos: Math.floor((focusSec / 1500) * d.p.comboRate),
    distractions: Math.round((focusSec / 3600) * d.p.distractRate),
    studying,
    lastSeen: studying ? t : Math.min(t, start + (curH + 1) * 3600000),
    hours: hours.map((x) => Math.round(x)),
    via: 'seed',
  };
}
