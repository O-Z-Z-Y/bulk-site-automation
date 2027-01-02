/**
 * 네이버 서치어드바이저 '직접 접속 색인' 자동화
 *
 *  - 서치어드바이저에는 공개 API가 없다 → 로그인된 브라우저(Aside)로 콘솔을 조작한다.
 *  - 절차(콘솔 UI 기준):
 *      1) 사이트 등록  https://searchadvisor.naver.com/console/board → 사이트 추가(URL 입력)
 *      2) 소유확인     HTML 메타태그(name="naver-site-verification") 방식 — 우리 빌드에 코드가 이미 있어야 함
 *                      (코드 없으면 콘솔이 보여주는 meta 코드를 받아 우리에게 반환 → 사이트에 반영 후 재검증)
 *      3) 사이트맵 제출  요청 → 사이트맵 제출 (`/sitemap.xml`)
 *      4) 수집요청      요청 → 웹 페이지 수집 (URL 입력 → 확인)
 *
 *  - 실행은 `ASIDE_BIN`(기본 aside CLI)을 통해 considered: `aside exec --json --permission full-access --effort low`
 *  - Aside가 없거나 실패하면 명확한 사유를 반환(사이트 등록은 사람이 1회할 수 있음).
 *
 *  환경변수:
 *   ASIDE_BIN=/path/to/aside (기본: aside → Windows C:\Users\...\Aside\CLI\current\aside.exe)
 *   NAVER_CONSOLE_TIMEOUT=180 (초)
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { cfg } from './env.js';
import { log } from './logger.js';
import { getSite } from './sites.js';
import { createIssue } from './issues.js';

const BOARD = 'https://searchadvisor.naver.com/console/board';

function asideBin() {
  if (cfg('ASIDE_BIN')) return cfg('ASIDE_BIN');
  const candidates = [
    'aside',
    'C:/Users/admin/AppData/Local/Aside/CLI/current/aside.exe',
    '/usr/local/bin/aside',
    '/usr/bin/aside',
  ];
  for (const c of candidates) {
    try {
      if (c === 'aside' || fs.existsSync(c)) return c;
    } catch { /* ignore */ }
  }
  return 'aside';
}

/** 브리지(호스트의 Aside) 호출 — 컨테이너에서 Aside 로그인 브라우저 사용 */
async function runAsideViaBridge(prompt, { timeoutSec = Number(cfg('NAVER_CONSOLE_TIMEOUT', '240')) } = {}) {
  const base = cfg('ASIDE_BRIDGE_URL').replace(/\/$/, '');
  const headers = { 'Content-Type': 'application/json' };
  if (cfg('ASIDE_BRIDGE_TOKEN')) headers.Authorization = `Bearer ${cfg('ASIDE_BRIDGE_TOKEN')}`;
  const res = await fetch(`${base}/exec`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ prompt, timeoutSec: Math.min(600, timeoutSec), title: '네이버 서치어드바이저 자동 등록' }),
    signal: AbortSignal.timeout((timeoutSec + 30) * 1000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, error: data.error || `bridge ${res.status}`, raw: JSON.stringify(data).slice(0, 500) };
  return { ok: data.ok, status: data.status, text: data.answer, json: data.json, raw: data.raw };
}

function runAsideLocal(prompt, { timeoutSec = Number(cfg('NAVER_CONSOLE_TIMEOUT', '240')) } = {}) {
  const bin = asideBin();
  const args = ['exec', '--json', '--effort', 'low', '--permission', 'full-access', '--timeout', `${timeoutSec}s`, '--title', '네이버 서치어드바이저 자동 등록', prompt];
  // Windows 에서는 shell:true 로 .exe 를 호출하면 실패(status 255) → shell 없이 직접 실행
  const r = spawnSync(bin, args, { encoding: 'utf8', timeout: (timeoutSec + 30) * 1000, windowsHide: true });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
  if (r.error) return { ok: false, error: String(r.error.message || r.error), raw: out };
  // --json 출력이면 파싱 시도
  let parsed = null;
  try {
    const idx = out.indexOf('{');
    if (idx >= 0) parsed = JSON.parse(out.slice(idx));
  } catch { /* text output */ }
  return { ok: r.status === 0, status: r.status, text: parsed?.answer || out, json: parsed, raw: out };
}

async function runAside(prompt, opts = {}) {
  if (cfg('ASIDE_BRIDGE_URL')) return runAsideViaBridge(prompt, opts);
  return runAsideLocal(prompt, opts);
}

