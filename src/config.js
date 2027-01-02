import { saveDeploymentSummary } from './deployers/history.js';
import { ROOT } from './env.js';
import { TaskQueue } from './queue.js';
import { runPipeline, runPlanner, runWriter, runQa, runDeployerSummary } from './agents/team.js';
import { buildSite, listBuiltFiles } from './builder.js';
import { deploy } from './deployers/index.js';
import { getSite, saveSite, listSites } from './sites.js';
import { log } from './logger.js';
import { registerAll } from './registrations.js';
import { recordSite, recordDeployment, recordRegistration } from './sheets.js';
import { runMonitorOnce } from './monitor.js';
import { collectReferences, saveReferences, loadReferences } from './references.js';
import { reviseSite } from './revision.js';
import { listTemplates, createTemplate } from './templates.js';
import { createIssue, listIssues, getIssue, updateIssue, resolveIssue, reopenIssue, commentIssue } from './issues.js';
import { respondToIssue } from './agents/responder.js';
import { getKeywords, setKeywords, addKeyword, removeKeyword, getRankHistory } from './keywords.js';
import { checkSiteKeywords } from './rankcheck.js';
import { createCardNews, listCards, getCard } from './cardnews.js';
import { collectFirstRefs, firstRefsStatus } from './references.js';
import { generateFingerprint, getSiteFingerprint, regenerateFingerprint } from './fingerprint.js';
import { dolphinEnabled, listProfiles } from './dolphin.js';
import { runDesignQa } from './designqa.js';
import { signup } from './signup.js';
import { verifyBeforeDeploy, inspectAfterDeploy, startPreview, stopPreview } from './preview.js';
import { createDeployAccount } from './accountcreate.js';
import { registerSiteOnNaverConsole } from './naverconsole.js';

const CONCURRENCY = Number(process.env.MAX_CONCURRENCY || 4);
export const queue = new TaskQueue({ concurrency: CONCURRENCY });

