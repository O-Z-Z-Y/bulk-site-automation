/**
 * 이슈 대응 팀 (issue response team)
 *
 *  triage  : 이슈를 분류/해석 (이슈 추적 에이전트)
 *      ↓
 *  fixer   : 사이트 수정 (템플릿/본문/브리프 등) — 필요 시 경로 결정
 *      ↓
 *  reviewer x5 : 5개 에이전트가 각자 다른 관점으로 검사 → yes/no
 *      ↓
 *  과반수(>=3) 통과 시에만 실서버 반영(배포) + 이슈 resolved
 *  과반수 미달 시 이슈 in_progress + comment 로 사유 기록
 *
 * 이슈 유형별 수정 경로:
 *  - 본문/카피/가격/문구/FAQ/CTA 관련  → site.pages 수정 (revise 로직 재사용)
 *  - 디자인/레이아웃/템플릿 관련      → 템플릿 교체/생성
 *  - 배포/호스팅/네트워크 관련        → 빌드 재시도 + 재배포
 *  - 일반                            → 본문 수정 기본
 */
import crypto from 'node:crypto';
import { chatJson } from '../llm.js';
import { getSite, saveSite } from '../sites.js';
import { buildSite, listBuiltFiles } from '../builder.js';
import { deploy } from '../deployers/index.js';
import { getIssue, updateIssue, commentIssue, resolveIssue, listIssues } from '../issues.js';
import { recordDeployment } from '../sheets.js';
import { listTemplates } from '../templates.js';
import { log } from '../logger.js';

const REVIEWERS = [
  { key: 'seo', persona: 'SEO 전문가', focus: '제목/설명/키워드 반영, 헤딩 구조, thin content, 키워드 스터핑' },
  { key: 'copy', persona: '카피라이터', focus: '문장 품질, 톤 일관성, 과장·허위 표현, 맞춤법' },
  { key: 'accuracy', persona: '팩트체크 에디터', focus: '사실관계, 근거 없는 수치/보장, 오해 소지' },
  { key: 'ux', persona: 'UX/접근성 리뷰어', focus: '정보 구조, CTA 명확성, 모바일 가독성, 접근성' },
  { key: 'tech', persona: '기술/구조 검토자', focus: 'HTML 구조, 페이지 유효성, 깨진 링크/문장, 구조 일관성' },
];

const TRIAGE_SYSTEM = `너는 이슈 트래킹(대응) 에이전트다.
- 입력된 이슈(제목/상세/출처/사이트 상태)를 분석해 해결 방향을 정한다.
- 출력 JSON: {"type":"content|template|deploy|other","rootCause":"한두 문장","fixInstruction":"수정 에이전트에게 줄 구체적 지시(한국어)","pages":["/"]|null,"risk":"low|medium|high"}
- type 판단: 문구/가격/FAQ/CTA → content, 디자인/레이아웃 → template, 배포/호스팅 오류 → deploy, 그 외 other.`;

const FIXER_SYSTEM = `너는 사이트 '수정 에이전트'다.
- 입력: 사이트 페이지 JSON, 수정 지시(instruction), 대상 페이지.
- 지시에 해당하는 부분만 수정하고 나머지는 유지한다. 과장/허위 금지.
- 출력 JSON: {"pages":[...전체 페이지 목록...],"summary":"무엇을 어떻게 바꿨는지 1~2줄","changes":["..."]}`;

const REVIEW_SYSTEM = (r) => `너는 배포 전 '심사 에이전트(${r.persona})'다.
- 검토 관점: ${r.focus}.
- 입력: 이슈, 수정 요약, 수정된 페이지 목록(제목/설명/섹션/FAQ/CTA).
- 실서버 반영 여부를 판단하라. 반드시 JSON {"vote":"yes|no","reason":"1~2문장"}.`;

function extractSiteContent(site, pages) {
  const list = pages?.length ? site.pages.filter((p) => pages.includes(p.slug)) : site.pages || [];
  return list.map((p) => ({
    slug: p.slug,
    title: p.title,
    description: p.description,
    sections: p.sections,
    faq: p.faq,
    cta: p.cta,
    ctaHref: p.ctaHref,
  }));
}

