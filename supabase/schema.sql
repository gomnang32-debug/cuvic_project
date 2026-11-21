-- BUILD 대학교 기록 저장용 표 (Supabase SQL Editor에 붙여 넣으면 됨)
-- 서버(server/store.js)만 비밀 키(SUPABASE_SECRET_KEY)로 읽고 씀.
-- RLS를 켜고 정책을 하나도 만들지 않아서, 공개 키(publishable/anon)로는 아무것도 읽거나 쓸 수 없음.

--사용자 1명 = 1행
create table if not exists public.build_users (
  id          text primary key,                 --서버가 만든 사용자 ID (UUID 문자열)
  data        jsonb not null,                   --학교·학과·닉네임·토큰 해시·가입 시각
  updated_at  timestamptz not null default now() --서버가 저장할 때마다 채움
);

--사용자 하루 기록 1개 = 1행
create table if not exists public.build_days (
  date        text not null,                    --한국 날짜 'YYYY-MM-DD'
  user_id     text not null references public.build_users(id) on delete cascade,
  data        jsonb not null,                   --순공·뺀 시간·콤보·이탈·시간대별 기록
  updated_at  timestamptz not null default now(),
  primary key (date, user_id)
);
create index if not exists build_days_user_id_idx on public.build_days (user_id);

--학교 목록·순위·실시간 소식
create table if not exists public.build_meta (
  key         text primary key,                 --'schools' | 'ranks' | 'events:YYYY-MM-DD'
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

--공개 키로는 접근 불가 (비밀 키는 RLS를 건너뜀)
alter table public.build_users enable row level security;
alter table public.build_days  enable row level security;
alter table public.build_meta  enable row level security;
