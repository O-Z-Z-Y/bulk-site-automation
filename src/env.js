import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 아주 단순한 .env 로더 (dotenv 의존성 없이) */
export function loadEnv(file = path.join(ROOT, '.env')) {
  if (!fs.existsSync(file)) return;
  const text = fs.readFileSync(file, 'utf8');
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    // 빈 값/예시값(change-me, xxx…)은 쉘이 넘긴 실제 환경변수를 덮지 않도록 보존
    const isPlaceholder = !value || value.startsWith('xxxx') || value.startsWith('sk-or-v1-xxx') || value.startsWith('change-me');
    // 쉘/프로세스가 이미 실제 값을 넘긴 경우엔 유지, 그 외에는 .env 값으로 채운다
    if (process.env[key] !== undefined && process.env[key] !== '') continue;
    if (isPlaceholder) continue;
    process.env[key] = value;
  }
}

loadEnv();

export function cfg(key, fallback = '') {
  return process.env[key] ?? fallback;
}

export function requireEnv(keys, context = '') {
  const missing = keys.filter((k) => !process.env[k] || process.env[k].startsWith('xxxx'));
  if (missing.length) {
    const err = new Error(
      `환경변수 누락: ${missing.join(', ')}${context ? ` (${context})` : ''}`
    );
    err.code = 'MISSING_ENV';
    err.missing = missing;
    throw err;
  }
}
