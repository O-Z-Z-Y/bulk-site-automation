/**
 * 6단계: 검색/애널리틱스 등록
 *  - 네이버 서치어드바이저: 소유확인 메타태그 기반 등록 + 사이트맵 제출
 *  - Google Search Console: 사이트맵 제출(서비스 계정이 속성에 권한이 있을 때)
 *  - GA4: 측정 ID를 사이트에 자동 주입(빌더에서 처리) + Data API 접근 확인
 *
 * 환경변수:
 *   NAVER_SA_ACCESS_LICENSE   : 서치어드바이저 "Open API" 액세스 라이선스
 *   NAVER_SA_SECRET_KEY       : 서치어드바이저 Open API 비밀키
 *   NAVER_SA_SITE_ID          : 사이트별 지정이 없을 때 기본 사이트 ID (예: example.com)
 *   GA4_MEASUREMENT_ID        : G-XXXXXXXXXX (빌더가 모든 페이지에 주입)
 *   GA4_PROPERTY_ID           : Data API용 속성 ID (숫자, 예: 123456789)
 */
import { cfg } from './env.js';
import { log } from './logger.js';
import { createIssue } from './issues.js';

const NAVER_SA_BASE = 'https://www.searchadvisor.naver.com/api';

export function naverConfigured() {
  return Boolean(cfg('NAVER_SA_ACCESS_LICENSE') && cfg('NAVER_SA_SECRET_KEY'));
}

export function ga4Configured() {
  return Boolean(cfg('GA4_MEASUREMENT_ID'));
}

/** 사이트별 소유확인 코드 (site.json 의 naverVerificationCode 우선) */
export function naverVerificationCode(site) {
  if (site?.naverVerificationCode) return site.naverVerificationCode;
  // 안정적인 해시 기반 코드 (사이트당 1회 생성 후 site.json에 저장 권장)
  return null;
}

async function naverFetch(route, opts = {}) {
  if (!naverConfigured()) throw new Error('NAVER_SA_ACCESS_LICENSE / NAVER_SA_SECRET_KEY 가 필요합니다.');
  const headers = {
    'X-Naver-Client-Id': cfg('NAVER_SA_ACCESS_LICENSE'),
    'X-Naver-Client-Secret': cfg('NAVER_SA_SECRET_KEY'),
    ...(opts.headers || {}),
  };
  const res = await fetch(`${NAVER_SA_BASE}${route}`, { ...opts, headers });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(`Naver Search Advisor ${res.status}: ${data?.message || text.slice(0, 400)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/**
 * 네이버 서치어드바이저 등록
 *  - 현실: 서치어드바이저에는 공개 Open API 키가 없다(콘솔 UI에서 사이트 등록/소유확인/수집요청).
 *    이 함수는 (a) 콘솔 UI 등록을 위한 소유확인 코드를 계산·반환하고 (b) 우리 쪽 사이트 정보(meta naver-site-verification, sitemap)가
 *    배포돼 있는지 확인한다. 실제 콘솔 등록은 사람이 1회(또는 브라우저 자동화) 수행.
 */
export async function registerNaverSearchAdvisor({ siteId, url, verify, sitemap = '/sitemap.xml' }) {
  const result = { siteId, registered: false, verified: false, sitemapOk: false, detail: null };
  // 현재는 API 미사용 — 콘솔 등록 안내 중심 (키가 있으면 기존 API 경로도 시도)
  const consoleUrl = 'https://searchadvisor.naver.com/console/board';
  const site = siteId || cfg('NAVER_SA_SITE_ID') || (url ? new URL(url).hostname : '');
  result.siteId = site;
  result.detail = {
    note: '네이버 서치어드바이저는 콘솔 UI 등록 방식입니다(공개 API 키 없음).',
    consoleUrl,
    verificationCode: verify || cfg('NAVER_VERIFICATION_CODE') || '',
    sitemap: sitemap,
  };

  // 우리 배포물의 소유확인 메타/사이트맵 존재 확인(온라인)
  if (url) {
    try {
      const page = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
      const html = await page.text();
      const meta = html.match(/<meta[^>]+name=["']naver-site-verification["'][^>]+content=["']([^"']+)["']/i);
      result.verificationMeta = meta ? meta[1] : null;
      result.verified = Boolean(meta);
    } catch (e) {
      result.detail.pageError = String(e.message || e);
    }
    try {
      const smRes = await fetch(new URL(sitemap, url).href);
      result.sitemapOk = smRes.ok;
    } catch { /* ignore */ }
  }

  // NAVER_SA_* 키가 실제로 설정된 경우(검색광고 SA API 등) 기존 API 시도 — 실패해도 무시
  if (!naverConfigured()) return result;
  try {
    // 1) 소유확인(검증) — 사용 중인 코드
    if (verify) {
      const v = await naverFetch(`/site/verify?site=${encodeURIComponent(site)}&verification_code=${encodeURIComponent(verify)}`, {
        method: 'GET',
      });
      result.detail = v;
      result.verified = v?.result?.verified !== false;
    }

    // 2) 사이트 등록
    const reg = await naverFetch('/site', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ site, url: url || `https://${site}`, sitemap: sitemap?.startsWith('http') ? sitemap : `https://${site.replace(/^https?:\/\//, '')}${sitemap || '/sitemap.xml'}` }),
    });
    result.registered = reg?.result?.registered !== false;
    result.detail = reg;

    // 3) 사이트맵 제출
    try {
      const sm = await naverFetch('/site/sitemap', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ site, url: sitemap?.startsWith('http') ? sitemap : `https://${site.replace(/^https?:\/\//, '')}${sitemap || '/sitemap.xml'}` }),
      });
      result.sitemapOk = sm?.result?.submitted !== false;
    } catch (e) {
      result.sitemapError = String(e.message || e);
    }
  } catch (e) {
    result.detail = { error: String(e.message || e) };
    log.warn('네이버 서치어드바이저 등록 실패', { error: String(e.message || e) });
  }
  return result;
}

