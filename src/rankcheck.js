/**
 * 키워드 노출(랭크) 체크
 *  - 외부 API 없이 검색 결과 HTML에서 내 도메인/URL 의 위치(순위)를 파싱
 *  - 엔진: naver(m.search.naver.com), google(www.google.com/search) — 한국어 m.naver 기준
 *  - 결과: { keyword, engine, rank, appeared, topUrl, checkedAt }
 *  - 네트워크 차단/파싱 실패 시 { error }
 *
 * 주의: 검색 결과 HTML 구조는 언제든 바뀔 수 있으므로 정규식은 최대한 일반적으로 작성.
 *       CAPTCHA/차단 시 rank:null + blocked:true 로 기록.
 */
import { cfg } from './env.js';
import { log } from './logger.js';
import { getSite } from './sites.js';
import { normalizedKeywords, saveRankResult } from './keywords.js';
import { createIssue } from './issues.js';
import { recordKeywordRanks } from './sheets.js';
import { getSiteFingerprint } from './fingerprint.js';

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

const ENGINES = {
  naver: (q) => `https://m.search.naver.com/search.naver?query=${encodeURIComponent(q)}`,
  google: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}&hl=ko&num=100`,
};

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return '';
  }
}

/** HTML 에서 결과 링크 추출 (www.naver.com/... 링크 패턴, 구글 /url?q= 패턴 등) */
export function extractResultUrls(html, engine) {
  const urls = [];
  const push = (u) => {
    try {
      const abs = new URL(u, 'https://example.com');
      if (abs.protocol === 'http:' || abs.protocol === 'https:') urls.push(abs.href);
    } catch {
      /* ignore */
    }
  };

  if (engine === 'google') {
    // /url?q=https://... 또는 /url?url=https://...
    for (const m of html.matchAll(/\/url\?q=(https?:[^&"]+)/g)) push(decodeURIComponent(m[1]));
    for (const m of html.matchAll(/href="(https?:\/\/[^"]+)"[^>]*>/g)) {
      const u = m[1];
      if (/(google\.|gstatic\.|googleusercontent|schema\.org|youtube\.com\/redirect)/i.test(u)) continue;
      if (/google\.com\/search/i.test(u)) continue;
      push(u);
    }
  } else if (engine === 'naver') {
    // 네이버 모바일 결과: <a href="https://..."> 및 /search?... 리다이렉트
    for (const m of html.matchAll(/href="(https?:[^"]+)"/g)) {
      const u = m[1].replace(/&amp;/g, '&');
      if (/(search\.naver\.com|naver\.com\/search|naver\.com\/main|nid\.naver\.com|help\.naver|kin\.naver\.com\/search)/i.test(u)) continue;
      if (/\.(css|js|ico|png|jpg|gif|svg)(\?|$)/i.test(u)) continue;
      push(u);
    }
  }
  // 중복 제거 (도메인 기준 첫 등장)
  const seen = new Set();
  const out = [];
  for (const u of urls) {
    const h = hostOf(u);
    if (!h || seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

/**
 * 한 키워드의 내 사이트 노출 순위
 * @param {string} keyword
 * @param {{hosts: string[], engine?: string, maxRank?: number}} opts
 */
export async function checkKeywordRank({ keyword, hosts, engine = 'naver', maxRank = 30 }) {
  const hostsNorm = (hosts || []).map((h) => String(h).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '').toLowerCase()).filter(Boolean);
  const url = (ENGINES[engine] || ENGINES.naver)(keyword);
  const useBrowser = String(cfg('RANKCHECK_BROWSER', 'false')).toLowerCase() === 'true';
  if (useBrowser) {
    try {
      const { html, status } = await fetchHtmlViaPlaywright(url, { engine });
      if (status && status !== 200) return { keyword, engine, rank: null, appeared: false, error: `HTTP ${status}`, checkedAt: new Date().toISOString() };
      return finalizeRank({ keyword, engine, html, hostsNorm, maxRank });
    } catch (e) {
      log.warn('랭크체크 브라우저 실패 → fetch 폴백', { keyword, error: String(e.message || e) });
    }
  }
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), Number(cfg('RANKCHECK_TIMEOUT_MS', '15000')));
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        'Accept-Language': 'ko-KR,ko;q=0.9',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const html = await res.text();
    if (res.status !== 200) {
      return { keyword, engine, rank: null, appeared: false, error: `HTTP ${res.status}`, checkedAt: new Date().toISOString() };
    }
    if (/captcha|자동입력 방지|비정상적인 접근/i.test(html.slice(0, 3000))) {
      return { keyword, engine, rank: null, appeared: false, blocked: true, error: '차단(CAPTCHA) 응답', checkedAt: new Date().toISOString() };
    }
    return finalizeRank({ keyword, engine, html, hostsNorm, maxRank });
  } catch (e) {
    return { keyword, engine, rank: null, appeared: false, error: String(e.message || e), checkedAt: new Date().toISOString() };
  } finally {
    clearTimeout(t);
  }
}

function finalizeRank({ keyword, engine, html, hostsNorm, maxRank }) {
  if (/captcha|자동입력 방지|비정상적인 접근/i.test(html.slice(0, 3000))) {
    return { keyword, engine, rank: null, appeared: false, blocked: true, error: '차단(CAPTCHA) 응답', checkedAt: new Date().toISOString() };
  }
  const results = extractResultUrls(html, engine);
  let rank = null;
  let topUrl = null;
  for (let i = 0; i < Math.min(results.length, maxRank); i++) {
    const h = hostOf(results[i]);
    if (hostsNorm.some((own) => h === own || h.endsWith('.' + own))) {
      rank = i + 1;
      topUrl = results[i];
      break;
    }
  }
  return {
    keyword,
    engine,
    rank,
    appeared: rank !== null,
    topUrl,
    matchedUrl: topUrl,
    resultsChecked: Math.min(results.length, maxRank),
    checkedAt: new Date().toISOString(),
  };
}

/**
 * Playwright(서버 Chromium)로 검색 결과 HTML 수집
 *  - 지문 프로필(랜덤) 적용, headless
 *  - 결과 페이지가 로드될 때까지 대기
 */
export async function fetchHtmlViaPlaywright(url, { engine = 'naver', siteSlug } = {}) {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error('playwright 미설치');
  }
  const fp = siteSlug ? getSiteFingerprint(siteSlug) : (await import('./fingerprint.js')).generateFingerprint();
  const { launchStealth } = await import('./fingerprint.js');
  const s = await launchStealth({ fingerprint: fp, headless: true });
  try {
    const resp = await s.page.goto(url, { waitUntil: 'domcontentloaded', timeout: Number(cfg('RANKCHECK_TIMEOUT_MS', '20000')) });
    // 결과 리스트 로딩 대기 (있으면)
    await s.page.waitForTimeout(1200);
    const html = await s.page.content();
    return { html, status: resp?.status() || 200 };
  } finally {
    try { await s.browser.close(); } catch { /* ignore */ }
  }
}

/** 사이트의 오너 도메인/호스트 목록 */
export function ownHosts(site) {
  const list = [];
  const add = (u) => {
    if (!u) return;
    try {
      const h = new URL(u.startsWith('http') ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase();
      if (h) list.push(h);
    } catch {
      /* ignore */
    }
  };
  add(site.customDomain);
  add(site.baseUrl);
  add(site.deploy?.result?.url);
  if (site.provider === 'cloudflare-pages' || !site.deploy) list.push(`${site.slug}.pages.dev`);
  if (site.provider === 'netlify') list.push(`${site.slug}.netlify.app`);
  if (cfg('DOTHOME_DOMAIN')) add(cfg('DOTHOME_DOMAIN'));
  return [...new Set(list)];
}

/**
 * 사이트의 모든 키워드 노출 체크 → rankHistory 저장 + 미노출(required) 이슈
 */
export async function checkSiteKeywords(slug, { engine = 'naver', maxRank = 30, createIssues = true } = {}) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const kws = normalizedKeywords(site);
  if (!kws.length) return { slug, engine, checked: 0, results: [], note: '키워드 없음(브리프에 keywords 추가)' };

  const hosts = ownHosts(site);
  const results = [];
  for (const k of kws) {
    const r = await checkKeywordRank({ keyword: k.keyword, hosts, engine, maxRank });
    results.push({ ...r, priority: k.priority, required: k.required });
    if (createIssues && k.required && !r.appeared && !r.error && !r.blocked) {
      createIssue({
        slug,
        source: 'rank',
        severity: 'medium',
        title: `키워드 미노출: ${k.keyword} (${engine})`,
        detail: `도메인 ${hosts.join(', ')} 가 "${k.keyword}" ${engine} 검색 상위 ${maxRank} 에 없음`,
        dedupeKey: `rank:${slug}:${engine}:${k.keyword}`,
      });
    }
  }

  const summary = {
    engine,
    hosts,
    checked: results.length,
    appeared: results.filter((r) => r.appeared).length,
    averageRank: results.filter((r) => r.rank != null).reduce((a, r, _, arr) => a + r.rank / arr.length, 0) || null,
    results,
  };
  saveRankResult(slug, summary);
  await recordKeywordRanks({ slug, engine, results });
  log.info('키워드 노출 체크', { slug, engine, checked: summary.checked, appeared: summary.appeared });
  return { slug, ...summary };
}

export { ENGINES };
