/**
 * AI 대량 등록 (시안 A — 벌크 화면 상단 입력창)
 *
 *  자연어 지시 → 구조화된 등록 계획(사이트 목록) 생성 → 서버 검증 → 큐 등록
 *
 *  - LLM 은 "계획 JSON" 만 반환한다. 수량/전화번호/한도/비용은 서버가 확정한다.
 *  - 업체(company)가 있으면 업체명·전화번호·키워드를 자동 반영.
 *  - 응답: { action, sites: [{slug, provider, brief}], summary, warnings, counts }
 */
import { chatJson } from './llm.js';
import { listCompanies } from './companies.js';
import { listSites } from './sites.js';
import { log } from './logger.js';

const SYSTEM = `너는 대량 홈페이지 등록 '계획 에이전트'다.
사용자의 한국어 지시를 읽고 사이트 등록 계획을 JSON 으로만 반환한다.

규칙:
- 반드시 {"sites":[{...}], "summary":"한 줄 요약", "warnings":["..."]} 형식으로만 답한다.
- 각 사이트: {"slug":"영문-슬러그","provider":"netlify|cloudflare-pages|dothome","brief":{"name":"업체명","industry":"업종","keywords":["키워드1","키워드2"],"tone":"톤","language":"ko","pages":2,"template":"local|landing|clean","companyId":"업체 ID(있으면)"}}
- slug 는 소문자 영문/숫자/하이픈만. 중복이면 뒤에 -2, -3 을 붙인다.
- 업체가 지정되면 그 업체의 이름/키워드/전화번호를 brief 에 반영하고 companyId 를 넣는다.
- 아래 '이미 등록된 슬러그'와 겹치지 않게 만든다.
- 사이트 수는 지시에 없으면 3개로 한다. 최대 30개.
- 없는 사실(가격, 실적, 수상 등)을 지어내지 않는다.
- 지시에 업체명이 없으면 업체명 자리에 '키워드 요약'을 사용한다.
- 비밀번호/토큰/계정 정보는 절대 요청하거나 생성하지 않는다.`;

function slugify(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
}

/**
 * @param {{ instruction: string, provider?: string, count?: number, companyId?: string, template?: string }} opts
 */
export async function planBulkByAI({ instruction, provider, count, companyId, template } = {}) {
  if (!instruction || !String(instruction).trim()) throw new Error('지시를 입력하세요');
  const companies = listCompanies();
  const existing = listSites().map((s) => s.slug);
  const n = Math.min(30, Math.max(1, Number(count) || 3));

  const { data } = await chatJson({
    model: process.env.MODEL_PLANNER || 'deepseek/deepseek-v4.1-flash-1214',
    messages: [
      { role: 'system', content: SYSTEM },
      {
        role: 'user',
        content: JSON.stringify({
          instruction: String(instruction).slice(0, 800),
          count: n,
          provider: provider || undefined,
          template: template || undefined,
          companyId: companyId || undefined,
          companies: companies.map((c) => ({ id: c.id, name: c.name, phone: c.phone, keywords: c.keywords })),
          existingSlugs: existing.slice(0, 200),
        }, null, 2),
      },
    ],
    temperature: 0.4,
    maxTokens: 4000,
  });

  const raw = Array.isArray(data.sites) ? data.sites : [];
  if (!raw.length) throw new Error('AI 응답에 sites 가 없습니다');

  // 서버 검증: 슬러그 정규화/중복 제거, provider/template 화이트리스트, 개수 제한
  const used = new Set(existing);
  const sites = [];
  for (const item of raw.slice(0, n + 5)) {
    if (!item || typeof item !== 'object') continue;
    const brief = { ...(item.brief || {}) };
    let slug = slugify(item.slug || brief.name || '');
    if (!slug) slug = `site-${sites.length + 1}`;
    let base = slug, i = 2;
    while (used.has(slug)) slug = `${base}-${i++}`;
    used.add(slug);
    const prov = ['netlify', 'cloudflare-pages', 'dothome'].includes(item.provider) ? item.provider : (['netlify', 'cloudflare-pages', 'dothome'].includes(provider) ? provider : 'netlify');
    const tpl = item.brief?.template || template || 'local';
    sites.push({ slug, provider: prov, brief: { ...brief, ...(companyId ? { companyId } : {}), template: tpl } });
    if (sites.length >= n) break;
  }

  return {
    action: 'create_bulk_sites',
    count: sites.length,
    provider: provider || null,
    sites,
    summary: String(data.summary || `${sites.length}개 사이트 등록 계획`).slice(0, 300),
    warnings: Array.isArray(data.warnings) ? data.warnings.slice(0, 10) : [],
    requiresApproval: true,
  };
}
