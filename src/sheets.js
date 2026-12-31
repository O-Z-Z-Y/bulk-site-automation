/**
 * Google Sheets 기록 모듈 (googleapis 의존성 없이 서비스 계정 JWT + REST)
 *
 * 환경변수:
 *   GOOGLE_SERVICE_ACCOUNT_JSON  : 서비스 계정 JSON 파일 경로 (예: C:\keys\sheets-sa.json)
 *   (또는) GOOGLE_SERVICE_ACCOUNT_EMAIL + GOOGLE_PRIVATE_KEY (한 줄 \n 포함 가능)
 *   GOOGLE_SHEETS_ID             : 스프레드시트 ID (URL 의 /d/<ID>/ 부분)
 *
 * 시트가 없으면 4개 탭(Sites, Deployments, Monitoring, Registrations)을 헤더와 함께 자동 생성.
 * 실패는 로그만 남기고 파이프라인을 막지 않음(레코드 객체에 error 포함).
 */
import fs from 'node:fs';
import crypto from 'node:crypto';
import { cfg } from './env.js';
import { log } from './logger.js';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets https://www.googleapis.com/auth/webmasters.readonly';
const SHEETS_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';

export const SHEET_TABS = {
  Sites: ['timestamp', 'slug', 'title', 'provider', 'url', 'status', 'builtAt', 'deployedAt', 'notes'],
  Deployments: [
    'timestamp', 'slug', 'provider', 'url', 'deployId', 'state', 'files', 'uploaded', 'ok', 'error',
  ],
  Monitoring: [
    'timestamp', 'slug', 'url', 'httpStatus', 'responseMs', 'titleOk', 'sitemapOk', 'robotsOk',
    'ga4PageViews', 'ga4Sessions', 'ga4Users', 'ok', 'issues',
  ],
  Registrations: [
    'timestamp', 'slug', 'naverVerified', 'naverRegistered', 'naverSitemap', 'ga4Configured', 'ga4PropertyId', 'detail',
  ],
  Keywords: ['timestamp', 'slug', 'keyword', 'engine', 'rank', 'appeared', 'required', 'url', 'note'],
};

function base64url(buf) {
  return Buffer.from(buf).toString('base64').replace(/=+$/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

export function loadServiceAccount() {
  const jsonPath = cfg('GOOGLE_SERVICE_ACCOUNT_JSON');
  if (jsonPath && fs.existsSync(jsonPath)) {
    return JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
  }
  const email = cfg('GOOGLE_SERVICE_ACCOUNT_EMAIL');
  const key = cfg('GOOGLE_PRIVATE_KEY');
  if (email && key) {
    return { client_email: email, private_key: key.replace(/\\n/g, '\n') };
  }
  return null;
}

/** 사용자 OAuth 토큰(선택): GOOGLE_OAUTH_ACCESS_TOKEN(짧음) 또는 GOOGLE_OAUTH_REFRESH_TOKEN + CLIENT_ID/SECRET */
export function hasOauthToken() {
  return Boolean(cfg('GOOGLE_OAUTH_REFRESH_TOKEN') || cfg('GOOGLE_OAUTH_ACCESS_TOKEN'));
}

export function sheetsConfigured() {
  return Boolean((loadServiceAccount() || hasOauthToken()) && cfg('GOOGLE_SHEETS_ID'));
}

async function getOauthAccessToken() {
  const refresh = cfg('GOOGLE_OAUTH_REFRESH_TOKEN');
  if (refresh) {
    if (tokenCache.oauth && Date.now() < tokenCache.oauthExp - 60000) return tokenCache.oauth;
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refresh,
        client_id: cfg('GOOGLE_OAUTH_CLIENT_ID'),
        client_secret: cfg('GOOGLE_OAUTH_CLIENT_SECRET'),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Google OAuth refresh 실패 ${res.status}: ${data.error_description || data.error || JSON.stringify(data)}`);
    tokenCache.oauth = data.access_token;
    tokenCache.oauthExp = Date.now() + (data.expires_in || 3600) * 1000;
    return tokenCache.oauth;
  }
  return cfg('GOOGLE_OAUTH_ACCESS_TOKEN');
}

let tokenCache = { token: null, exp: 0 };

export async function getGoogleToken(serviceAccount = loadServiceAccount()) {
  if (!serviceAccount) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON(또는 EMAIL+PRIVATE_KEY)이 필요합니다.');
  if (tokenCache.token && Date.now() < tokenCache.exp - 60000) return tokenCache.token;

  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'RS256', typ: 'JWT' };
  const claim = {
    iss: serviceAccount.client_email,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: now,
    exp: now + 3600,
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claim))}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = base64url(signer.sign(serviceAccount.private_key));
  const jwt = `${unsigned}.${signature}`;

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google token 실패 ${res.status}: ${data.error_description || data.error || JSON.stringify(data)}`);
  tokenCache = { token: data.access_token, exp: Date.now() + (data.expires_in || 3600) * 1000 };
  return tokenCache.token;
}

async function googleFetch(url, init = {}, serviceAccount) {
  let token;
  if (serviceAccount) token = await getGoogleToken(serviceAccount);
  else if (hasOauthToken()) token = await getOauthAccessToken();
  else throw new Error('Google 인증 정보 없음 (서비스 계정 JSON 또는 OAuth 토큰)');
  const res = await fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(`Google API ${res.status}: ${data?.error?.message || text.slice(0, 500)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/** 스프레드시트 자동 생성 (서비스 계정 또는 OAuth 토큰으로). 시트 ID 반환 */
export async function createSpreadsheet({ title = 'Bulk Site Automation', spreadsheetIdHint } = {}) {
  const sa = loadServiceAccount();
  if (!sa && !hasOauthToken()) throw new Error('GOOGLE_SERVICE_ACCOUNT_JSON 또는 GOOGLE_OAUTH_* 가 필요합니다.');
  const data = await googleFetch(SHEETS_BASE, {
    method: 'POST',
    body: JSON.stringify({ properties: { title }, sheets: Object.keys(SHEET_TABS).map((t) => ({ properties: { title: t } })) }),
  }, sa);
  const id = data.spreadsheetId;
  log.info('스프레드시트 생성', { id, title });
  // 헤더 채우기 (생성 직후에는 탭만 있음)
  for (const [tab, header] of Object.entries(SHEET_TABS)) {
    try {
      await googleFetch(`${SHEETS_BASE}/${id}/values/${encodeURIComponent(tab)}!A1:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, {
        method: 'POST',
        body: JSON.stringify({ values: [header] }),
      }, sa);
    } catch (e) {
      log.warn('헤더 기록 실패', { tab, error: String(e.message || e) });
    }
  }
  return { spreadsheetId: id, url: `https://docs.google.com/spreadsheets/d/${id}`, tabs: Object.keys(SHEET_TABS) };
}

