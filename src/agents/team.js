import { saveDeploymentSummary } from '../deployers/history.js';
/**
 * 팀 에이전트 오케스트레이터
 *  [planner] → [writer] → [build] → [qa] → [deploy] → [deployer 해설]
 *  각 단계는 OpenRouter 모델 호출 + 로컬 파일 생성 + 배포로 구성.
 */
import path from 'node:path';
import fs from 'node:fs';
import { chat, chatJson, parseJsonLoose } from '../llm.js';
import { completeHome, homePage } from './home-content.js';
import { ROLES } from './roles.js';
import { log } from '../logger.js';
import { getSite, saveSite, slugify } from '../sites.js';
import { buildSite, listBuiltFiles } from '../builder.js';
import { deploy, PROVIDERS } from '../deployers/index.js';
import { registerAll } from '../registrations.js';
import { recordSite, recordDeployment, recordRegistration } from '../sheets.js';
import { collectReferences, saveReferences, summarizeReferences, firstRefsSummaryText } from '../references.js';
import { normalizedKeywords } from '../keywords.js';
import { designPath } from '../design-library.js';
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
    maxTokens: 6500,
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
      { role: 'user', content: JSON.stringify({ plan, references: plan.references || null, refsSummary: plan.refsSummary || null, availableTemplates: listTemplates().filter(t => !t.imported).map((t) => ({ name: t.name, label: t.label })) }, null, 2) },
    ],
    temperature: 0.7,
    maxTokens: 11000,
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
  const businessName = String(brief?.businessName || brief?.name || '').trim();
  const raw = brief?.keywords;
  const targets = normalizedKeywords({keywords:typeof raw === 'string' ? raw.split(/[,，\n]/) : Array.isArray(raw) ? raw : []});
  const keywords = targets.map(k => k.keyword);
  brief = { ...brief, name:businessName, keywords };
  const { template, designReference, createOnly, ...contentBrief } = brief;
  if (template && !listTemplates().some(t => t.name === template)) throw new Error('지정한 템플릿이 없습니다.');
  if (designReference) {
    if (!/^ref-/.test(designReference)) throw new Error('레퍼런스 ID를 확인하세요.');
    designPath(designReference);
  }
  const targetSlug = normalizeSlug(slug || brief?.slug || brief?.name, brief?.name);
  const refUrls = brief?.referenceUrls || brief?.urls || brief?.references || [];
  if (createOnly && (slug || brief.slug) && (targetSlug === '.' || targetSlug === '..' || getSite(targetSlug))) throw new Error('이미 등록된 사이트 ID입니다.');

  // 1) planner
  const { plan, usage: planUsage } = await runPlanner({ ...contentBrief, requestedSlug: targetSlug, referenceUrls: refUrls });
  const finalSlug = normalizeSlug(slug || brief.slug || plan.slug || targetSlug, targetSlug);
  if (finalSlug === '.' || finalSlug === '..') throw new Error('사이트 ID를 확인하세요.');
  const existing = getSite(finalSlug);
  if (existing && createOnly) throw new Error('이미 등록된 사이트 ID입니다. 다른 ID를 사용하세요.');
  const locked = template || (existing?.template?.startsWith('zip-') ? existing.template : '');
  if (keywords.length) plan.seo = {...plan.seo, primaryKeyword:keywords[0], secondaryKeywords:keywords.slice(1)};
  if (businessName) plan.businessName = businessName;
  plan.slug = finalSlug;
  if (locked) delete plan.template;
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
  const plannedHome = planPages.find(p=>p.slug === '/');
  if (plannedHome && !pages.some(p=>p.slug === '/')) pages.unshift(plannedHome);
  const additions = await completeHome(pages, plan, async input => {
    const { content, usage } = await chat({
      model:ROLES.writer.model(), json:true, temperature:0.5, maxTokens:5000, retries:1,
      messages:[
        {role:'system',content:'홈페이지의 부족한 내용만 보충하세요. missing.sections개 본문, missing.faq개 질문과 답변을 추가하세요. 기존 제목과 겹치지 않는 실제 사례와 구체적인 방법을 다룹니다. 본문마다 150~300자의 자연스러운 두 문단을 씁니다. 제공되지 않은 가격, 실적, 연락처나 보장 조건을 만들지 마세요. JSON만 반환하세요. {"sections":[{"heading":"짧은 소제목","caption":"이미지 밑의 6~16자 주제명","summary":"한 줄 요약","body":"<p>첫 문단</p><p>두 번째 문단</p>"}],"faq":[{"q":"질문","a":"답변"}]}'},
        {role:'user',content:JSON.stringify(input)},
      ],
    });
    return {data:parseJsonLoose(content),usage};
  });

  const current = getSite(finalSlug);
  if (createOnly && current) throw new Error('이미 등록된 사이트 ID입니다.');
  const siteObj = {
    ...current,
    slug: finalSlug,
    businessName: businessName || current?.businessName,
    designReference: designReference || current?.designReference,
    title: plan.title || brief?.name || finalSlug,
    description: plan.description || brief?.description || '',
    provider: chosenProvider,
    accountId: brief?.accountId || deployOptions?.accountId || current?.accountId || '',
    baseUrl: brief?.baseUrl || current?.baseUrl || '',
    customDomain: brief?.domain || current?.customDomain || '',
    pages,
    faq: homePage(pages)?.faq || [],
    template: locked || (listTemplates().some(t => !t.imported && t.name === plan.template) ? plan.template : 'local'),
    // 타겟 키워드: 브리프 keywords 를 site.keywords 로 저장 (랭크체크/키워드 패널에서 사용)
    keywords: targets.length ? targets : normalizedKeywords({keywords:plan.seo?.secondaryKeywords || []}),
    meta: {
      ...current?.meta,
      primaryKeyword: plan.seo?.primaryKeyword || (brief?.keywords || [])[0] || '',
      secondaryKeywords: plan.seo?.secondaryKeywords || brief?.keywords || [],
      cta: pages[0]?.cta || '',
      ctaHref: pages[0]?.ctaHref || '#',
      generator: 'bulk-site-automation',
      openrouterModels: { plan: ROLES.planner.model(), write: ROLES.writer.model() },
    },
    brief,
    createdAt: existing?.createdAt || startedAt,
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
  const build = await buildSite(finalSlug, { baseUrl: brief?.baseUrl });
  const files = listBuiltFiles(finalSlug);
  log.info('빌드 완료', { slug: finalSlug, files: files.length });

  // 4) QA
  const qa = await runQa({ site: getSite(finalSlug), files });
  if (additions.warning) qa.issues = [...(qa.issues || []),additions.warning];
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
      preVerify = {ok:false, issues:[String(e.message || e)]};
      log.warn('배포 전 검증 오류(배포 보류)', { slug: finalSlug, error: String(e.message || e) });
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
      saveDeploymentSummary(finalSlug, deployResult, deploySummary);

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
    usage: { planner: planUsage, writer: writeUsage, supplement:additions.usage },
    skippedDeploy: skipDeploy || errors.length > 0,
  };
}
