#!/usr/bin/env node
/**
 * CLI:
 *   node src/cli.js init <slug> --name "..." --industry "..." --keywords "a,b" --provider cloudflare-pages
 *   node src/cli.js build <slug> [--base https://example.com]
 *   node src/cli.js qa <slug>
 *   node src/cli.js deploy <slug> [--provider cloudflare-pages|netlify|dothome]
 *   node src/cli.js deploy-all [--provider ...]
 *   node src/cli.js pipeline <slug> --brieffile brief.json
 *   node src/cli.js bulk <sites.json>
 *   node src/cli.js validate
 *   node src/cli.js list
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.js';
import { getSite, saveSite, listSites, ensureDirs } from './sites.js';
import { buildSite, listBuiltFiles } from './builder.js';
import { deploy, PROVIDERS } from './deployers/index.js';
import { runPipeline, runPlanner } from './agents/team.js';
import { log } from './logger.js';
import { registerAll } from './registrations.js';
import { runMonitorOnce } from './monitor.js';
import { listTemplates, createTemplate } from './templates.js';
import { collectReferences, saveReferences, loadReferences, collectFirstRefs, firstRefsStatus, listFirstRefs } from './references.js';
import { reviseSite } from './revision.js';
import { listIssues, createIssue, resolveIssue, reopenIssue, commentIssue, issueStats } from './issues.js';
import { respondToIssue } from './agents/responder.js';
import { sheetStatus, createSpreadsheet } from './sheets.js';
import { getKeywords, setKeywords, addKeyword, removeKeyword, getRankHistory } from './keywords.js';
import { checkSiteKeywords } from './rankcheck.js';
import { createCardNews, listCards } from './cardnews.js';

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith('--')) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    } else args._.push(a);
  }
  return args;
}

function argOrExit(args, idx, name) {
  const v = args._[idx];
  if (!v) {
    console.error(`❌ 인자 필요: ${name}`);
    process.exit(1);
  }
  return v;
}

const [, , cmd, ...rest] = process.argv;
const args = parseArgs(rest);

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function main() {
  ensureDirs();

  switch (cmd) {
    case 'init': {
      const slug = argOrExit(args, 0, 'slug');
      const site = {
        slug,
        title: args.name || slug,
        description: args.description || '',
        provider: PROVIDERS.includes(args.provider) ? args.provider : 'cloudflare-pages',
        baseUrl: args.base || '',
        customDomain: args.domain || '',
        pages: [
          {
            slug: '/',
            title: args.name || slug,
            description: args.description || '',
            sections: [{ heading: '소개', body: args.body || '사이트 소개 문단을 여기에 입력하세요.' }],
          },
        ],
        meta: { primaryKeyword: (args.keywords || '').split(',')[0] || '' },
        createdAt: new Date().toISOString(),
      };
      saveSite(site);
      console.log(`✅ 사이트 초기화: sites/${slug}/site.json`);
      return;
    }
    case 'list': {
      for (const s of listSites()) {
        console.log(`${s.slug}\t${s.provider || '-'}\t${s.builtAt ? 'built' : 'not-built'}\t${s.deploy?.result?.url || ''}`);
      }
      return;
    }
    case 'build': {
      const slug = argOrExit(args, 0, 'slug');
      const r = buildSite(slug, { baseUrl: args.base });
      console.log(`✅ 빌드 완료: ${r.slug} (${r.pages} pages) → ${r.distDir}`);
      console.log(listBuiltFiles(slug).join('\n'));
      return;
    }
    case 'qa': {
      const { runQa } = await import('./agents/team.js');
      const slug = argOrExit(args, 0, 'slug');
      const site = getSite(slug);
      if (!site) throw new Error(`사이트 없음: ${slug}`);
      const qa = await runQa({ site, files: listBuiltFiles(slug) });
      saveSite({ ...site, qa });
      console.log(JSON.stringify(qa, null, 2));
      return;
    }
    case 'deploy': {
      const slug = argOrExit(args, 0, 'slug');
      const site = getSite(slug);
      if (!site) throw new Error(`사이트 없음: ${slug}`);
      if (!site.builtAt) buildSite(slug);
      const provider = PROVIDERS.includes(args.provider) ? args.provider : site.provider || 'cloudflare-pages';
      const result = await deploy({
        provider,
        slug,
        distDir: path.join(site.dir, 'dist'),
        options: { projectName: slug, siteName: slug, customDomain: site.customDomain },
      });
      saveSite({ ...site, deploy: { provider, result, at: new Date().toISOString() } });
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    case 'deploy-all': {
      const provider = args.provider;
      const out = [];
      for (const site of listSites()) {
        try {
          if (!site.builtAt) buildSite(site.slug);
          const p = PROVIDERS.includes(provider) ? provider : site.provider || 'cloudflare-pages';
          const result = await deploy({
            provider: p,
            slug: site.slug,
            distDir: path.join(site.dir, 'dist'),
            options: { projectName: site.slug, siteName: site.slug, customDomain: site.customDomain },
          });
          saveSite({ ...getSite(site.slug), deploy: { provider: p, result, at: new Date().toISOString() } });
          out.push({ slug: site.slug, ok: true, url: result.url });
        } catch (e) {
          out.push({ slug: site.slug, ok: false, error: String(e.message || e) });
        }
      }
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    case 'pipeline': {
      const slug = argOrExit(args, 0, 'slug');
      const briefFile = args.brieffile ? path.resolve(args.brieffile) : path.join(ROOT, 'sites', slug, 'brief.json');
      const brief = renameIfProvided(fs.existsSync(briefFile) ? readJson(briefFile) : { name: args.name || slug }, args);
      const result = await runPipeline({
        brief,
        slug,
        provider: args.provider,
        skipDeploy: Boolean(args.skipdeploy || args['skip-deploy']),
      });
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    case 'plan': {
      const briefFile = args.brieffile ? path.resolve(args.brieffile) : null;
      const brief = briefFile ? readJson(briefFile) : { name: args.name, industry: args.industry, keywords: String(args.keywords || '').split(',') };
      const r = await runPlanner(brief);
      console.log(JSON.stringify(r.plan, null, 2));
      return;
    }
    case 'register': {
      const slug = argOrExit(args, 0, 'slug');
      const site = getSite(slug);
      if (!site) throw new Error(`사이트 없음: ${slug}`);
      const r = await registerAll(site);
      saveSite({ ...site, registration: { ...r, at: new Date().toISOString() } });
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'monitor': {
      const slugs = args._.length ? args._ : undefined;
      const r = await runMonitorOnce(slugs);
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'templates': {
      console.log(listTemplates().map((t) => `${t.name}\t${t.builtin ? 'builtin' : 'custom'}\t${t.label}`).join('\n'));
      return;
    }
    case 'template:create': {
      const name = argOrExit(args, 0, 'name');
      const htmlFile = args.html ? path.resolve(args.html) : null;
      const html = htmlFile ? fs.readFileSync(htmlFile, 'utf8') : null;
      const r = await createTemplate(name, html);
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'references': {
      const slug = argOrExit(args, 0, 'slug');
      const urls = args._.slice(1).flatMap((u) => String(u).split(','));
      const r = await collectReferences(urls);
      const saved = await saveReferences(slug, r, { summarize: args['no-summary'] ? false : true });
      console.log(JSON.stringify({ slug, count: saved.count, summary: saved.summary }, null, 2));
      return;
    }
    case 'revise': {
      const slug = argOrExit(args, 0, 'slug');
      const instruction = args.instruction || args._.slice(1).join(' ');
      if (!instruction) throw new Error('--instruction "수정 지시" 가 필요합니다');
      const r = await reviseSite({ slug, instruction, pages: args.pages ? String(args.pages).split(',') : undefined, redeploy: args.redeploy === true || args.redeploy === 'true', provider: args.provider });
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'issues': {
      const st = issueStats();
      console.log(`open=${st.open} in_progress=${st.in_progress} resolved=${st.resolved} total=${st.total}`);
      for (const i of listIssues({ status: args.status })) {
        console.log(`${i.id}\t[${i.status}/${i.severity}]\t${i.slug || '-'}\t${i.title}\t(${i.occurrences}x)`);
      }
      return;
    }
    case 'issue:create': {
      const i = createIssue({ slug: args.slug, source: args.source || 'manual', severity: args.severity || 'medium', title: args.title || '수동 이슈', detail: args.detail });
      console.log(JSON.stringify(i, null, 2));
      return;
    }
    case 'issue:resolve': {
      const id = argOrExit(args, 0, 'id');
      console.log(JSON.stringify(resolveIssue(id, { by: args.by || 'cli', resolution: args.resolution }), null, 2));
      return;
    }
    case 'issue:reopen': {
      const id = argOrExit(args, 0, 'id');
      console.log(JSON.stringify(reopenIssue(id, args.by || 'cli'), null, 2));
      return;
    }
    case 'issue:comment': {
      const id = argOrExit(args, 0, 'id');
      console.log(JSON.stringify(commentIssue(id, args.text || args._.slice(1).join(' '), args.by || 'cli'), null, 2));
      return;
    }
    case 'issue:respond': {
      const id = argOrExit(args, 0, 'id');
      const r = await respondToIssue({ issueId: id, redeploy: args['no-redeploy'] ? false : true });
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'issue:respond-open': {
      const open = listIssues({ status: 'open' }).filter((i) => i.slug);
      const out = [];
      for (const i of open) out.push({ id: i.id, ...(await respondToIssue({ issueId: i.id, redeploy: true, auto: true })) });
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    case 'sheets:status': {
      console.log(JSON.stringify(await sheetStatus(), null, 2));
      return;
    }
    case 'sheets:create': {
      const r = await createSpreadsheet({ title: args.title || 'Bulk Site Automation' });
      console.log(JSON.stringify(r, null, 2));
      console.log(`\n→ .env 에 GOOGLE_SHEETS_ID=${r.spreadsheetId} 를 넣으세요.`);
      return;
    }
    case 'keywords:list': {
      const slug = argOrExit(args, 0, 'slug');
      const k = getKeywords(slug);
      console.log(k.keywords.map((x) => `${x.keyword}\t${x.priority}${x.required ? '\trequired' : ''}`).join('\n') || '(키워드 없음)');
      return;
    }
    case 'keywords:set': {
      const slug = argOrExit(args, 0, 'slug');
      const keywords = args._.slice(1).flatMap((s) => String(s).split(','));
      console.log(JSON.stringify(setKeywords(slug, keywords), null, 2));
      return;
    }
    case 'keywords:add': {
      const slug = argOrExit(args, 0, 'slug');
      const keyword = argOrExit(args, 1, 'keyword');
      console.log(JSON.stringify(addKeyword(slug, keyword, { required: args.required === true || args.required === 'true', priority: args.priority }), null, 2));
      return;
    }
    case 'rankcheck': {
      const slug = argOrExit(args, 0, 'slug');
      const r = await checkSiteKeywords(slug, { engine: args.engine || 'naver', maxRank: Number(args.maxrank || 30) });
      console.log(r.results.map((x) => `${x.keyword}\trank=${x.rank ?? '-'}\tappeared=${x.appeared}${x.error ? '\t' + x.error : ''}`).join('\n'));
      return;
    }
    case 'designqa': {
      const slug = argOrExit(args, 0, 'slug');
      const { runDesignQa } = await import('./designqa.js');
      const r = await runDesignQa(slug, { url: args.url, createIssues: !args['no-issues'] });
      console.log(`score ${r.score} (${r.passed}/${r.total})`);
      if (r.issues?.length) console.log('issues:\n- ' + r.issues.join('\n- '));
      console.log('shots: ' + (r.shots || []).join(', '));
      return;
    }
    case 'firstrefs:status': {
      const s = firstRefsStatus();
      console.log(JSON.stringify(s, null, 2));
      return;
    }
    case 'firstrefs:collect': {
      const pack = await collectFirstRefs({ sample: Number(args.sample || 40), offset: Number(args.offset || 0), concurrency: Number(args.concurrency || 6) });
      console.log(JSON.stringify({ totalInList: pack.totalInList, sampled: pack.sampled, ok: pack.ok, dead: pack.dead, httpFail: pack.httpFail }, null, 2));
      return;
    }
    case 'firstrefs:list': {
      console.log(listFirstRefs({ limit: Number(args.limit || 0) }).join('\n'));
      return;
    }
    case 'cards:list': {
      const slug = argOrExit(args, 0, 'slug');
      console.log(listCards(slug).cards.map((c) => `${c.name}\t${c.title}\t${c.style}\t${c.count}장`).join('\n') || '(카드뉴스 없음)');
      return;
    }
    case 'cards:create': {
      const slug = argOrExit(args, 0, 'slug');
      const r = await createCardNews({ slug, topic: args.topic, keyword: args.keyword, count: Number(args.count || 5), style: args.style || 'bold', name: args.name });
      console.log(JSON.stringify({ slug: r.slug, name: r.name, title: r.title, count: r.count, files: r.files }, null, 2));
      return;
    }
    case 'bulk': {
      const file = argOrExit(args, 0, 'sites.json');
      const data = readJson(path.resolve(file));
      const sites = Array.isArray(data) ? data : data.sites || [];
      const out = [];
      for (const s of sites) {
        try {
          const brief = s.brief || s;
          const result = await runPipeline({
            brief,
            slug: s.slug || brief.slug,
            provider: s.provider || args.provider,
            skipDeploy: Boolean(args['skip-deploy']),
          });
          out.push({ slug: result.slug, ok: true, url: result.deploy?.url || null });
        } catch (e) {
          out.push({ slug: s.slug || s.brief?.name || s.name || '?', ok: false, error: String(e.message || e) });
        }
      }
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    case 'validate': {
      const problems = [];
      if (!process.env.OPENROUTER_API_KEY) problems.push('OPENROUTER_API_KEY 없음');
      if (!process.env.CLOUDFLARE_API_TOKEN) problems.push('CLOUDFLARE_API_TOKEN 없음 (cloudflare-pages 배포 시 필요)');
      if (!process.env.NETLIFY_AUTH_TOKEN) problems.push('NETLIFY_AUTH_TOKEN 없음 (netlify 배포 시 필요)');
      if (!process.env.DOTHOME_FTP_USER) problems.push('DOTHOME_FTP_USER 없음 (dothome 배포 시 필요)');
      if (!process.env.GOOGLE_SHEETS_ID) problems.push('GOOGLE_SHEETS_ID / 서비스계정 없음 (시트 기록용)');
      if (!process.env.NAVER_SA_ACCESS_LICENSE) problems.push('NAVER_SA_ACCESS_LICENSE 없음 (서치어드바이저 등록용)');
      if (!process.env.GA4_MEASUREMENT_ID) problems.push('GA4_MEASUREMENT_ID 없음 (GA4 삽입용)');
      console.log(problems.length ? '⚠️ 미설정 항목:\n- ' + problems.join('\n- ') : '✅ 필수 환경변수 설정 완료');
      process.exitCode = problems.length ? 0 : 0;
      return;
    }
    default:
      console.log(`사용법: node src/cli.js <init|build|qa|deploy|deploy-all|pipeline|plan|bulk|list|validate> [args]`);
  }
}

function renameIfProvided(brief, args) {
  const out = { ...brief };
  if (args.name) out.name = args.name;
  if (args.industry) out.industry = args.industry;
  if (args.keywords) out.keywords = String(args.keywords).split(',');
  if (args.provider) out.provider = args.provider;
  if (args.base) out.baseUrl = args.base;
  if (args.domain) out.domain = args.domain;
  return out;
}

main().catch((e) => {
  log.error('cli error', { error: String(e.stack || e) });
  console.error('❌', e.message || e);
  process.exitCode = 1;
});
