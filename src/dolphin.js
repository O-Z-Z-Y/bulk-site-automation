/**
 * Dolphin Anty 연동 (로컬 앱 API + 클라우드 API)
 *
 * 확인된 사실(앱 번들/문서 기준):
 *  - 로컬 API: http://127.0.0.1:3001 (또는 앱이 고른 포트), Host 가 localhost/127.0.0.1 이어야 함
 *  - 로컬 API 인증: `X-Anty-Session-Token`(앱 세션) 또는 `POST /v1.0/auth/login-with-token {token: JWT}` 로
 *    웹 API 토큰(JWT)을 등록한 뒤 Cookie 세션으로 호출. Authorization: Bearer 는 로컬 API가 무시.
 *  - 클라우드 API: https://dolphin-anty-api.com (Bearer JWT). 목록은 GET /browser_profiles/list-cursor 로 변경됨
 *  - 프로필 시작은 로컬 API 전용: POST /v1.0/browser_profiles/{id}/start?automation=1
 *
 * 환경변수:
 *   DOLPHIN_USE=true
 *   DOLPHIN_API_TOKEN   (웹 API 섹션에서 발급한 JWT — 로컬/클라우드 공용)
 *   DOLPHIN_API_URL     로컬: http://host.docker.internal:3001/v1.0 (기본)
 *   DOLPHIN_CLOUD_URL   https://dolphin-anty-api.com (목록/생성 등 관리용)
 *   DOLPHIN_HOST_HEADER Host 헤더 강제값 (기본 localhost:3001)
 */
import { cfg } from './env.js';
import { log } from './logger.js';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';

let loginState = { attempted: false, cookie: null, at: 0, error: null };

function localBase() {
  return cfg('DOLPHIN_API_URL', 'http://host.docker.internal:3001/v1.0').replace(/\/$/, '');
}
function cloudBase() {
  return cfg('DOLPHIN_CLOUD_URL', 'https://dolphin-anty-api.com').replace(/\/$/, '');
}
export function dolphinEnabled() {
  return String(cfg('DOLPHIN_USE', 'false')).toLowerCase() === 'true' && Boolean(cfg('DOLPHIN_API_TOKEN'));
}
function hostHeader() {
  return cfg('DOLPHIN_HOST_HEADER', 'localhost:3001');
}