/** 1) triage */
export async function triageIssue(issue, site) {
  const { data } = await chatJson({
    model: process.env.MODEL_PLANNER || 'openai/gpt-4o-mini',
    messages: [
      { role: 'system', content: TRIAGE_SYSTEM },
      {
        role: 'user',
        content: JSON.stringify(
          {
            issue: { id: issue.id, source: issue.source, severity: issue.severity, title: issue.title, detail: issue.detail },
            site: site ? { slug: site.slug, title: site.title, provider: site.provider, template: site.template?.startsWith('zip-') ? 'custom' : site.template || 'local', pages: (site.pages || []).map((p) => p.slug) } : null,
          },
          null,
          2
        ),
      },
    ],
    temperature: 0.2,
    maxTokens: 800,
  });
  return {
    type: ['content', 'template', 'deploy', 'other'].includes(data.type) ? data.type : 'content',
    rootCause: data.rootCause || '',
    fixInstruction: data.fixInstruction || issue.title,
    pages: Array.isArray(data.pages) && data.pages.length ? data.pages : null,
    risk: data.risk || 'medium',
  };
}

/** 2) fixer: 본문 수정 */
async function fixContent(site, triage, issue) {
  const current = extractSiteContent(site, triage.pages);
  const { data } = await chatJson({
    model: process.env.MODEL_WRITER || 'openai/gpt-4o-mini',
    messages: [
      { role: 'system', content: FIXER_SYSTEM },
      { role: 'user', content: JSON.stringify({ issue: { title: issue.title, detail: issue.detail }, instruction: triage.fixInstruction, pages: current }, null, 2) },
    ],
    temperature: 0.5,
    maxTokens: 6000,
  });
  const revised = Array.isArray(data.pages) ? data.pages : [];
  if (!revised.length) throw new Error('수정 에이전트가 pages 를 반환하지 않았습니다.');
  const bySlug = new Map(revised.map((p) => [p.slug, p]));
  const targets = triage.pages;
  const merged = (site.pages || []).map((p) => {
    if (targets && !targets.includes(p.slug)) return p;
    const r = bySlug.get(p.slug);
    return r ? { ...p, ...r, slug: p.slug, sections: Array.isArray(r.sections) ? r.sections : p.sections } : p;
  });
  for (const p of revised) if (!merged.find((m) => m.slug === p.slug)) merged.push(p);
  return { pages: merged, summary: data.summary || '', changes: data.changes || [] };
}

/** 3) reviewer x5 */
export async function runPanel({ issue, triage, fixSummary, pages }) {
  const panel = [];
  for (const r of REVIEWERS) {
    let vote = 'no';
    let reason = '';
    let model = process.env.MODEL_QA || 'openai/gpt-4o-mini';
    try {
      const { data } = await chatJson({
        model,
        messages: [
          { role: 'system', content: REVIEW_SYSTEM(r) },
          { role: 'user', content: JSON.stringify({ issue: { title: issue.title, detail: issue.detail }, triage, fixSummary, pages }, null, 2) },
        ],
        temperature: 0.3,
        maxTokens: 500,
      });
      vote = String(data.vote || 'no').toLowerCase() === 'yes' ? 'yes' : 'no';
      reason = data.reason || '';
    } catch (e) {
      vote = 'no';
      reason = '심사 호출 실패: ' + String(e.message || e);
    }
    panel.push({ reviewer: r.key, persona: r.persona, vote, reason, model });
  }
  const passes = panel.filter((p) => p.vote === 'yes').length;
  const majority = passes >= 3; // 5명 중 과반수
  return { panel, passes, majority, required: 3 };
}

/**
 * 전체 응답 파이프라인
 * @param {object} opts
 * @param {string} opts.issueId
 * @param {boolean} [opts.redeploy] 통과 시 배포 (기본 true)
 */
