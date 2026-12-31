/**
 * 대시보드 환경설정 (.env 편집)
 *  - 화이트리스트 키만 수정 가능 (임의 키 주입 방지)
 *  - GET: 값은 마스킹(비밀) 또는 원문(일반)으로 반환 + 설정 여부
 *  - POST: 변경된 키만 .env 에 반영 + process.env 즉시 반영(재시작 없이 대부분 동작)
 *  - 서비스별 연결 테스트
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, cfg } from './env.js';
import { log } from './logger.js';

export const ENV_FILE = path.join(ROOT, '.env');

/** 그룹/라벨/비밀여부 정의 — 대시보드 표시 순서 */
export const SETTING_SPECS = [
  // LLM
  { key: 'OPENROUTER_API_KEY', group: 'OpenRouter', label: 'API 키', secret: true, placeholder: 'sk-or-v1-...' },
  { key: 'MODEL_PLANNER', group: 'OpenRouter', label: 'planner 모델', placeholder: 'deepseek/deepseek-v4.1-flash-1214' },
  { key: 'MODEL_WRITER', group: 'OpenRouter', label: 'writer 모델', placeholder: 'deepseek/deepseek-v4.1-flash-1214' },
  { key: 'MODEL_QA', group: 'OpenRouter', label: 'qa 모델', placeholder: 'deepseek/deepseek-v4.1-flash-1214' },
  { key: 'MODEL_DEPLOY', group: 'OpenRouter', label: 'deployer 모델', placeholder: 'deepseek/deepseek-v4.1-flash-1214' },
  // Cloudflare
  { key: 'CLOUDFLARE_API_TOKEN', group: 'Cloudflare Pages', label: 'API 토큰', secret: true, placeholder: 'Cloudflare API Token (Cloudflare Pages: Edit)' },
  { key: 'CLOUDFLARE_ACCOUNT_ID', group: 'Cloudflare Pages', label: 'Account ID', placeholder: '32자 계정 ID' },
  // Netlify
  { key: 'NETLIFY_AUTH_TOKEN', group: 'Netlify', label: 'Personal Access Token', secret: true, placeholder: 'netlify PAT' },
  { key: 'NETLIFY_TEAM_ID', group: 'Netlify', label: 'Team ID (선택)', placeholder: '' },
  // 닷홈
  { key: 'DOTHOME_FTP_HOST', group: '닷홈 웹호스팅', label: 'FTP 호스트', placeholder: 'ftp.dothome.co.kr' },
  { key: 'DOTHOME_FTP_PORT', group: '닷홈 웹호스팅', label: 'FTP 포트', placeholder: '21' },
  { key: 'DOTHOME_FTP_USER', group: '닷홈 웹호스팅', label: 'FTP 아이디', placeholder: '닷홈 계정 아이디' },
  { key: 'DOTHOME_FTP_PASSWORD', group: '닷홈 웹호스팅', label: 'FTP 비밀번호', secret: true, placeholder: '' },
  { key: 'DOTHOME_FTP_ROOT', group: '닷홈 웹호스팅', label: 'FTP 루트 경로', placeholder: '/www' },
  { key: 'DOTHOME_DOMAIN', group: '닷홈 웹호스팅', label: '도메인 (표시용)', placeholder: '아이디.dothome.co.kr' },
  // 네이버
  { key: 'NAVER_SA_ACCESS_LICENSE', group: '네이버 서치어드바이저', label: '액세스 라이선스', secret: true, placeholder: '' },
  { key: 'NAVER_SA_SECRET_KEY', group: '네이버 서치어드바이저', label: '비밀키', secret: true, placeholder: '' },
  { key: 'NAVER_SA_SITE_ID', group: '네이버 서치어드바이저', label: '기본 사이트 ID', placeholder: 'example.com' },
  { key: 'NAVER_VERIFICATION_CODE', group: '네이버 서치어드바이저', label: '소유확인 코드(공통)', placeholder: '' },
  // GA4
  { key: 'GA4_MEASUREMENT_ID', group: 'GA4', label: '측정 ID', placeholder: 'G-XXXXXXXXXX' },
  { key: 'GA4_PROPERTY_ID', group: 'GA4', label: '속성 ID (숫자)', placeholder: '123456789' },
  // 모니터링/기타
  { key: 'MONITOR_WEBHOOK_URL', group: '모니터링 · 기타', label: '웹훅 URL', secret: true, placeholder: 'https://discord.com/api/webhooks/...' },
  { key: 'MONITOR_INTERVAL_MIN', group: '모니터링 · 기타', label: '모니터링 주기(분)', placeholder: '60' },
  { key: 'RANKCHECK_ENABLED', group: '모니터링 · 기타', label: '키워드 노출 체크', placeholder: 'true' },
  { key: 'RANKCHECK_ENGINE', group: '모니터링 · 기타', label: '랭크 체크 엔진', placeholder: 'naver | google' },
  { key: 'GOOGLE_SHEETS_ID', group: '모니터링 · 기타', label: 'Google Sheets ID', placeholder: '' },
  { key: 'API_TOKEN', group: '모니터링 · 기타', label: 'API 토큰', secret: true, placeholder: '' },
  // 브라우저 지문 / Dolphin Anty
  { key: 'BROWSER_STEALTH', group: '브라우저 지문 · Dolphin Anty', label: '자체 stealth 사용', placeholder: 'true' },
  { key: 'PROXY_POOL', group: '브라우저 지문 · Dolphin Anty', label: '프록시 풀 (쉼표 구분)', secret: true, placeholder: 'http://user:pass@host:port,http://...' },
  { key: 'SITE_PROXY', group: '브라우저 지문 · Dolphin Anty', label: '사이트 고정 프록시', secret: true, placeholder: 'http://user:pass@host:port' },
  { key: 'DOLPHIN_USE', group: '브라우저 지문 · Dolphin Anty', label: 'Dolphin Anty 사용', placeholder: 'true' },
  { key: 'DOLPHIN_API_URL', group: '브라우저 지문 · Dolphin Anty', label: 'Dolphin API URL', placeholder: 'http://host.docker.internal:3001/api/v1' },
  { key: 'DOLPHIN_API_TOKEN', group: '브라우저 지문 · Dolphin Anty', label: 'Dolphin API 토큰', secret: true, placeholder: '웹 계정 → API 섹션에서 생성한 토큰' },
  // 가상 이메일 / 캡차 솔버 / 회원가입
  { key: 'EMAIL_PROVIDER', group: '가상 이메일 · 캡차 · 회원가입', label: '이메일 제공자', placeholder: 'mailsac | maildrop | mailtm' },
  { key: 'MAILSAC_API_KEY', group: '가상 이메일 · 캡차 · 회원가입', label: 'Mailsac API 키', secret: true, placeholder: 'mailsac.com/api-keys' },
  { key: 'EMAIL_DOMAIN', group: '가상 이메일 · 캡차 · 회원가입', label: '이메일 도메인(선택)', placeholder: 'mailsac.com' },
  { key: 'SIMPLELOGIN_API_KEY', group: '가상 이메일 · 캡차 · 회원가입', label: 'SimpleLogin API 키 (별칭)', secret: true, placeholder: '' },
  { key: 'ADDY_API_KEY', group: '가상 이메일 · 캡차 · 회원가입', label: 'addy.io API 키 (별칭)', secret: true, placeholder: '' },
  { key: 'TESTMAIL_API_KEY', group: '가상 이메일 · 캡차 · 회원가입', label: 'testmail.app API 키', secret: true, placeholder: '' },
  { key: 'TESTMAIL_NAMESPACE', group: '가상 이메일 · 캡차 · 회원가입', label: 'testmail.app namespace', placeholder: '' },
  { key: 'CAPTCHA_PROVIDER', group: '가상 이메일 · 캡차 · 회원가입', label: '캡차 솔버', placeholder: 'capsolver | 2captcha' },
  { key: 'CAPSOLVER_API_KEY', group: '가상 이메일 · 캡차 · 회원가입', label: 'CapSolver 키', secret: true, placeholder: '' },
  { key: 'TWOCAPTCHA_API_KEY', group: '가상 이메일 · 캡차 · 회원가입', label: '2Captcha 키 (폴백)', secret: true, placeholder: '' },
  { key: 'SIGNUP_PASSWORD', group: '가상 이메일 · 캡차 · 회원가입', label: '가입 비밀번호', secret: true, placeholder: '비우면 랜덤 생성' },
];