/** 시트 연결 진단: 스프레드시트 접근 + 탭 상태 */
export async function sheetStatus() {
  const id = cfg('GOOGLE_SHEETS_ID');
  const result = {
    configured: sheetsConfigured(),
    spreadsheetId: id || null,
    url: id ? `https://docs.google.com/spreadsheets/d/${id}` : null,
    auth: loadServiceAccount() ? 'service_account' : hasOauthToken() ? 'oauth' : null,
    tabs: null,
    ok: false,
    error: null,
  };
  if (!result.configured) {
    result.error = !id ? 'GOOGLE_SHEETS_ID 미설정' : 'Google 인증 정보 미설정';
    return result;
  }
  try {
    const meta = await getSheetMeta(id);
    const titles = (meta.sheets || []).map((s) => s.properties.title);
    result.tabs = { existing: titles, missing: Object.keys(SHEET_TABS).filter((t) => !titles.includes(t)) };
    result.ok = true;
  } catch (e) {
    result.error = String(e.message || e);
  }
  return result;
}

/** 시트 메타(탭 목록) 조회 */
export async function getSheetMeta(spreadsheetId = cfg('GOOGLE_SHEETS_ID')) {
  return googleFetch(`${SHEETS_BASE}/${spreadsheetId}?fields=sheets.properties`, {}, loadServiceAccount());
}

/** 없으면 탭(헤더 포함) 생성. 항상 최신 탭 목록 반환 */
export async function ensureTabs(spreadsheetId = cfg('GOOGLE_SHEETS_ID')) {
  const meta = await getSheetMeta(spreadsheetId);
  const existing = new Set((meta.sheets || []).map((s) => s.properties.title));
  const requests = [];
  for (const [title, header] of Object.entries(SHEET_TABS)) {
    if (!existing.has(title)) {
      requests.push({ addSheet: { properties: { title } } });
    }
  }
  if (requests.length) {
    await googleFetch(`${SHEETS_BASE}/${spreadsheetId}:batchUpdate`, {
      method: 'POST',
      body: JSON.stringify({ requests }),
    }, loadServiceAccount());
    for (const [title, header] of Object.entries(SHEET_TABS)) {
      if (existing.has(title)) continue;
      await appendRows(title, [header], spreadsheetId);
    }
  }
  return Object.keys(SHEET_TABS).map((t) => ({ title: t, created: !existing.has(t) }));
}