/** Google Search Console 사이트맵 제출 (서비스 계정이 속성 편집자 권한 필요) */
export async function submitGscSitemap({ siteUrl, sitemapUrl }) {
  const { getGoogleToken, loadServiceAccount } = await import('./sheets.js');
  const sa = loadServiceAccount();
  if (!sa) return { skipped: 'GOOGLE_SERVICE_ACCOUNT 미설정' };
  const token = await getGoogleToken(sa);
  const site = siteUrl; // https://example.com/ 형식(sc-domain) 또는 https://example.com/
  const sm = sitemapUrl || `${siteUrl.replace(/\/$/, '')}/sitemap.xml`;
  const res = await fetch(
    `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/sitemaps/${encodeURIComponent(sm)}`,
    { method: 'PUT', headers: { Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) return { ok: false, status: res.status, error: (await res.text()).slice(0, 300) };
  return { ok: true, site, sitemap: sm };
}

/** GA4 설정 상태 확인 (측정 ID만 있고 Data API는 선택) */
export function ga4Status() {
  return {
    configured: ga4Configured(),
    measurementId: cfg('GA4_MEASUREMENT_ID'),
    propertyId: cfg('GA4_PROPERTY_ID') || null,
  };
}

/**
 * 전체 등록 파이프라인
 * @param {object} site 사이트 매니페스트 (slug, baseUrl, customDomain, deploy.result.url, naverVerificationCode)
 */
export async function registerAll(site) {
  const url = site.deploy?.result?.url || site.baseUrl || site.customDomain || '';
  const siteId = site.naverSiteId || (url ? new URL(url).hostname : site.slug);

  // 네이버는 콘솔 UI 방식 → Aside 브리지(ASIDE_BRIDGE_URL)가 있으면 콘솔을 직접 조작해 등록·소유확인·사이트맵·수집요청
  let naver;
  if (url && String(cfg('NAVER_CONSOLE', 'true')).toLowerCase() !== 'false' && cfg('ASIDE_BRIDGE_URL')) {
    try {
      const { registerSiteOnNaverConsole } = await import('./naverconsole.js');
      const c = await registerSiteOnNaverConsole(site.slug, { submitSitemap: true, requestIndexing: true });
      naver = { siteId, verified: Boolean(c.verified), registered: Boolean(c.registered), sitemapOk: c.sitemap === 'ok', indexingOk: c.indexing === 'ok', metaCode: c.metaCode || '', note: c.note || '', via: 'naver-console' };
      if (c.metaCode && !site.naverVerificationCode) {
        // 콘솔이 알려준 메타코드를 사이트에 저장 → 다음 빌드부터 자동 반영
        try {
          const { saveSite } = await import('./sites.js');
          saveSite({ ...site, naverVerificationCode: c.metaCode });
          naver.savedMetaCode = true;
        } catch { /* ignore */ }
      }
    } catch (e) {
      naver = { siteId, verified: false, registered: false, sitemapOk: false, note: String(e.message || e), via: 'naver-console' };
    }
  } else {
    naver = await registerNaverSearchAdvisor({ siteId, url, verify: site.naverVerificationCode });
  }
  // 네이버는 콘솔 UI 등록 방식 → API 키가 없는 한 '실패'가 아니라 '수동 등록 필요' 로 기록(이슈 생성 안 함)
  if (naver.verificationMeta) {
    naver.manualSteps = [
      `1) ${naver.detail?.consoleUrl || 'https://searchadvisor.naver.com/console/board'} 접속 → 사이트 등록`,
      `2) 소유확인: HTML 메타태그(name="naver-site-verification") — 배포물에 이미 포함(${naver.verificationMeta.slice(0, 12)}…)`,
      `3) 사이트맵 제출: ${url.replace(/\/$/, '')}/sitemap.xml`,
    ];
  }

  let gsc = null;
  if (url && site.enableGsc !== false) {
    try {
      gsc = await submitGscSitemap({ siteUrl: url.endsWith('/') ? url : url + '/', sitemapUrl: `${url.replace(/\/$/, '')}/sitemap.xml` });
    } catch (e) {
      gsc = { ok: false, error: String(e.message || e) };
    }
  }

  const ga4 = ga4Status();
  return { url, siteId, naver, gsc, ga4 };
}