const ALLOWED = new Set(SETTING_SPECS.map((s) => s.key));

function mask(v) {
  if (!v) return '';
  const s = String(v);
  if (s.length <= 8) return '****';
  return s.slice(0, 4) + '…' + s.slice(-4);
}

function isPlaceholder(v) {
  if (!v) return true;
  const s = String(v);
  return s.startsWith('xxxx') || s.startsWith('sk-or-v1-xxx') || s.startsWith('change-me') || s === 'dothome계정아이디' || s === 'dothome비밀번호' || s.startsWith('G-XXXX');
}

/** 현재 값 (마스킹) */
export function getSettings() {
  const items = SETTING_SPECS.map((s) => {
    const raw = cfg(s.key, '');
    const set = Boolean(raw) && !isPlaceholder(raw);
    return {
      ...s,
      value: s.secret ? mask(raw) : raw,
      set,
      hasValue: Boolean(raw),
      placeholder: s.placeholder || '',
    };
  });
  return { items, file: ENV_FILE };
}

/** .env 파일에 url 인코딩 없이 key=value 라인 갱신 */
export function applySettings(patch = {}) {
  const entries = Object.entries(patch).filter(([k]) => ALLOWED.has(k));
  if (!entries.length) throw new Error('수정할 수 있는 항목이 없습니다.');
  return { changed: writeSettings(entries), settings: getSettings() };
}

