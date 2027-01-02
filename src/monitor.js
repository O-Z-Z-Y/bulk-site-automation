/**
 * 7단계: 모니터링
 *  - HTTP 상태/응답시간, 타이틀 존재, robots.txt/sitemap.xml 응답
 *  - GA4(Data API): 오늘 페이지뷰/세션/사용자 (속성 ID 있으면)
 *  - 이상 시 webhook 알림 (MONITOR_WEBHOOK_URL: 디스코드/슬랙 등 JSON POST)
 *  - 결과는 state/monitor.json + (설정 시) Google Sheets Monitoring 탭에 기록
 *
 * 환경변수:
 *   MONITOR_INTERVAL_MIN   : 자동 모니터링 주기(분), 0이면 비활성 (기본 60)
 *   MONITOR_TIMEOUT_MS     : 요청 타임아웃 (기본 15000)
 *   MONITOR_WEBHOOK_URL    : 이상 시 알림 URL
 *   GA4_PROPERTY_ID        : GA4 속성 ID(숫자) — 있으면 GA4 데이터 수집
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, cfg } from './env.js';
import { log } from './logger.js';
import { listSites, getSite } from './sites.js';
import { recordMonitoring } from './sheets.js';
import { loadServiceAccount, getGoogleToken } from './sheets.js';
import { createIssue } from './issues.js';
import { checkSiteKeywords } from './rankcheck.js';

const STATE_FILE = path.join(ROOT, 'state', 'monitor.json');
let timer = null;

function siteUrl(site) {
  return (
    site.deploy?.result?.url ||
    site.baseUrl ||
    (site.customDomain ? `https://${site.customDomain}` : '') ||
    ''
  ).replace(/\/$/, '');
}

async function timedFetch(url, opts = {}) {
  const timeout = Number(cfg('MONITOR_TIMEOUT_MS', '15000'));
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeout);
  const started = Date.now();
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'User-Agent': 'BulkSiteMonitor/1.0' },
      ...opts,
    });
    return { res, ms: Date.now() - started };
  } finally {
    clearTimeout(t);
  }
}

async function checkSite(site) {
  const url = siteUrl(site);
  const issues = [];
  const checks = { httpStatus: null, responseMs: null, titleOk: false, sitemapOk: false, robotsOk: false };
  if (!url) {
    return { ok: false, url: '', checks, issues: ['URL 없음(배포 전이거나 baseUrl 미설정)'] };
  }

  try {
    const { res, ms } = await timedFetch(url);
    checks.httpStatus = res.status;
    checks.responseMs = ms;
    const html = await res.text();
    const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    checks.titleOk = Boolean(m && m[1].trim().length > 0);
    if (res.status >= 400) issues.push(`HTTP ${res.status}`);
    if (!checks.titleOk) issues.push('title 없음');
    if (ms > Number(cfg('MONITOR_SLOW_MS', '5000'))) issues.push(`응답 느림 ${ms}ms`);
  } catch (e) {
    issues.push(`fetch 실패: ${e.message || e}`);
  }

  for (const [key, p] of [['robotsOk', '/robots.txt'], ['sitemapOk', '/sitemap.xml']]) {
    try {
      const { res } = await timedFetch(`${url}${p}`);
      checks[key] = res.status === 200;
      if (!checks[key]) issues.push(`${p} ${res.status}`);
    } catch (e) {
      issues.push(`${p} fetch 실패: ${e.message || e}`);
    }
  }

  let ga4 = null;
  if (cfg('GA4_PROPERTY_ID')) {
    try {
      ga4 = await fetchGa4Today(cfg('GA4_PROPERTY_ID'));
    } catch (e) {
      issues.push(`GA4 조회 실패: ${e.message || e}`);
    }
  }

  const ok = issues.length === 0;
  return { ok, url, checks, ga4, issues };
}

/** GA4 Data API: 오늘(어제~오늘) 페이지뷰/세션/사용자 */
export async function fetchGa4Today(propertyId) {
  const sa = loadServiceAccount();
  if (!sa) throw new Error('Google 서비스 계정 미설정');
  const token = await getGoogleToken(sa);
  const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dateRanges: [{ startDate: 'today', endDate: 'today' }],
      metrics: [{ name: 'screenPageViews' }, { name: 'sessions' }, { name: 'totalUsers' }],
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `GA4 ${res.status}`);
  const row = data.rows?.[0]?.metricValues || [];
  return {
    pageViews: Number(row[0]?.value || 0),
    sessions: Number(row[1]?.value || 0),
    users: Number(row[2]?.value || 0),
  };
}