queue.setHandler(async (task) => {
  switch (task.type) {
    case 'pipeline': {
      const { brief, slug, skipDeploy, provider, deployOptions } = task.payload;
      return runPipeline({ brief, slug, skipDeploy, provider, deployOptions });
    }
    case 'plan':
      return runPlanner(task.payload.brief);
    case 'write':
      return runWriter(task.payload.plan);
    case 'build': {
      const r = await buildSite(task.payload.slug, task.payload);
      return { ...r, files: listBuiltFiles(task.payload.slug) };
    }
    case 'qa': {
      const site = getSite(task.payload.slug);
      const files = listBuiltFiles(task.payload.slug);
      const qa = await runQa({ site, files });
      saveSite({ ...site, qa });
      return qa;
    }
    case 'deploy': {
      const site = getSite(task.payload.slug);
      if (!site) throw new Error(`사이트 없음: ${task.payload.slug}`);
      const distDir = task.payload.distDir || `${site.dir}/dist`;
      const result = await deploy({
        provider: task.payload.provider || site.provider || 'cloudflare-pages',
        slug: site.slug,
        distDir,
        options: {
          projectName: site.slug,
          siteName: site.slug,
          customDomain: site.customDomain,
          ...(task.payload.options || {}),
        },
      });
      const summary = await runDeployerSummary({ provider: task.payload.provider || site.provider, result });
      saveDeploymentSummary(site.slug, result, summary);
      await recordSite(getSite(site.slug), { deploy: result, provider: task.payload.provider || site.provider });
      return { result, summary };
    }
    case 'register': {
      const site = getSite(task.payload.slug);
      if (!site) throw new Error(`사이트 없음: ${task.payload.slug}`);
      const registered = await registerAll(site);
      saveSite({ ...site, registration: { ...registered, at: new Date().toISOString() } });
      await recordRegistration({ slug: site.slug, data: registered });
      return registered;
    }
    case 'monitor': {
      return runMonitorOnce(task.payload?.slugs);
    }
    case 'references': {
      const { slug, urls, summarize = true } = task.payload || {};
      if (!slug) throw new Error('slug 필요');
      const refs = await collectReferences(urls || []);
      const saved = await saveReferences(slug, refs, { summarize });
      return { slug, count: saved.count, summary: saved.summary };
    }
    case 'revise': {
      const { slug, instruction, pages, redeploy, provider, model } = task.payload || {};
      return reviseSite({ slug, instruction, pages, redeploy, provider, model });
    }
    case 'templates': {
      return listTemplates();
    }
    case 'template-create': {
      return createTemplate(task.payload?.name, task.payload?.html);
    }
    case 'template-set': {
      const { slug, template } = task.payload || {};
      const site = getSite(slug);
      if (!site) throw new Error(`사이트 없음: ${slug}`);
      const t = listTemplates().find((x) => x.name === template);
      if (!t) throw new Error(`템플릿 없음: ${template}`);
      saveSite({ ...site, template: t.name });
      const built = await buildSite(slug, { baseUrl: site.baseUrl });
      return { slug, template: t.name, builtAt: built.builtAt, files: listBuiltFiles(slug).length };
    }
    case 'issue-create': {
      return createIssue(task.payload || {});
    }
    case 'issue-update': {
      const { id, ...patch } = task.payload || {};
      if (!id) throw new Error('이슈 id 필요');
      if (patch.action === 'resolve') return resolveIssue(id, patch);
      if (patch.action === 'reopen') return reopenIssue(id, patch.by);
      if (patch.action === 'comment') return commentIssue(id, patch.comment, patch.by);
      return updateIssue(id, patch);
    }
    case 'respond': {
      const { issueId, redeploy = true } = task.payload || {};
      return respondToIssue({ issueId, redeploy });
    }
    case 'respond-auto': {
      // 열린 이슈 중 아직 대응 큐에 없는 것만 자동 대응
      const open = listIssues({ status: 'open' });
      const out = [];
      for (const i of open) {
        const res = await respondToIssue({ issueId: i.id, redeploy: true, auto: true });
        out.push({ id: i.id, ok: res.ok, passes: res.passes ?? null, url: res.url || null });
      }
      return out;
    }
    case 'keywords': {
      const { slug, keywords, action, keyword } = task.payload || {};
      if (action === 'set') return setKeywords(slug, keywords);
      if (action === 'add') return addKeyword(slug, keyword, task.payload);
      if (action === 'remove') return removeKeyword(slug, keyword);
      return getKeywords(slug);
    }
    case 'rankcheck': {
      const { slug, engine, maxRank } = task.payload || {};
      return checkSiteKeywords(slug, { engine: engine || process.env.RANKCHECK_ENGINE || 'naver', maxRank: maxRank || 30 });
    }
    case 'cards': {
      return createCardNews(task.payload || {});
    }
    case 'firstrefs': {
      const { sample = 40, concurrency = 6, statusOnly = false } = task.payload || {};
      if (statusOnly) return firstRefsStatus();
      return collectFirstRefs({ sample, concurrency });
    }
    case 'fingerprint': {
      const { slug, action } = task.payload || {};
      if (action === 'generate' && !slug) return { fingerprint: generateFingerprint() };
      if (action === 'regenerate') return { slug, fingerprint: regenerateFingerprint(slug) };
      if (slug) return { slug, fingerprint: getSiteFingerprint(slug) };
      return { fingerprint: generateFingerprint() };
    }
    case 'dolphin': {
      if (!dolphinEnabled()) throw new Error('DOLPHIN_USE=true + DOLPHIN_API_TOKEN 필요');
      const { action } = task.payload || {};
      if (action === 'profiles') return listProfiles();
      return { note: 'fingerprint 적용은 POST /api/browser/launch 사용' };
    }
    case 'designqa': {
      const { slug, url, createIssues = true } = task.payload || {};
      return runDesignQa(slug, { url, createIssues });
    }
    case 'signup': {
      const { provider, email, password } = task.payload || {};
      if (!provider) throw new Error('provider 는 netlify|cloudflare 중 하나');
      return signup(provider, { email, password });
    }
    case 'preview': {
      const { slug, action } = task.payload || {};
      if (action === 'verify') return verifyBeforeDeploy(slug, { createIssues: task.payload.createIssues !== false });
      if (action === 'start') return startPreview(slug);
      if (action === 'stop') return { stopped: stopPreview(slug) };
      return startPreview(slug);
    }
    case 'inspect': {
      const { slug, createIssues = true } = task.payload || {};
      return inspectAfterDeploy(slug, { createIssues });
    }
    case 'account-create': {
      const { provider, label, email, password, isDefault } = task.payload || {};
      return createDeployAccount({ provider, label, email, password, isDefault });
    }
    case 'naver-console': {
      const { slug, submitSitemap = true, requestIndexing = true } = task.payload || {};
      return registerSiteOnNaverConsole(slug, { submitSitemap, requestIndexing });
    }
    case 'deploy-all': {
      const { provider, slugs } = task.payload;
      const targets = slugs?.length ? slugs.map(getSite).filter(Boolean) : listSites();
      const results = [];
      for (const site of targets) {
        try {
          const distDir = `${site.dir}/dist`;
          if (!site.builtAt) await buildSite(site.slug);
          const result = await deploy({
            provider: provider || site.provider || 'cloudflare-pages',
            slug: site.slug,
            distDir,
            options: { projectName: site.slug, siteName: site.slug, customDomain: site.customDomain },
          });
          await recordSite(getSite(site.slug), { deploy: result, provider: provider || site.provider });
          results.push({ slug: site.slug, ok: true, result });
        } catch (e) {
          await recordDeployment({ slug: site.slug, provider: provider || site.provider, error: String(e.message || e) });
          results.push({ slug: site.slug, ok: false, error: String(e.message || e) });
        }
      }
      return results;
    }
    default:
      throw new Error(`알 수 없는 작업 유형: ${task.type}`);
  }
});

export { log };