export async function respondToIssue({ issueId, redeploy = true, auto = false }) {
  const issue = getIssue(issueId);
  if (!issue) throw new Error(`이슈 없음: ${issueId}`);
  const startedAt = new Date().toISOString();
  updateIssue(issueId, { status: 'in_progress', comment: auto ? '자동 대응 시작' : '수동 대응 시작', by: 'responder' });

  const site = issue.slug ? getSite(issue.slug) : null;
  if (!site) {
    const msg = `사이트 없음: ${issue.slug || '(slug 없음)'} — 자동 수정 불가`;
    commentIssue(issueId, msg, 'responder');
    return { issueId, ok: false, step: 'triage', message: msg };
  }

  // 1) triage
  let triage;
  try {
    triage = await triageIssue(issue, site);
    commentIssue(issueId, `분류: ${triage.type} / 원인: ${triage.rootCause} / 지시: ${triage.fixInstruction}`.slice(0, 900), 'triage');
  } catch (e) {
    commentIssue(issueId, '분류 실패: ' + String(e.message || e), 'triage');
    updateIssue(issueId, { status: 'open', comment: '분류 실패로 대기 상태로 복귀', by: 'responder' });
    return { issueId, ok: false, step: 'triage', error: String(e.message || e) };
  }

  // 2) fixer
  let fix;
  try {
    if (triage.type === 'template') {
      if (site.template?.startsWith('zip-')) throw new Error('지정된 ZIP 템플릿은 디자인 보관함에서 직접 변경하세요.');
      const tpls = listTemplates().filter(t => !t.imported).map((t) => t.name);
      const current = site.template || 'local';
      const next = tpls.find((t) => t !== current) || current;
      fix = { pages: site.pages, summary: `템플릿 교체: ${current} → ${next}`, changes: [`template: ${current} → ${next}`], template: next };
    } else {
      fix = await fixContent(site, triage, issue);
    }
    commentIssue(issueId, `수정: ${fix.summary || '(요약 없음)'}`.slice(0, 900), 'fixer');
  } catch (e) {
    commentIssue(issueId, '수정 실패: ' + String(e.message || e), 'fixer');
    updateIssue(issueId, { status: 'open', comment: '수정 실패로 대기 상태로 복귀', by: 'responder' });
    return { issueId, ok: false, step: 'fixer', error: String(e.message || e) };
  }

  // 3) panel x5
  let result;
  try {
    result = await runPanel({
      issue: { title: issue.title, detail: issue.detail },
      triage,
      fixSummary: fix.summary,
      pages: extractSiteContent({ ...site, pages: fix.pages }, triage.pages),
    });
  } catch (e) {
    commentIssue(issueId, '심사 실패: ' + String(e.message || e), 'panel');
    updateIssue(issueId, { status: 'open', comment: '심사 실패로 대기 상태로 복귀', by: 'responder' });
    return { issueId, ok: false, step: 'panel', error: String(e.message || e) };
  }

  const panelSummary = result.panel.map((p) => `${p.reviewer}:${p.vote}${p.reason ? ' (' + p.reason.slice(0, 60) + ')' : ''}`).join(' | ');
  const decision = result.majority ? '통과' : '반려';
  commentIssue(issueId, `심사 ${result.passes}/${result.panel.length} (${decision}): ${panelSummary}`.slice(0, 1500), 'panel');

  // 4) 과반수 미달 → 저장하지 않고 반려
  if (!result.majority) {
    updateIssue(issueId, { status: 'open', comment: `심사 반려 (${result.passes}/5) — 실서버 미반영`, by: 'panel' });
    return { issueId, ok: false, step: 'panel', ...result, rejected: true };
  }

  // 5) 반영: site.json 저장 → 빌드 → 배포
  let updated = { ...site, pages: fix.pages };
  if (fix.template) updated.template = fix.template;
  updated.revisions = [...(site.revisions || []), { at: startedAt, instruction: triage.fixInstruction, targets: triage.pages || 'ALL', changed: fix.changes || [], source: `issue:${issueId}` }];
  saveSite({ ...updated, dir: site.dir });

  let built, deployResult = null, deployError = null;
  try {
    built = await buildSite(site.slug, { baseUrl: site.baseUrl });
    const files = listBuiltFiles(site.slug);
    if (redeploy) {
      const provider = site.provider || 'cloudflare-pages';
      try {
        deployResult = await deploy({
          provider,
          slug: site.slug,
          distDir: built.distDir,
          options: { projectName: site.slug, siteName: site.slug, customDomain: site.customDomain },
        });
      } catch (e) {
        deployError = String(e.message || e);
        await recordDeployment({ slug: site.slug, provider, error: deployError });
      }
    }
    commentIssue(issueId, `실서버 반영: 빌드 ${files.length}파일` + (deployResult ? ` → ${deployResult.url}` : deployError ? ` / 배포 실패: ${deployError}` : ' (배포 생략)'), 'panel');
  } catch (e) {
    deployError = String(e.message || e);
    commentIssue(issueId, '빌드 실패: ' + deployError, 'panel');
  }

  if (deployError && redeploy) {
    // 반영은 됐지만 배포 실패 → 이슈는 열어 둠
    updateIssue(issueId, { status: 'open', comment: '배포 실패로 실서버 미반영', by: 'panel' });
    return { issueId, ok: false, step: 'deploy', ...result, fix, deployError };
  }

  resolveIssue(issueId, {
    by: 'panel',
    resolution: `에이전트 팀 ${result.passes}/5 통과 → 반영 및 배포 ${deployResult?.url || ''}`,
  });

  return {
    issueId,
    ok: true,
    triage,
    fix: { summary: fix.summary, changes: fix.changes, template: fix.template || null },
    panel: result.panel,
    passes: result.passes,
    majority: result.majority,
    url: deployResult?.url || null,
  };
}

/** 자동 대응 큐 헬퍼: 열린 이슈를 찾아서 반환 */
export function openIssues() {
  return listIssues({ status: 'open' });
}