/** aside --json answer 문자열에서 JSON 객체 추출 (answer 가 이스케이프된 JSON 문자열일 수 있음) */
function extractAnswerJson(text) {
  const t = String(text || '').replace(/^"+|"+$/g, '');
  const tries = [t, t.replace(/\\"/g, '"').replace(/\\\\/g, '\\')];
  for (const s of tries) {
    try { const o = JSON.parse(s); if (o && typeof o === 'object') return o; } catch { /* next */ }
    const m = s.match(/\{[\s\S]*\}/);
    if (m) { try { return JSON.parse(m[0]); } catch { /* next */ } }
  }
  return null;
}

/** 사이트 URL 정규화 */
function siteUrl(site) {
  return (site.deploy?.result?.url || site.baseUrl || (site.customDomain ? `https://${site.customDomain}` : '')).replace(/\/$/, '');
}

/**
 * 네이버 콘솔에서 사이트 등록 + 소유확인 + 사이트맵/수집요청
 * @param {string} slug
 * @param {{ submitSitemap?: boolean, requestIndexing?: boolean, dryRun?: boolean }} opts
 */
export async function registerSiteOnNaverConsole(slug, opts = {}) {
  const { submitSitemap = true, requestIndexing = true } = opts;
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const url = siteUrl(site);
  if (!url) return { slug, ok: false, error: '배포 URL 없음' };

  const prompt = `네이버 서치어드바이저 콘솔(${BOARD})에 로그인된 상태를 그대로 사용해서 아래 작업을 해줘.
사이트 URL: ${url}

1) 콘솔에서 이 사이트가 이미 등록돼 있는지 확인. 없으면 '사이트 추가'로 등록(URL을 입력).
2) 소유확인이 안 돼 있으면: 'HTML 태그' 방법을 선택해 주는 메타태그 코드(<meta name="naver-site-verification" content="...">)를 그대로 알려줘(우리가 사이트에 넣을 것). 이미 되어 있으면 '소유확인 완료'라고 알려줘.
3) ${submitSitemap ? `소유확인이 돼 있으면 '요청 > 사이트맵 제출'에 ${url}/sitemap.xml 제출해줘.` : ''}
4) ${requestIndexing ? `'요청 > 웹 페이지 수집'에 ${url} 을 입력해 수집 요청을 해줘.` : ''}
5) 결과를 아래 형식으로만 답해: {"registered":true|false,"verified":true|false,"metaCode":"...","sitemap":"ok|fail|skip","indexing":"ok|fail|skip","note":"..."}`;

  const r = await runAside(prompt);
  if (!r.ok && !r.json) {
    log.warn('네이버 콘솔 자동화 실패', { slug, error: (r.error || r.raw || '').slice(0, 300) });
    createIssue({
      slug, source: 'register', severity: 'medium',
      title: '네이버 콘솔 자동 등록 실패', detail: String(r.error || r.raw || '').slice(0, 1200),
      dedupeKey: `naver-console:${slug}`,
    });
    return { slug, ok: false, error: String(r.error || r.raw || 'aside 실패').slice(0, 500) };
  }
  // 응답에서 JSON 추출
  const text = String(r.json?.answer || r.text || r.raw || '');
  const data = extractAnswerJson(text);
  const out = {
    slug, url, ok: Boolean(data?.registered) && data?.verified !== false,
    registered: Boolean(data?.registered), verified: data?.verified !== false,
    metaCode: data?.metaCode || '', sitemap: data?.sitemap || 'skip', indexing: data?.indexing || 'skip',
    note: data?.note || text.slice(0, 300), raw: text.slice(0, 800),
  };
  log.info('네이버 콘솔 등록', { slug, ok: out.ok, registered: out.registered, verified: out.verified });
  return out;
}

/** 사이트의 네이버 콘솔 등록 상태(이미 등록됐는지)만 확인 */
export async function checkNaverConsole(slug) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const url = siteUrl(site);
  const r = await runAside(`네이버 서치어드바이저 콘솔(${BOARD})에서 ${url} 이 등록돼 있는지, 소유확인이 됐는지만 확인해서 {"registered":true|false,"verified":true|false} 로만 답해줘.`, { timeoutSec: 120 });
  const text = String(r.json?.answer || r.text || r.raw || '');
  const d = extractAnswerJson(text);
  return { slug, url, registered: Boolean(d?.registered), verified: Boolean(d?.verified), text: text.slice(0, 300) };
}
