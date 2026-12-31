/**
 * 팀 에이전트 오케스트레이터
 *  [planner] → [writer] → [build] → [qa] → [deploy] → [deployer 해설]
 *  각 단계는 OpenRouter 모델 호출 + 로컬 파일 생성 + 배포로 구성.
 */
import path from 'node:path';
import fs from 'node:fs';
import { chatJson } from '../llm.js';
import { ROLES } from './roles.js';
import { log } from '../logger.js';
import { getSite, saveSite, slugify } from '../sites.js';
import { buildSite, listBuiltFiles } from '../builder.js';
import { deploy, PROVIDERS } from '../deployers/index.js';
import { registerAll } from '../registrations.js';
import { recordSite, recordDeployment, recordRegistration } from '../sheets.js';
import { collectReferences, saveReferences, summarizeReferences, firstRefsSummaryText } from '../references.js';
import { listTemplates } from '../templates.js';
import { createIssue } from '../issues.js';
import { runDesignQa } from '../designqa.js';
import { runMonitorOnce } from '../monitor.js';
import { verifyBeforeDeploy } from '../preview.js';

function validProvider(p) {
  return PROVIDERS.includes(p) ? p : 'cloudflare-pages';
}

function normalizeSlug(slug, fallback) {
  const s = slugify(slug || fallback || `site-${Date.now()}`);
  return s;
}

/** 1) planner */
export async function runPlanner(brief) {
  log.info('planner 시작', { brief: brief?.name || brief?.slug });
  // 레퍼런스 자동 수집(브리프에 urls/references 가 있으면)
  const refUrls = brief?.referenceUrls || brief?.urls || brief?.references || [];
  let refsPayload = null;
  if (Array.isArray(refUrls) && refUrls.length) {
    try {
      const refs = await collectReferences(refUrls);
      refsPayload = refs.map((r) => ({ url: r.url, title: r.title, description: r.description, headings: r.headings, snippet: r.snippet, error: r.error }));
      log.info('planner 레퍼런스 수집', { count: refs.length });
    } catch (e) {
      log.warn('레퍼런스 수집 실패(무시)', { error: String(e.message || e) });
    }
  }
  const { content, data, usage, model } = await chatJson({
    model: ROLES.planner.model(),
    messages: [
      { role: 'system', content: ROLES.planner.system + '\n' + (ROLES.planner.refsHint || '') },
      {
        role: 'user',
        content: JSON.stringify(
          {
            brief,
            references: refsPayload,
            firstRefsSummary: firstRefsSummaryText() || undefined,
            notices: '레퍼런스/1차 레퍼런스 요약의 구조·톤을 참고하되 카피를 복제하지 말 것',
          },
          null,
          2
        ),
      },
    ],
    temperature: 0.6,
  });
  log.info('planner 완료', { model, usage: usage?.total_tokens });
  return { plan: data, raw: content, usage, model };
}

/** 2) writer */
export async function runWriter(plan) {
  log.info('writer 시작', { slug: plan.slug });
  const { content, data, usage, model } = await chatJson({
    model: ROLES.writer.model(),
    messages: [
      { role: 'system', content: ROLES.writer.system },
      { role: 'user', content: JSON.stringify({ plan, references: plan.references || null, refsSummary: plan.refsSummary || null, availableTemplates: listTemplates().map((t) => ({ name: t.name, label: t.label })) }, null, 2) },
    ],
    temperature: 0.7,
    maxTokens: 6000,
  });
  log.info('writer 완료', { model, usage: usage?.total_tokens });
  return { pages: data.pages || [], raw: content, usage, model };
}

/** 3) QA */
export async function runQa({ site, files }) {
  log.info('qa 시작', { slug: site.slug });
  const { data, model } = await chatJson({
    model: ROLES.qa.model(),
    messages: [
      { role: 'system', content: ROLES.qa.system },
      {
        role: 'user',
        content: JSON.stringify(
          {
            site: {
              slug: site.slug,
              title: site.title,
              description: site.description,
              pages: site.pages,
            },
            files,
          },
          null,
          2
        ),
      },
    ],
    temperature: 0.1,
  });
  return { ...data, model };
}

/** 4) deployer 해설(배포 결과 요약) */
export async function runDeployerSummary({ provider, result, error }) {
  try {
    const { data } = await chatJson({
      model: ROLES.deployer.model(),
      messages: [
        { role: 'system', content: ROLES.deployer.system },
        { role: 'user', content: JSON.stringify({ provider, result, error }, null, 2) },
      ],
      temperature: 0.2,
      maxTokens: 800,
    });
    return data;
  } catch (e) {
    return { status: error ? 'fail' : 'ok', message: error ? String(e) : '배포 완료' };
  }
}

