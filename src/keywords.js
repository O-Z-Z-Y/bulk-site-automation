/**
 * 타겟 키워드 관리
 *  - site.json 의 keywords: [{ keyword, priority, intent, required }] 또는 문자열 배열
 *  - 브리프 keywords 로 자동 채움
 *  - 노출(검색) 추적 결과는 site.rankHistory[] 에 누적 (최근 20회)
 */
import { getSite, saveSite } from './sites.js';

/** site.keywords 를 정규화된 [{keyword, priority, required}] 로 반환 */
export function normalizedKeywords(site) {
  const raw = site?.keywords || site?.brief?.keywords || site?.meta?.secondaryKeywords || [];
  const out = [];
  for (const k of raw) {
    if (typeof k === 'string') {
      const kw = k.trim();
      if (kw) out.push({ keyword: kw, priority: 'normal', required: false });
    } else if (k && k.keyword) {
      out.push({
        keyword: String(k.keyword).trim(),
        priority: k.priority || 'normal',
        required: Boolean(k.required),
        intent: k.intent || '',
      });
    }
  }
  // 중복 제거
  const seen = new Set();
  return out.filter((k) => {
    const key = k.keyword.toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function getKeywords(slug) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  return { slug, keywords: normalizedKeywords(site) };
}

/** 키워드 목록 설정 (문자열/객체 배열 모두 허용) */
export function setKeywords(slug, keywords) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  if (!Array.isArray(keywords)) throw new Error('keywords 는 배열이어야 합니다.');
  const next = normalizedKeywords({ keywords });
  saveSite({ ...site, keywords: next });
  return { slug, keywords: next };
}

export function addKeyword(slug, keyword, opts = {}) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const cur = normalizedKeywords(site);
  if (cur.find((k) => k.keyword.toLowerCase() === String(keyword).toLowerCase())) {
    return { slug, keywords: cur, added: false };
  }
  cur.push({ keyword: String(keyword).trim(), priority: opts.priority || 'normal', required: Boolean(opts.required), intent: opts.intent || '' });
  saveSite({ ...site, keywords: cur });
  return { slug, keywords: cur, added: true };
}

export function removeKeyword(slug, keyword) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const cur = normalizedKeywords(site).filter((k) => k.keyword.toLowerCase() !== String(keyword).toLowerCase());
  saveSite({ ...site, keywords: cur });
  return { slug, keywords: cur };
}

/** 키워드 체크 결과 저장 (rankHistory) */
export function saveRankResult(slug, result) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const history = Array.isArray(site.rankHistory) ? site.rankHistory : [];
  history.push({ at: new Date().toISOString(), ...result });
  while (history.length > 20) history.shift();
  saveSite({ ...site, rankHistory: history });
  return history[history.length - 1];
}

export function getRankHistory(slug) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  return { slug, history: site.rankHistory || [] };
}