async function notify(text) {
  const webhook = cfg('MONITOR_WEBHOOK_URL');
  if (!webhook) return;
  try {
    await fetch(webhook, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: text, text }),
    });
  } catch (e) {
    log.warn('webhook 실패', { error: String(e.message || e) });
  }
}

function saveState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

export function loadMonitorState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return { lastRun: null, results: {} };
  }
}

export async function runMonitorOnce(slugs) {
  const started = new Date().toISOString();
  const targets = (slugs?.length ? slugs.map(getSite).filter(Boolean) : listSites()).filter(Boolean);
  const state = loadMonitorState();
  const results = [];
  const alerts = [];

  for (const site of targets) {
    const r = await checkSite(site);
    results.push({ slug: site.slug, ...r });
    state.results[site.slug] = { at: new Date().toISOString(), ...r };
    await recordMonitoring({ slug: site.slug, url: r.url, checks: r.checks, ga4: r.ga4, ok: r.ok, issues: r.issues });
    // 타겟 키워드 노출 체크 (RANKCHECK_ENABLED=false 로 끌 수 있음)
    if (String(cfg('RANKCHECK_ENABLED', 'true')).toLowerCase() !== 'false' && r.url) {
      try {
        const k = await checkSiteKeywords(site.slug, { engine: cfg('RANKCHECK_ENGINE', 'naver'), maxRank: Number(cfg('RANKCHECK_MAX_RANK', '30')), createIssues: true });
        r.rankcheck = { checked: k.checked, appeared: k.appeared, engine: k.engine };
        state.results[site.slug].rankcheck = r.rankcheck;
      } catch (e) {
        log.warn('키워드 노출 체크 실패', { slug: site.slug, error: String(e.message || e) });
      }
    }
    if (!r.ok) {
      alerts.push(`[모니터링 이상] ${site.slug} (${r.url})\n- ${r.issues.join('\n- ')}`);
      createIssue({
        slug: site.slug,
        source: 'monitor',
        severity: (r.checks.httpStatus && r.checks.httpStatus >= 400) || !r.checks.httpStatus ? 'high' : 'medium',
        title: `모니터링 이상: ${r.issues[0]}`.slice(0, 160),
        detail: r.issues.join('\n').slice(0, 1500),
        dedupeKey: `monitor:${site.slug}:${r.issues[0] || 'error'}`,
      });
    }
  }

  state.lastRun = started;
  saveState(state);

  if (alerts.length) await notify(alerts.join('\n\n'));

  return { started, checked: results.length, ok: results.filter((r) => r.ok).length, results };
}

/** 자동 모니터링 시작 (MONITOR_INTERVAL_MIN>0) */
export function startMonitor() {
  const min = Number(cfg('MONITOR_INTERVAL_MIN', '0'));
  if (!min || min <= 0) {
    log.info('자동 모니터링 비활성 (MONITOR_INTERVAL_MIN=0)');
    return;
  }
  if (timer) return;
  const tick = async () => {
    try {
      const r = await runMonitorOnce();
      log.info('모니터링 실행', { checked: r.checked, ok: r.ok });
    } catch (e) {
      log.error('모니터링 오류', { error: String(e.stack || e) });
    }
  };
  timer = setInterval(tick, min * 60 * 1000);
  timer.unref?.();
  log.info(`자동 모니터링 시작: ${min}분 주기`);
}

export function stopMonitor() {
  if (timer) clearInterval(timer);
  timer = null;
}