/** 탭에 행 append (VALUES_APPEND — 없으면 생성) */
export async function appendRows(tab, rows, spreadsheetId = cfg('GOOGLE_SHEETS_ID')) {
  if (!rows?.length) return { updatedRows: 0 };
  const range = `${encodeURIComponent(tab)}!A1`;
  const data = await googleFetch(
    `${SHEETS_BASE}/${spreadsheetId}/values/${range}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    { method: 'POST', body: JSON.stringify({ values: rows }) },
    loadServiceAccount()
  );
  return data.updates || { updatedRows: 0 };
}

function ts() {
  return new Date().toISOString();
}

function safe(fn) {
  // fn 은 async 함수(thunk) — 호출해서 Promise 를 받아야 한다
  return Promise.resolve()
    .then(() => fn())
    .catch((e) => {
    log.warn('sheets 기록 실패(무시)', { error: String(e.message || e) });
    return { error: String(e.message || e) };
  });
}

/** 5단계: 배포/생성 결과 기록 */
export async function recordSite(site, extras = {}) {
  if (!sheetsConfigured()) return { skipped: 'GOOGLE_SHEETS_ID/서비스계정 미설정' };
  return safe(async () => {
    await ensureTabs();
    const deploy = extras.deploy || site.deploy?.result || null;
    await appendRows('Sites', [[
      ts(),
      site.slug,
      site.title || '',
      extras.provider || site.provider || '',
      deploy?.url || site.baseUrl || '',
      deploy ? 'deployed' : site.builtAt ? 'built' : 'created',
      site.builtAt || '',
      site.deploy?.at || extras.deployedAt || '',
      extras.notes || '',
    ]]);
    if (deploy) {
      await appendRows('Deployments', [[
        ts(),
        site.slug,
        extras.provider || site.provider || '',
        deploy.url || '',
        deploy.deploymentId || deploy.deployId || '',
        deploy.state || deploy.error || '',
        String(deploy.files ?? ''),
        String(deploy.uploaded ?? ''),
        deploy.error ? 'false' : 'true',
        deploy.error || '',
      ]]);
    }
    return { ok: true };
  });
}

export async function recordDeployment({ slug, provider, result, error }) {
  if (!sheetsConfigured()) return { skipped: '시트 미설정' };
  return safe(async () => {
    await ensureTabs();
    await appendRows('Deployments', [[
      ts(),
      slug,
      provider || '',
      result?.url || '',
      result?.deploymentId || result?.deployId || '',
      error ? 'error' : result?.state || 'ok',
      String(result?.files ?? ''),
      String(result?.uploaded ?? ''),
      error ? 'false' : 'true',
      error || '',
    ]]);
    return { ok: true };
  });
}

export async function recordRegistration({ slug, data }) {
  if (!sheetsConfigured()) return { skipped: '시트 미설정' };
  return safe(async () => {
    await ensureTabs();
    await appendRows('Registrations', [[
      ts(),
      slug,
      String(Boolean(data?.naver?.verified)),
      String(Boolean(data?.naver?.registered)),
      String(Boolean(data?.naver?.sitemapOk)),
      String(Boolean(data?.ga4?.configured)),
      data?.ga4?.propertyId || '',
      JSON.stringify(data || {}).slice(0, 900),
    ]]);
    return { ok: true };
  });
}

export async function recordMonitoring({ slug, url, checks, ga4, ok, issues }) {
  if (!sheetsConfigured()) return { skipped: '시트 미설정' };
  return safe(async () => {
    await ensureTabs();
    await appendRows('Monitoring', [[
      ts(),
      slug,
      url || '',
      String(checks?.httpStatus ?? ''),
      String(checks?.responseMs ?? ''),
      String(checks?.titleOk ?? ''),
      String(checks?.sitemapOk ?? ''),
      String(checks?.robotsOk ?? ''),
      String(ga4?.pageViews ?? ''),
      String(ga4?.sessions ?? ''),
      String(ga4?.users ?? ''),
      ok ? 'true' : 'false',
      (issues || []).join(' | '),
    ]]);
    return { ok: true };
  });
}

/** 키워드 노출 결과 기록 (Keywords 탭) */
export async function recordKeywordRanks({ slug, engine, results }) {
  if (!sheetsConfigured()) return { skipped: '시트 미설정' };
  return safe(async () => {
    await ensureTabs();
    const rows = (results || []).map((r) => [
      ts(),
      slug,
      r.keyword || '',
      r.engine || engine || '',
      r.rank == null ? '' : String(r.rank),
      r.appeared ? 'true' : 'false',
      r.required ? 'true' : 'false',
      r.topUrl || '',
      r.error ? r.error : r.blocked ? 'blocked' : '',
    ]);
    if (rows.length) await appendRows('Keywords', rows);
    return { ok: true, rows: rows.length };
  });
}