// 봇 인증 정보는 일반 설정 조회·수정 API에 노출하지 않는다.
export function saveTelegramSettings({ token, chatId, enabled, issues, deploys }) {
  const entries = [
    ['TELEGRAM_BOT_TOKEN', token], ['TELEGRAM_CHAT_ID', chatId],
    ['TELEGRAM_ENABLED', enabled], ['TELEGRAM_NOTIFY_ISSUES', issues], ['TELEGRAM_NOTIFY_DEPLOYS', deploys],
  ];
  writeSettings(entries);
}

function writeSettings(entries) {
  let text = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '';
  const lines = text.split(/\r?\n/);
  const changed = [];
  for (const [key, rawVal] of entries) {
    let value = rawVal == null ? '' : String(rawVal).trim();
    // 마스킹된 값(xxx…yyyy)을 그대로 다시 보내는 경우 무시 (값 유지)
    if (/^.{4}….{4}$/.test(value)) continue;
    // 비밀값에 줄바꿈/따옴표 포함 시 정리
    value = value.replace(/[\r\n]+/g, '');
    const idx = lines.findIndex((l) => l.startsWith(key + '='));
    if (idx >= 0) lines[idx] = `${key}=${value}`;
    else lines.push(`${key}=${value}`);
    changed.push(key);
  }
  if (changed.length) {
    fs.writeFileSync(ENV_FILE, lines.join('\n'), 'utf8');
    for (const key of changed) {
      process.env[key] = lines.find(line => line.startsWith(key + '=')).slice(key.length + 1);
    }
    log.info('설정 변경 저장', { keys: changed });
  }
  return changed;
}