/** node:http/https 직접 요청 — fetch(undici)는 Host 헤더 오버라이드를 무시한다 */
function rawRequest(urlStr, { method = 'GET', headers = {}, body, timeoutMs = Number(cfg('DOLPHIN_TIMEOUT_MS', '20000')) } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const lib = u.protocol === 'https:' ? https : http;
    const req = lib.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === 'https:' ? 443 : 80),
        path: u.pathname + u.search,
        method,
        headers: { ...headers, Host: u.hostname.includes('127.0.0.1') || u.hostname === 'localhost' ? hostHeader() : HostOf(u) },
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, text: data, headers: res.headers, url: urlStr }));
      }
    );
    req.setTimeout(timeoutMs, () => req.destroy(new Error('Dolphin API timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}
function HostOf(u) {
  // localhost 로 오는 요청만 호스트 검사를 통과해야 하므로, 로컬 호스트 계열이면 강제값
  if (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname === 'host.docker.internal') return hostHeader();
  return u.host;
}

function token() {
  const t = cfg('DOLPHIN_API_TOKEN');
  if (!t) throw new Error('DOLPHIN_API_TOKEN 이 필요합니다.');
  return t;
}

/** 로컬 API 로그인: JWT → 로컬 세션(쿠키) 확보. 성공 후 로컬 API 호출에 Cookie 를 붙인다 */
export async function ensureLocalSession({ force = false } = {}) {
  if (!force && loginState.cookie && Date.now() - loginState.at < 10 * 60 * 1000) return loginState.cookie;
  const res = await rawRequest(`${localBase()}/auth/login-with-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: token() }),
  });
  let data;
  try { data = JSON.parse(res.text); } catch { data = { raw: res.text }; }
  if (!res.ok || data.success === false) {
    loginState = { attempted: true, cookie: null, at: Date.now(), error: `login-with-token ${res.status}: ${res.text.slice(0, 200)}` };
    const err = new Error(loginState.error);
    err.status = res.status;
    throw err;
  }
  const setCookie = res.headers['set-cookie'];
  loginState = { attempted: true, cookie: setCookie ? setCookie.map((c) => c.split(';')[0]).join('; ') : null, at: Date.now(), error: null };
  log.info('Dolphin 로컬 로그인 성공', { hasCookie: Boolean(loginState.cookie) });
  return loginState.cookie;
}

/** 로컬 API 호출 (자동 로그인 + Cookie) */
async function localCall(route, { method = 'GET', body, retry = true } = {}) {
  const cookie = await ensureLocalSession().catch(() => null);
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const res = await rawRequest(`${localBase()}${route}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data;
  try { data = JSON.parse(res.text); } catch { data = { raw: res.text }; }
  if (!res.ok) {
    if (res.status === 401 && retry) {
      await ensureLocalSession({ force: true });
      return localCall(route, { method, body, retry: false });
    }
    const err = new Error(`Dolphin local ${res.status}: ${(data?.error && typeof data.error === 'object' ? data.error.text || data.error.code : data?.error) || res.text.slice(0, 200)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/** 클라우드 API 호출 (Bearer JWT) */
async function cloudCall(route, { method = 'GET', body } = {}) {
  const res = await rawRequest(`${cloudBase()}${route}`, {
    method,
    headers: { Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data;
  try { data = JSON.parse(res.text); } catch { data = { raw: res.text }; }
  if (!res.ok) {
    const err = new Error(`Dolphin cloud ${res.status}: ${res.text.slice(0, 200)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/** 연결 진단 */
export async function probeDolphin() {
  const out = [];
  // 1) 로컬 API + login-with-token
  try {
    const session = await ensureLocalSession({ force: true });
    const r = await rawRequest(`${localBase()}/browser_profiles/running`, { headers: session ? { Cookie: session } : {} });
    out.push({ base: localBase(), status: r.status, body: r.text.slice(0, 160), session: Boolean(session) });
  } catch (e) {
    out.push({ base: localBase(), error: String(e.message || e) });
  }
  // 2) 클라우드 목록
  try {
    const r = await cloudCall('/browser_profiles/list-cursor?limit=1');
    out.push({ base: cloudBase(), status: 200, body: `profiles total=${r.total ?? (r.data || []).length}` });
  } catch (e) {
    out.push({ base: cloudBase(), error: String(e.message || e) });
  }
  return out;
}

/** 프로필 목록 (클라우드) */
export async function listProfiles({ limit = 100, query } = {}) {
  // 스펙: query 는 배열 파라미터(query[]=...)
  const q = query ? `&query[]=${encodeURIComponent(query)}` : '';
  const r = await cloudCall(`/browser_profiles/list-cursor?limit=${limit}${q}`);
  return r;
}

/** 로컬에서 실행 중인 프로필 목록 */
export async function runningProfiles() {
  return localCall('/browser_profiles/running');
}

/** 프로필 시작 (로컬 API 전용) — automation=1 → CDP ws 주소 반환 */
export async function startProfile(profileId, { headless = false } = {}) {
  // 스펙(browser_profile_start): body 의 automation / headless / noTabs 로 지정
  const body = { automation: true, headless: Boolean(headless) };
  if (headless) body.noTabs = true;
  const r = await localCall(`/browser_profiles/${profileId}/start`, { method: 'POST', body });
  // 실제 응답: { success: true, automation: { port, wsEndpoint }, windowPlacement? }
  const auto = r?.automation || r?.data?.automation || null;
  let ws = auto?.wsEndpoint || r?.wsEndpoint || r?.data?.wsEndpoint || null;
  // wsEndpoint 가 상대 경로(/devtools/browser/xxx)면 host + port 로 절대 URL 화
  if (ws && ws.startsWith('/')) {
    const host = cfg('DOLPHIN_CDP_HOST', 'host.docker.internal');
    ws = `ws://${host}:${auto?.port || 0}${ws}`;
  }
  return { ws, raw: r };
}

/** 프로필 중지 (스펙상 GET) */
export async function stopProfile(profileId) {
  return localCall(`/browser_profiles/${profileId}/stop`, { method: 'GET' });
}

/** 사이트용 프로필 확보 (bsa-<slug> 이름 재사용/생성) */
export async function ensureProfile(site, fingerprint) {
  const name = `bsa-${site.slug}`;
  const list = await listProfiles({ limit: 100, query: name });
  const found = (list?.data || []).find((p) => p.name === name);
  if (found) return found;

  // Dolphin 은 완전한 지문 객체를 요구한다 → 헬퍼 API 로 핵심 지문을 받아 그대로 전달
  const platform = fingerprint?.platform === 'MacIntel' ? 'macos' : 'windows';
  const version = String(cfg('DOLPHIN_BROWSER_VERSION', '131'));
  const fpRes = await cloudCall(`/fingerprints/fingerprint?platform=${platform}&browser_type=anty&browser_version=${version}`);

  const body = {
    name,
    platform,
    browserType: 'anty',
    platformVersion: platform === 'windows' ? '10.0.0' : '14.0',
    notes: [`bulk-site-automation ${site.slug}`],
    fingerprint: fpRes,
  };
  // 사용자 지문(UA/타임존/언어) 일부 덮어쓰기
  const fpUa = fpRes?.useragent?.value || fpRes?.useragent || fingerprint?.ua;
  body.useragent = { mode: 'manual', value: fpUa || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36' };
  if (fingerprint?.timezone) body.timezone = { mode: 'manual', value: fingerprint.timezone };
  if (fingerprint?.locale) body.locale = { mode: 'manual', value: fingerprint.locale };

  const created = await cloudCall('/browser_profiles', { method: 'POST', body });
  const id = created?.id || created?.data?.id || created?.browser_profile?.id;
  log.info('Dolphin 프로필 생성', { slug: site.slug, id });
  return { ...(created?.data || created || {}), id };
}

/** Playwright connectOverCDP 로 Dolphin 프로필 제어 */
export async function launchDolphin(site, { fingerprint, headless = false } = {}) {
  let chromium;
  try {
    const pw = await import('playwright-core').catch(() => import('playwright'));
    chromium = pw.chromium;
  } catch {
    throw new Error('playwright-core 미설치: `npm install playwright-core` 을 실행하세요.');
  }
  const profile = await ensureProfile(site, fingerprint);
  const { ws, raw } = await startProfile(profile.id, { headless });
  if (!ws) throw new Error('Dolphin start 응답에 ws 엔드포인트가 없습니다.');
  // CDP 는 Host 헤더가 127.0.0.1/localhost 여야 한다. 컨테이너에서 호스트 브라우저로 붙을 때
  // Host 를 127.0.0.1 로 보내기 위해 로컬 TCP 포워더(127.0.0.1:0 → cdpHost:port)를 경유한다.
  const cdpPort = raw?.automation?.port || new URL(ws).port;
  const cdpHost = cfg('DOLPHIN_CDP_HOST', 'host.docker.internal');
  const forwarder = net.createServer((client) => {
    const upstream = net.connect(Number(cdpPort), cdpHost, () => {
      client.pipe(upstream);
      upstream.pipe(client);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
  });
  await new Promise((res) => forwarder.listen(0, '127.0.0.1', res));
  const localPort = forwarder.address().port;
  const localUrl = `http://127.0.0.1:${localPort}`;
  const browser = await chromium.connectOverCDP(localUrl);
  const context = browser.contexts()[0] || (await browser.newContext());
  const page = context.pages()[0] || (await context.newPage());
  const close = async () => {
    try { await browser.close(); } catch { /* ignore */ }
    try { forwarder.close(); } catch { /* ignore */ }
  };
  return { browser, context, page, profileId: profile.id, profileName: profile.name, ws, localUrl, close };
}
