//server/.env 읽기 — 시연용 설정(Supabase 비밀 키 등)을 파일에 한 번 적어 두고 node server/server.js 만으로 실행
//  형식: 한 줄에 하나씩 KEY=VALUE (# 로 시작하는 줄은 메모)
//  이미 정해진 환경변수는 덮어쓰지 않음. 자동 테스트는 BUILD_NO_DOTENV=1 로 이 파일을 무시함 (테스트가 실제 DB에 쓰지 않게)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), '.env');
if (process.env.BUILD_NO_DOTENV !== '1' && fs.existsSync(file)) {
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (!m || line.trim().startsWith('#')) continue;
    const value = m[2].replace(/^(['"])(.*)\1$/, '$2');                    //따옴표로 감싸도 됨
    if (value && process.env[m[1]] === undefined) process.env[m[1]] = value;
  }
}