/** 서비스별 연결 테스트 */
export async function testSettings(which = 'all') {
  const results = {};
  const testLLM = which === 'all' || which === 'openrouter';
  const testCF = which === 'all' || which === 'cloudflare';
  const testNetlify = which === 'all' || which === 'netlify';
  const testSheet = which === 'all' || which === 'sheets';
  const testNaver = which === 'all' || which === 'naver';
  const testDolphin = which === 'all' || which === 'dolphin';

  if (testLLM) {
    try {
      const { chat } = await import('./llm.js');
      const r = await chat({
        model: cfg('MODEL_PLANNER', 'deepseek/deepseek-v4.1-flash-1214'),
        messages: [{ role: 'user', content: '한국어로 "ok" 라고만 답해줘.' }],
        maxTokens: 20,
      });
      results.openrouter = { ok: true, detail: `${r.model || ''} → ${String(r.content).trim().slice(0, 30)}` };
    } catch (e) {
      results.openrouter = { ok: false, detail: String(e.message || e) };
    }
  }
  if (testCF) {
    try {
      const token = cfg('CLOUDFLARE_API_TOKEN');
      const account = cfg('CLOUDFLARE_ACCOUNT_ID');
      if (!token || !account || isPlaceholder(token)) throw new Error('토큰/Account ID 미설정');
      const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/pages/projects`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.success === false) throw new Error(`Cloudflare ${res.status}: ${(data.errors || []).map((e) => e.message).join('; ') || ''}`);
      results.cloudflare = { ok: true, detail: `Pages 프로젝트 ${data.result?.length ?? 0}개 접근 가능` };
    } catch (e) {
      results.cloudflare = { ok: false, detail: String(e.message || e) };
    }
  }
  if (testNetlify) {
    try {
      const token = cfg('NETLIFY_AUTH_TOKEN');
      if (!token || isPlaceholder(token)) throw new Error('토큰 미설정');
      const res = await fetch('https://api.netlify.com/api/v1/sites?per_page=1', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error(`Netlify ${res.status}`);
      const list = await res.json().catch(() => []);
      results.netlify = { ok: true, detail: `사이트 접근 가능 (${Array.isArray(list) ? list.length : 0}+)` };
    } catch (e) {
      results.netlify = { ok: false, detail: String(e.message || e) };
    }
  }
  if (testSheet) {
    try {
      const { sheetStatus } = await import('./sheets.js');
      const s = await sheetStatus();
      results.sheets = { ok: Boolean(s.ok), detail: s.ok ? `탭: ${(s.tabs?.existing || []).join(', ')}` : s.error || '미설정' };
    } catch (e) {
      results.sheets = { ok: false, detail: String(e.message || e) };
    }
  }
  if (testNaver) {
    try {
      const lic = cfg('NAVER_SA_ACCESS_LICENSE');
      const sec = cfg('NAVER_SA_SECRET_KEY');
      if (!lic || !sec) throw new Error('네이버 Open API 키 미설정');
      const res = await fetch('https://www.searchadvisor.naver.com/api/site', {
        headers: { 'X-Naver-Client-Id': lic, 'X-Naver-Client-Secret': sec },
      });
      results.naver = { ok: res.status !== 401 && res.status !== 403, detail: `HTTP ${res.status}` };
    } catch (e) {
      results.naver = { ok: false, detail: String(e.message || e) };
    }
  }
  if (testDolphin) {
    try {
      if (String(cfg('DOLPHIN_USE', 'false')).toLowerCase() !== 'true') throw new Error('DOLPHIN_USE=false');
      if (!cfg('DOLPHIN_API_TOKEN')) throw new Error('DOLPHIN_API_TOKEN 미설정');
      const { probeDolphin } = await import('./dolphin.js');
      const probe = await probeDolphin();
      const local = probe.find((p) => p.base && p.base.includes(':3001'));
      const cloud = probe.find((p) => p.base && p.base.includes('dolphin-anty-api'));
      const parts = [];
      if (local?.error) parts.push(`로컬 실패(${local.error.slice(0, 80)})`);
      else if (local) parts.push(`로컬 ${local.status}`);
      if (cloud?.error) parts.push(`클라우드 실패(${cloud.error.slice(0, 80)})`);
      else if (cloud) parts.push(`클라우드 ${cloud.status} ${cloud.body || ''}`);
      results.dolphin = { ok: Boolean(local && !local.error && cloud && !cloud.error), detail: parts.join(' / ') };
    } catch (e) {
      results.dolphin = { ok: false, detail: String(e.message || e) };
    }
  }
  return results;
}
