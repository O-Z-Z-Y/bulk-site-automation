/**
 * 본문 수정(revision) 모듈
 *  - 사용자 지시(instruction)대로 LLM 이 특정 페이지/전체를 수정 → site.json 갱신
 *  - 선택적으로 즉시 rebuild + redeploy
 *  - 수정 이력은 site.revisions[] 에 남긴다
 */
import { chatJson } from './llm.js';
import { getSite, saveSite } from './sites.js';
import { buildSite, listBuiltFiles } from './builder.js';
import { deploy } from './deployers/index.js';
import { recordDeployment } from './sheets.js';
import { log } from './logger.js';
import { createIssue } from './issues.js';

const REVISION_SYSTEM = `너는 사이트 콘텐츠 '수정 에이전트'다.
- 입력: 현재 페이지들의 JSON(제목/설명/섹션/FAQ/CTA)과 수정 지시(instruction), 대상 pageSlug(들).
- 지시에 해당하는 부분만 수정하고, 나머지는 그대로 유지한다.
- 출력은 반드시 {"pages":[ ...수정된 전체 페이지 목록(같은 스키마) ... ], "changed": ["변경 요약 1줄", ...]} JSON 만 반환한다.
- 페이지 스키마: { "slug": "/", "title": "...", "description": "...", "sections": [{"heading":"...","body":"..."}], "faq": [{"q":"...","a":"..."}], "cta": "...", "ctaHref": "..." }
- 과장/허위 문구를 넣지 말고, 기존 구조를 유지한다.`;

/**
 * 본문 수정 실행
 * @param {object} opts
 * @param {string} opts.slug 사이트 slug
 * @param {string} opts.instruction 수정 지시 (예: "가격 안내 섹션 추가하고 CTA를 '무료 상담 신청'으로 변경")
 * @param {string[]} [opts.pages] 대상 page slug (없으면 전체)
 * @param {boolean} [opts.redeploy] 수정 후 배포까지 할지 (기본: site가 이미 배포됐으면 true)
 * @param {string} [opts.provider]
 */
export async function reviseSite({ slug, instruction, pages, redeploy, provider, model }) {
  if (!instruction || !String(instruction).trim()) throw new Error('수정 지시(instruction)가 필요합니다.');
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);

  const targets = Array.isArray(pages) && pages.length ? pages : null;
  const current = targets ? (site.pages || []).filter((p) => targets.includes(p.slug)) : site.pages || [];
  if (!current.length) throw new Error(`수정 대상 페이지가 없습니다: ${targets ? targets.join(',') : '(전체)'}`);

  const { data } = await chatJson({
    model: model || process.env.MODEL_WRITER || 'openai/gpt-4o-mini',
    messages: [
      { role: 'system', content: REVISION_SYSTEM },
      {
        role: 'user',
        content: JSON.stringify({ instruction, targetPages: targets || 'ALL', pages: current }, null, 2),
      },
    ],
    temperature: 0.5,
    maxTokens: 6000,
  });

  const revised = Array.isArray(data.pages) ? data.pages : [];
  if (!revised.length) throw new Error('LLM 응답에 pages 가 없습니다.');

  // 수정된 페이지만 교체(또는 전체 교체), 순서 유지
  const bySlug = new Map(revised.map((p) => [p.slug, p]));
  const merged = (site.pages || []).map((p) => {
    if (targets && !targets.includes(p.slug)) return p;
    const r = bySlug.get(p.slug);
    if (!r) return p;
    return { ...p, ...r, slug: p.slug, sections: Array.isArray(r.sections) ? r.sections : p.sections };
  });
  // 새 페이지가 추가된 경우 appended
  for (const p of revised) {
    if (!merged.find((m) => m.slug === p.slug)) merged.push(p);
  }

  const revision = {
    at: new Date().toISOString(),
    instruction: String(instruction).slice(0, 500),
    targets: targets || 'ALL',
    changed: data.changed || [],
  };
  const revisions = Array.isArray(site.revisions) ? site.revisions : [];
  revisions.push(revision);

  let updated = { ...site, pages: merged, revisions };
  saveSite({ ...updated, dir: site.dir });

  // rebuild
  const built = buildSite(slug, { baseUrl: site.baseUrl });
  const files = listBuiltFiles(slug);
  updated = getSite(slug);

  let deployResult = null;
  let error = null;
  const shouldDeploy = redeploy === undefined ? Boolean(site.deploy && !site.deploy.error) : Boolean(redeploy);
  if (shouldDeploy) {
    try {
      const prov = provider || site.provider || 'cloudflare-pages';
      deployResult = await deploy({
        provider: prov,
        slug,
        distDir: built.distDir,
        options: { projectName: slug, siteName: slug, customDomain: site.customDomain },
      });
      saveSite({ ...getSite(slug), deploy: { provider: prov, result: deployResult, at: new Date().toISOString() } });
    } catch (e) {
      error = String(e.message || e);
      await recordDeployment({ slug, provider: provider || site.provider, error });
      log.warn('수정 후 배포 실패', { slug, error });
      createIssue({
        slug,
        source: 'revise',
        severity: 'high',
        title: `본문 수정 후 재배포 실패: ${error.slice(0, 120)}`,
        detail: `instruction: ${String(instruction).slice(0, 300)}\n${error}`.slice(0, 1500),
      });
    }
  }

  return {
    slug,
    changed: revision.changed,
    targets: revision.targets,
    files: files.length,
    builtAt: built.builtAt,
    deployed: deployResult ? { provider: deployResult.provider, url: deployResult.url } : null,
    deployError: error,
    revisions: revisions.length,
  };
}