/**
 * 전체 파이프라인 실행 (단일 사이트)
 * @param {object} opts
 * @param {object} opts.brief  {name, industry, keywords, tone, pages, provider, domain}
 * @param {string} [opts.slug]
 * @param {boolean} [opts.skipDeploy]
 * @param {string} [opts.provider]
 * @param {object} [opts.deployOptions]
 */
export async function runPipeline({ brief, slug, skipDeploy = false, provider, deployOptions = {} }) {
  const startedAt = new Date().toISOString();
  const targetSlug = normalizeSlug(slug || brief?.slug || brief?.name, brief?.name);
  const refUrls = brief?.referenceUrls || brief?.urls || brief?.references || [];

  // 1) planner
  const { plan, usage: planUsage } = await runPlanner({ ...brief, requestedSlug: targetSlug, referenceUrls: refUrls });
  const finalSlug = normalizeSlug(plan.slug || targetSlug, targetSlug);
  const chosenProvider = validProvider(provider || plan.provider || brief?.provider);

  // 레퍼런스 수집/요약 (사이트에 저장 → writer 에도 전달)
  let refsData = null;
  if (Array.isArray(refUrls) && refUrls.length) {
    try {
      const refs = await collectReferences(refUrls);
      refsData = { refs, summary: summarizeReferences(refs) };
      log.info('레퍼런스 수집/요약', { slug: finalSlug, count: refs.length });
    } catch (e) {
      log.warn('레퍼런스 수집 실패(무시)', { error: String(e.message || e) });
    }
  }

  // 2) writer
  const { pages: writtenPages, usage: writeUsage } = await runWriter({
    ...plan,
    references: refsData?.refs || undefined,
    refsSummary: refsData?.summary || undefined,
  });

  // 기획 페이지와 작성 페이지 병합(작성본 우선)
  const planPages = Array.isArray(plan.pages) ? plan.pages : [];
  const pages = writtenPages.length ? writtenPages : planPages;

  const siteObj = {
    slug: finalSlug,
    title: plan.title || brief?.name || finalSlug,
    description: plan.description || brief?.description || '',
    provider: chosenProvider,
    baseUrl: brief?.baseUrl || '',
    customDomain: brief?.domain || '',
    pages,
    faq: pages[0]?.faq || [],
    template: brief?.template || plan.template || 'local',
    // 타겟 키워드: 브리프 keywords 를 site.keywords 로 저장 (랭크체크/키워드 패널에서 사용)
    keywords: (brief?.keywords || plan.seo?.secondaryKeywords || []).map((k) =>
      typeof k === 'string' ? { keyword: k, priority: 'normal', required: false } : k
    ),
    meta: {
      primaryKeyword: plan.seo?.primaryKeyword || (brief?.keywords || [])[0] || '',
      secondaryKeywords: plan.seo?.secondaryKeywords || brief?.keywords || [],
      cta: pages[0]?.cta || '',
      ctaHref: pages[0]?.ctaHref || '#',
      generator: 'bulk-site-automation',
      openrouterModels: { plan: ROLES.planner.model(), write: ROLES.writer.model() },
    },
    brief,
    createdAt: startedAt,
  };

  // saver
  const saved = saveSite(siteObj);

  // 레퍼런스 파일 저장
  if (refsData) {
    try {
      await saveReferences(saved.slug, refsData.refs, { summarize: false, summary: refsData.summary });
    } catch (e) {
      log.warn('레퍼런스 저장 실패(무시)', { error: String(e.message || e) });
    }
  }

  // 3) build
  const build = buildSite(finalSlug, { baseUrl: brief?.baseUrl });
  const files = listBuiltFiles(finalSlug);
  log.info('빌드 완료', { slug: finalSlug, files: files.length });

  // 4) QA
  const qa = await runQa({ site: getSite(finalSlug), files });
  const errors = (qa.issues || []).filter((i) => i.severity === 'error');
  saveSite({ ...getSite(finalSlug), dir: saved.dir, qa, builtAt: build.builtAt });

  let deployResult = null;
  let deploySummary = null;
  let registered = null;
  let sheet = null;
  let designQa = null;
  let monitor = null;
  // 배포 전 검증(미리보기): 통과해야 배포 진행 (deployOptions.skipPreVerify 로 끌 수 있음)
  let preVerify = null;
  if (!skipDeploy && errors.length === 0 && deployOptions?.skipPreVerify !== true) {
    try {
      preVerify = await verifyBeforeDeploy(finalSlug, { createIssues: true });
      log.info('배포 전 검증 결과', { slug: finalSlug, ok: preVerify?.ok, score: preVerify?.score });
    } catch (e) {
      log.warn('배포 전 검증 오류(계속)', { slug: finalSlug, error: String(e.message || e) });
    }
  }
  const blockedByPreVerify = preVerify && preVerify.ok === false && deployOptions?.skipPreVerify !== true;
  if (!skipDeploy && errors.length === 0 && !blockedByPreVerify) {
    try {
      const cfgOptions = deployOptions || {};
      deployResult = await deploy({
        provider: chosenProvider,
        slug: finalSlug,
        distDir: build.distDir,
        options: {
          projectName: finalSlug,
          siteName: finalSlug,
          customDomain: brief?.domain,
          ...cfgOptions,
        },
      });
      deploySummary = await runDeployerSummary({ provider: chosenProvider, result: deployResult });
      saveSite({
        ...getSite(finalSlug),
        dir: saved.dir,
        deploy: { provider: chosenProvider, result: deployResult, summary: deploySummary, at: new Date().toISOString() },
      });

      // 5) 시트 기록
      sheet = await recordSite({ ...getSite(finalSlug), dir: saved.dir }, { deploy: deployResult, provider: chosenProvider });

      // 6) 검색/애널리틱스 등록 (실패해도 배포는 유지)
      if (!deployOptions?.skipRegister) {
        try {
          registered = await registerAll(getSite(finalSlug));
          saveSite({
            ...getSite(finalSlug),
            dir: saved.dir,
            registration: { ...registered, at: new Date().toISOString() },
          });
          await recordRegistration({ slug: finalSlug, data: registered });
        } catch (e) {
          log.warn('등록 단계 실패(배포 유지)', { slug: finalSlug, error: String(e.message || e) });
          registered = { error: String(e.message || e) };
        }
      }
      // 7) 디자인 QA (서버 Playwright) — 실패해도 배포 유지
      if (deployOptions?.skipDesignQa !== true) {
        try {
          designQa = await runDesignQa(finalSlug, { createIssues: true });
          log.info('디자인 QA', { slug: finalSlug, score: designQa.score });
        } catch (e2) {
          log.warn('디자인 QA 실패(배포 유지)', { slug: finalSlug, error: String(e2.message || e2) });
        }
      }
      // 8) 모니터링 1회 (HTTP·타이틀·sitemap·키워드) — 실패해도 배포 유지
      if (deployOptions?.skipMonitor !== true) {
        try {
          monitor = await runMonitorOnce([finalSlug]);
        } catch (e3) {
          log.warn('모니터링 실패(무시)', { slug: finalSlug, error: String(e3.message || e3) });
        }
      }
    } catch (e) {
      deploySummary = await runDeployerSummary({ provider: chosenProvider, error: String(e.message || e) });
      saveSite({
        ...getSite(finalSlug),
        dir: saved.dir,
        deploy: { provider: chosenProvider, error: String(e.message || e), at: new Date().toISOString() },
      });
      await recordDeployment({ slug: finalSlug, provider: chosenProvider, error: String(e.message || e) });
      createIssue({
        slug: finalSlug,
        source: 'pipeline',
        severity: 'high',
        title: `배포 실패 (${chosenProvider}): ${String(e.message || e).slice(0, 120)}`,
        detail: String(e.stack || e).slice(0, 1500),
      });
      throw Object.assign(new Error(`배포 실패: ${e.message || e}`), { slug: finalSlug, deployError: true });
    }
  } else if (errors.length) {
    log.warn('QA error 로 배포 건너뜀', { slug: finalSlug, issues: errors });
    sheet = await recordSite({ ...getSite(finalSlug), dir: saved.dir }, { notes: `QA error: ${errors.length}` });
    createIssue({
      slug: finalSlug,
      source: 'qa',
      severity: 'medium',
      title: `QA error ${errors.length}건으로 배포 보류`,
      detail: errors.map((e) => `[${e.page}] ${e.message}`).join('\n').slice(0, 1500),
    });
  }
  if (blockedByPreVerify) {
    log.warn('배포 전 검증 실패로 배포 보류', { slug: finalSlug, score: preVerify?.score, issues: preVerify?.issues });
    createIssue({
      slug: finalSlug, source: 'qa', severity: 'medium',
      title: `배포 전 검증 실패(${preVerify?.score ?? '?'}점)로 배포 보류`,
      detail: (preVerify?.issues || []).join('\n').slice(0, 1500),
      dedupeKey: `predeploy:${finalSlug}`,
    });
  }

  return {
    slug: finalSlug,
    provider: chosenProvider,
    built: { files: files.length, builtAt: build.builtAt },
    qa,
    deploy: deployResult,
    deploySummary,
    registered,
    sheets: sheet,
    designQa: designQa ? { score: designQa.score, passed: designQa.passed, total: designQa.total, issues: designQa.issues, shots: designQa.shots } : null,
    monitor: monitor ? { checked: monitor.checked, ok: monitor.ok } : null,
    preVerify: preVerify ? { ok: preVerify.ok, score: preVerify.score, issues: preVerify.issues, previewUrl: preVerify.previewUrl } : null,
    blockedByPreVerify: Boolean(blockedByPreVerify),
    usage: { planner: planUsage, writer: writeUsage },
    skippedDeploy: skipDeploy || errors.length > 0,
  };
}
