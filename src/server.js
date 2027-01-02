/**
 * 로컬 오케스트레이터 API 서버 (의존성 없이 node:http)
 *  - 팀 에이전트/봇/CI 어디서든 호출 가능
 *  - Authorization: Bearer <API_TOKEN>
 *
 * 엔드포인트:
 *   GET  /health
 *   GET  /api/queue                 작업 목록/통계
 *   GET  /api/queue/:id             작업 상세
 *   GET  /api/sites                 사이트 목록
 *   GET  /api/sites/:slug           사이트 상세
 *   POST /api/pipeline              { brief, slug?, provider?, skipDeploy?, deployOptions? } → 단건 생성+배포
 *   POST /api/plan                  { brief }
 *   POST /api/write                 { plan }
 *   POST /api/qa                    { slug }
 *   POST /api/build                 { slug, baseUrl? }
 *   POST /api/deploy                { slug, provider?, options? }
 *   POST /api/deploy-all            { provider?, slugs? }
 *   POST /api/bulk                  { sites: [ {brief, slug?, provider?} ], provider? } → 대량 큐 등록
 *   GET  /api/openrouter/models     모델 목록
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cfg } from './env.js';
import { queue, log } from './config.js';
import { listSites, getSite } from './sites.js';
import { listBuiltFiles } from './builder.js';
import { listModels } from './llm.js';
import { runMonitorOnce, startMonitor, loadMonitorState } from './monitor.js';
import { sheetsConfigured, createSpreadsheet, sheetStatus } from './sheets.js';
import { listTemplates, createTemplate, getTemplateSource } from './templates.js';
import { collectReferences, saveReferences, loadReferences } from './references.js';
import { reviseSite } from './revision.js';
import { createIssue, listIssues, getIssue, updateIssue, resolveIssue, reopenIssue, commentIssue, issueStats, onIssuesChange } from './issues.js';
import { respondToIssue } from './agents/responder.js';
import { getKeywords, setKeywords, getRankHistory } from './keywords.js';
import { checkSiteKeywords } from './rankcheck.js';
import { createCardNews, listCards, getCard, listStyles } from './cardnews.js';
import { normalizedKeywords } from './keywords.js';
import { firstRefsStatus } from './references.js';
import { getSettings, applySettings, testSettings } from './settings.js';
import { configureTelegram, telegramStatus } from './telegram.js';
import { contentCounts } from './agents/home-content.js';
import { designRequest } from './design-api.js';
import { deploymentStatus } from './deployers/status.js';
import { generateFingerprint, getSiteFingerprint, regenerateFingerprint, FINGERPRINT_FIELDS } from './fingerprint.js';
import { dolphinEnabled, listProfiles } from './dolphin.js';
import { runDesignQa } from './designqa.js';
import { listAccounts, upsertAccount, deleteAccount, setDefaultAccount, assignSiteAccount, accountSummaries, PROVIDER_CRED_FIELDS } from './accounts.js';
import { createDeployAccount } from './accountcreate.js';
import { listCompanies, getCompany, upsertCompany, deleteCompany } from './companies.js';
import { planBulkByAI } from './aibulk.js';
import { registerSiteOnNaverConsole, checkNaverConsole } from './naverconsole.js';
import { createAddress, listMessages, waitForVerification, emailConfigured, activeEmailProvider, extractAuth } from './emailbox.js';

const PORT = Number(cfg('PORT', '8787'));
const HOST = cfg('HOST', '0.0.0.0');
const API_TOKEN = cfg('API_TOKEN', '');
const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function json(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  });
  res.end(body);
}

function authorized(req) {
  if (!API_TOKEN) return true; // 토큰 미설정 시 로컬 개발 허용
  const h = req.headers.authorization || '';
  if (h === `Bearer ${API_TOKEN}`) return true;
  // SSE 는 EventSource 가 헤더를 못 붙이므로 ?token= 쿼리 허용
  try {
    const url = new URL(req.url, 'http://localhost');
    return url.searchParams.get('token') === API_TOKEN;
  } catch {
    return false;
  }
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json',
};

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const target = path.resolve(PUBLIC_DIR, rel);
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + path.sep)) {
    return json(res, 403, { error: 'forbidden' });
  }
  if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
    return json(res, 404, { error: 'not found' });
  }
  const ext = path.extname(target).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600',
  });
  fs.createReadStream(target).pipe(res);
}

// ---------- SSE 브로드캐스트 ----------
const sseClients = new Set();
let sseTimer = null;

function sseSend(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function snapshot() {
  const designLabels = new Map(listTemplates().map(t=>[t.name,t.label]));
  return {
    time: new Date().toISOString(),
    queue: { stats: queue.stats(), tasks: queue.list().slice(-100).reverse() },
    sites: listSites().map((s) => ({
      slug: s.slug,
      title: s.title,
      provider: s.provider,
      template: s.template || (s.meta && s.meta.template) || 'local',
      businessName: s.businessName || s.brief?.name || '',
      keywords: normalizedKeywords(s).map(k=>k.keyword),
      designReference: s.designReference || null,
      templateLabel: designLabels.get(s.template),
      contentCounts: contentCounts(s),
      builtAt: s.builtAt,
      url: s.deploy?.result?.url || s.baseUrl || '',
      deployAt: s.deploy?.at || null,
      deployStartedAt: s.deploy?.startedAt || null,
      deployDurationMs: s.deploy?.durationMs ?? null,
      deployHistory: (s.deployHistory || []).slice(-20).reverse(),
      deployStatus: s.deploy?.error ? 'failed' : deploymentStatus(s.deploy?.result),
      deployError: s.deploy?.error || null,
      revisions: Array.isArray(s.revisions) ? s.revisions.length : 0,
      lastRevision: Array.isArray(s.revisions) && s.revisions.length ? s.revisions[s.revisions.length - 1] : null,
      referencesCount: (s.references?.count || 0) + Number(Boolean(s.designReference)),
      registration: s.registration ? { naver: s.registration.naver, ga4: s.registration.ga4 } : null,
    })),
    monitor: loadMonitorState(),
    issues: issueStats(),
  };
}

/** 계정/등록 현황 집계 (호스팅·검색·GA4) */
function accountsSnapshot() {
  const mask = (v) => {
    if (!v) return '';
    const s = String(v);
    if (s.length <= 8) return '****';
    return s.slice(0, 4) + '…' + s.slice(-4);
  };
  const providers = [
    {
      key: 'cloudflare-pages',
      label: 'Cloudflare Pages',
      configured: Boolean(cfg('CLOUDFLARE_API_TOKEN') && cfg('CLOUDFLARE_ACCOUNT_ID')),
      fields: {
        'CLOUDFLARE_API_TOKEN': mask(cfg('CLOUDFLARE_API_TOKEN')),
        'CLOUDFLARE_ACCOUNT_ID': cfg('CLOUDFLARE_ACCOUNT_ID') || '',
      },
      console: 'https://dash.cloudflare.com/',
    },
    {
      key: 'netlify',
      label: 'Netlify',
      configured: Boolean(cfg('NETLIFY_AUTH_TOKEN')),
      fields: {
        NETLIFY_AUTH_TOKEN: mask(cfg('NETLIFY_AUTH_TOKEN')),
        NETLIFY_TEAM_ID: cfg('NETLIFY_TEAM_ID') || '',
      },
      console: 'https://app.netlify.com/user/applications',
    },
    {
      key: 'dothome',
      label: '닷홈 웹호스팅',
      configured: Boolean(cfg('DOTHOME_FTP_USER') && cfg('DOTHOME_FTP_PASSWORD')),
      fields: {
        DOTHOME_FTP_HOST: cfg('DOTHOME_FTP_HOST') || 'ftp.dothome.co.kr',
        DOTHOME_FTP_USER: cfg('DOTHOME_FTP_USER') || '',
        DOTHOME_FTP_ROOT: cfg('DOTHOME_FTP_ROOT') || '/www',
        DOTHOME_DOMAIN: cfg('DOTHOME_DOMAIN') || '',
        DOTHOME_SFTP: String(cfg('DOTHOME_SFTP', 'false')),
      },
      console: 'https://www.dothome.co.kr/',
    },
  ];
  const integrations = [
    {
      key: 'naver',
      label: '네이버 서치어드바이저',
      // 서치어드바이저에는 공개 API 키가 없다 — 로그인된 브라우저(Aside 브리지)로 콘솔을 직접 조작한다.
      configured: Boolean(cfg('ASIDE_BRIDGE_URL')),
      fields: {
        ASIDE_BRIDGE_URL: cfg('ASIDE_BRIDGE_URL') || '',
        NAVER_CONSOLE: cfg('NAVER_CONSOLE', 'true'),
        NAVER_ACCOUNTS: cfg('NAVER_ACCOUNTS') || '',
      },
      console: 'https://searchadvisor.naver.com/',
    },
    {
      key: 'ga4',
      label: 'Google Analytics 4',
      configured: Boolean(cfg('GA4_MEASUREMENT_ID')),
      fields: {
        GA4_MEASUREMENT_ID: cfg('GA4_MEASUREMENT_ID') || '',
        GA4_PROPERTY_ID: cfg('GA4_PROPERTY_ID') || '',
      },
      console: 'https://analytics.google.com/',
    },
    {
      key: 'google',
      label: 'Google 서비스 계정 (Sheets/GSC)',
      configured: Boolean(cfg('GOOGLE_SERVICE_ACCOUNT_JSON') && cfg('GOOGLE_SHEETS_ID')),
      fields: {
        GOOGLE_SERVICE_ACCOUNT_JSON: cfg('GOOGLE_SERVICE_ACCOUNT_JSON') || '',
        GOOGLE_SHEETS_ID: cfg('GOOGLE_SHEETS_ID') || '',
      },
      console: 'https://console.cloud.google.com/',
    },
    {
      key: 'openrouter',
      label: 'OpenRouter (팀 에이전트)',
      configured: Boolean(cfg('OPENROUTER_API_KEY')) && !cfg('OPENROUTER_API_KEY').startsWith('sk-or-v1-xxx'),
      fields: {
        MODEL_PLANNER: cfg('MODEL_PLANNER'),
        MODEL_WRITER: cfg('MODEL_WRITER'),
        MODEL_QA: cfg('MODEL_QA'),
        MODEL_DEPLOY: cfg('MODEL_DEPLOY'),
      },
      console: 'https://openrouter.ai/keys',
    },
  ];
  const sites = listSites().map((s) => {
    const reg = s.registration || {};
    const dep = s.deploy || {};
    return {
      slug: s.slug,
      title: s.title,
      provider: s.provider || 'cloudflare-pages',
      template: s.template || 'local',
      url: dep.result?.url || s.baseUrl || '',
      deployProject: dep.result?.project || dep.result?.name || dep.result?.siteId || s.slug,
      deployId: dep.result?.deploymentId || dep.result?.deployId || '',
      deployStatus: dep.error ? 'failed' : deploymentStatus(dep.result),
      deployedAt: !dep.error && deploymentStatus(dep.result) === 'done' ? dep.at : null,
      deployError: dep.error || null,
      naver: reg.naver
        ? { verified: Boolean(reg.naver.verified), registered: Boolean(reg.naver.registered), sitemapOk: Boolean(reg.naver.sitemapOk), siteId: reg.naver.siteId }
        : null,
      ga4: { configured: Boolean(cfg('GA4_MEASUREMENT_ID') || s.ga4Id), measurementId: s.ga4Id || cfg('GA4_MEASUREMENT_ID') || '' },
      registrationAt: reg.at || null,
    };
  });
  return {
    time: new Date().toISOString(),
    providers,
    integrations,
    sites,
    // 배포 계정 관리: 프로바이더별 계정 정보(토큰/계정ID/팀/프로젝트 수) + 사이트 매핑
    deployAccounts: providers.map((p) => ({
      key: p.key,
      label: p.label,
      configured: p.configured,
      accounts:
        p.key === 'cloudflare-pages'
          ? [{ name: 'Cloudflare 계정', accountId: cfg('CLOUDFLARE_ACCOUNT_ID') || '', token: mask(cfg('CLOUDFLARE_API_TOKEN')) }]
          : p.key === 'netlify'
            ? [{ name: 'Netlify 팀', teamId: cfg('NETLIFY_TEAM_ID') || '', token: mask(cfg('NETLIFY_AUTH_TOKEN')) }]
            : [{ name: '닷홈 웹호스팅', user: cfg('DOTHOME_FTP_USER') || '', host: cfg('DOTHOME_FTP_HOST') || 'ftp.dothome.co.kr', root: cfg('DOTHOME_FTP_ROOT') || '/www' }],
      sites: sites.filter((s) => s.provider === p.key).map((s) => ({
        slug: s.slug,
        url: s.url,
        project: s.deployProject,
        deployed: Boolean(s.deployedAt),
        status: s.deployStatus,
      })),
    })),
    // 네이버 계정 관리: 사이트별 서치어드바이저 등록 상태 + 키 설정 여부
    naverAccounts: {
      configured: Boolean(cfg('ASIDE_BRIDGE_URL')),
      siteId: '',
      bridge: cfg('ASIDE_BRIDGE_URL') || '',
      consoleAccounts: String(cfg('NAVER_ACCOUNTS', '')).split(',').map((s) => s.trim()).filter(Boolean),
      verificationCode: '',
      sites: sites.map((s) => ({
        slug: s.slug,
        siteId: s.naver?.siteId || '',
        verified: Boolean(s.naver?.verified),
        registered: Boolean(s.naver?.registered),
        sitemapOk: Boolean(s.naver?.sitemapOk),
        registeredAt: s.registrationAt,
      })),
    },
    missing: [
      ...providers.filter((p) => !p.configured).map((p) => p.label),
      ...integrations.filter((i) => !i.configured).map((i) => i.label),
    ],
  };
}

function broadcast() {
  if (!sseClients.size) return;
  const data = snapshot();
  for (const res of sseClients) {
    try {
      sseSend(res, 'update', data);
    } catch {
      sseClients.delete(res);
    }
  }
}

queue.onChange(() => {
  broadcast();
});

onIssuesChange(() => {
  broadcast();
});

// 자동 대응: 새 이슈가 생성되면(열림 상태) 큐에 respond 작업 등록. ISSUE_AUTO_RESPOND=false 면 비활성.
let lastSeenIssues = new Set(listIssues().map((i) => i.id));
onIssuesChange((list) => {
  if (String(cfg('ISSUE_AUTO_RESPOND', 'true')).toLowerCase() === 'false') return;
  for (const i of list) {
    if (lastSeenIssues.has(i.id)) continue;
    lastSeenIssues.add(i.id);
    if (i.status !== 'open') continue;
    if (!i.slug) continue; // 사이트 없는 일반 이슈는 수동
    if (i.source === 'manual') continue; // 수동 등록 이슈는 사람이 판단
    queue.enqueue({ type: 'respond', payload: { issueId: i.id, redeploy: true }, priority: 1 });
  }
});

function addSseClient(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'Access-Control-Allow-Origin': '*',
    'X-Accel-Buffering': 'no',
  });
  res.write(': connected\n\n');
  sseClients.add(res);
  sseSend(res, 'update', snapshot());
  // site/reference/revise 변경은 queue onChange 로는 안 오므로 주기적으로 스냅샷 재전송
  const snapTimer = setInterval(() => {
    try {
      sseSend(res, 'update', snapshot());
    } catch {
      /* ignore */
    }
  }, 8000);

  const hb = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      /* ignore */
    }
  }, 15000);
  req.on('close', () => {
    clearInterval(hb);
    clearInterval(snapTimer);
    sseClients.delete(res);
  });
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw Object.assign(new Error('잘못된 JSON 본문'), { status: 400 });
  }
}

function waitForTask(id, timeoutMs = 120000) {
  return new Promise((resolve) => {
    const started = Date.now();
    const timer = setInterval(() => {
      const t = queue.get(id);
      if (!t) return;
      if (t.status === 'done' || t.status === 'failed') {
        clearInterval(timer);
        resolve(t);
      } else if (Date.now() - started > timeoutMs) {
        clearInterval(timer);
        resolve({ ...t, note: 'timeout' });
      }
    }, 500);
  });
}

/** /health 및 /api/health 공용 페이로드 */
function healthPayload() {
  return {
    ok: true,
    time: new Date().toISOString(),
    env: {
      openrouter: Boolean(cfg('OPENROUTER_API_KEY')) && !cfg('OPENROUTER_API_KEY').startsWith('sk-or-v1-xxx'),
      cloudflare: Boolean(cfg('CLOUDFLARE_API_TOKEN') && cfg('CLOUDFLARE_ACCOUNT_ID')),
      netlify: Boolean(cfg('NETLIFY_AUTH_TOKEN')),
      dothome: Boolean(cfg('DOTHOME_FTP_USER') && cfg('DOTHOME_FTP_PASSWORD')),
      sheets: sheetsConfigured(),
      naver: Boolean(cfg('ASIDE_BRIDGE_URL')),
      ga4: Boolean(cfg('GA4_MEASUREMENT_ID')),
      monitorIntervalMin: Number(cfg('MONITOR_INTERVAL_MIN', '0')),
    },
    queue: queue.stats(),
  };
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'OPTIONS') return json(res, 204, {});
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;

    if (/^\/(ui|api)\/designs(?:\/|$)/.test(pathname)) return designRequest(req,res,url,json,authorized);

    // ---------- 정적 UI (인증 없이 파일 제공, API 호출은 토큰 필요) ----------
    if (req.method === 'GET' && (pathname === '/' || pathname === '/index.html' || pathname.startsWith('/public/'))) {
      return serveStatic(req, res, pathname.replace(/^\/public\//, '/'));
    }

    // ---------- ---------- 관리 대시보드 전용 프록시 (토큰 없이도 self-host UI 동작) ----------
    if (pathname.startsWith('/ui/')) {
      const ui = pathname.slice(3); // /health, /queue, /sites, /monitor, /monitor/run
      if (req.method === 'GET' && ui === '/health') {
        const h = await (await fetch(`http://127.0.0.1:${PORT}/health`)).json();
        return json(res, 200, h);
      }
      if (req.method === 'GET' && ui === '/snapshot') return json(res, 200, snapshot());
      if (req.method === 'GET' && ui === '/queue') return json(res, 200, { stats: queue.stats(), tasks: queue.list().slice(-100).reverse() });
      if (req.method === 'GET' && ui === '/sites') return json(res, 200, listSites());
      if (req.method === 'GET' && ui === '/monitor') return json(res, 200, loadMonitorState());
      if (req.method === 'GET' && ui === '/templates') return json(res, 200, { templates: listTemplates() });
      if (req.method === 'GET' && ui === '/accounts') return json(res, 200, { ...accountsSnapshot(), multiAccounts: accountSummaries() });
      if (req.method === 'GET' && ui === '/accounts/manage') return json(res, 200, { accounts: accountSummaries(), providers: PROVIDER_CRED_FIELDS });
      if (req.method === 'POST' && ui === '/accounts/manage') {
        const body = await readBody(req);
        try {
          if (body.action === 'delete') return json(res, 200, deleteAccount(body.id));
          if (body.action === 'default') return json(res, 200, setDefaultAccount(body.id));
          if (body.action === 'assign' || body.action === 'set') return json(res, 200, assignSiteAccount(body.slug, body.accountId || ''));
          return json(res, 201, upsertAccount(body));
        } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
      }
      if (req.method === 'POST' && ui === '/accounts/create') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'account-create', payload: { provider: body.provider, label: body.label, email: body.email, password: body.password, isDefault: Boolean(body.isDefault) }, priority: 1 });
        if (body.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, body.timeoutMs || 300000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      // 업체(company) 관리 · AI 대량 등록 (UI 프록시)
      if (req.method === 'GET' && ui === '/companies') return json(res, 200, { companies: listCompanies() });
      if (req.method === 'POST' && ui === '/companies') {
        const body = await readBody(req);
        try {
          if (body.action === 'delete') return json(res, 200, deleteCompany(body.id));
          return json(res, 200, upsertCompany(body));
        } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
      }
      if (req.method === 'POST' && ui === '/ai-bulk') {
        const body = await readBody(req);
        try {
          return json(res, 200, await planBulkByAI({ instruction: body.instruction, provider: body.provider, count: body.count, companyId: body.companyId, template: body.template }));
        } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
      }
      if (req.method === 'GET' && ui === '/sheets/status') return json(res, 200, await sheetStatus());
      if (req.method === 'GET' && ui === '/settings') return json(res, 200, getSettings());
      if (req.method === 'POST' && ui === '/settings') {
        const body = await readBody(req);
        return json(res, 200, applySettings(body?.patch || body || {}));
      }
      if (req.method === 'POST' && ui === '/settings/test') {
        const body = await readBody(req);
        return json(res, 200, await testSettings(body?.which || 'all'));
      }
      if (req.method === 'GET' && ui === '/email/status') {
        return json(res, 200, { provider: activeEmailProvider(), configured: emailConfigured() });
      }
      if (req.method === 'POST' && ui === '/email/address') {
        const body = await readBody(req);
        try { return json(res, 201, await createAddress(body || {})); }
        catch (e) { return json(res, 500, { error: String(e.message || e), code: e.code }); }
      }
      if (req.method === 'POST' && ui === '/email/messages') {
        const body = await readBody(req);
        try { return json(res, 200, { messages: await listMessages(body.address, body) }); }
        catch (e) { return json(res, 500, { error: String(e.message || e) }); }
      }
      if (req.method === 'POST' && ui === '/email/wait') {
        const body = await readBody(req);
        try { return json(res, 200, await waitForVerification(body.address, body)); }
        catch (e) { return json(res, 500, { error: String(e.message || e) }); }
      }
      if (req.method === 'GET' && ui.startsWith('/fingerprint/')) {
        const slug = decodeURIComponent(ui.slice('/fingerprint/'.length));
        try { return json(res, 200, { slug, fingerprint: getSiteFingerprint(slug) }); }
        catch (e) { return json(res, 404, { error: String(e.message || e) }); }
      }
      if (req.method === 'POST' && ui === '/fingerprint') {
        const body = await readBody(req);
        if (body.action === 'regenerate' && body.slug) return json(res, 200, { slug: body.slug, fingerprint: regenerateFingerprint(body.slug) });
        return json(res, 200, { fingerprint: generateFingerprint() });
      }
      if (req.method === 'GET' && ui === '/dolphin/status') {
        const ok = dolphinEnabled();
        let profiles = null, error = null;
        if (ok) { try { const r = await listProfiles({ limit: 20 }); profiles = (r?.data || []).map((p) => ({ id: p.id, name: p.name })); } catch (e) { error = String(e.message || e); } }
        return json(res, 200, { enabled: ok, profiles, error });
      }
      if (req.method === 'POST' && ui === '/design-qa') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'designqa', payload: { slug: body.slug, url: body.url, createIssues: body.createIssues !== false }, priority: 2 });
        if (body.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, body.timeoutMs || 180000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      // 배포 전 검증(미리보기) / 배포 후 검수
      if (req.method === 'POST' && ui === '/verify') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'preview', payload: { slug: body.slug, action: 'verify', createIssues: body.createIssues !== false }, priority: 2 });
        if (body.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, body.timeoutMs || 180000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      if (req.method === 'POST' && ui === '/inspect') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'inspect', payload: { slug: body.slug, createIssues: body.createIssues !== false }, priority: 2 });
        if (body.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, body.timeoutMs || 240000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      if (req.method === 'GET' && ui === '/firstrefs') return json(res, 200, firstRefsStatus());
      if (req.method === 'POST' && ui === '/firstrefs/collect') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'firstrefs', payload: { sample: Number(body?.sample || 40), concurrency: Number(body?.concurrency || 6) }, priority: 4 });
        if (body?.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, 600000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      if (req.method === 'GET' && ui.startsWith('/keywords/')) {
        const slug = decodeURIComponent(ui.slice('/keywords/'.length));
        try { return json(res, 200, { ...getKeywords(slug), history: getRankHistory(slug).history }); }
        catch (e) { return json(res, 404, { error: String(e.message || e) }); }
      }
      if (req.method === 'POST' && ui === '/keywords') {
        const body = await readBody(req);
        if (body.action === 'set') return json(res, 200, setKeywords(body.slug, body.keywords));
        const task = queue.enqueue({ type: 'keywords', payload: { slug: body.slug, action: body.action || 'get', keywords: body.keywords, keyword: body.keyword } });
        const done = await waitForTask(task.id, 30000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      if (req.method === 'POST' && ui === '/rankcheck') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'rankcheck', payload: { slug: body.slug, engine: body.engine, maxRank: body.maxRank } });
        if (body.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, 120000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      if (req.method === 'GET' && ui.startsWith('/cards/')) {
        const parts = ui.slice('/cards/'.length).split('/');
        const slug = decodeURIComponent(parts[0]);
        try {
          if (parts[1]) return json(res, 200, getCard(slug, decodeURIComponent(parts[1])));
          return json(res, 200, { ...listCards(slug), styles: listStyles() });
        } catch (e) { return json(res, 404, { error: String(e.message || e) }); }
      }
      if (req.method === 'POST' && ui === '/cards') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'cards', payload: body });
        if (body.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, 180000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      if (req.method === 'POST' && ui === '/sheets/create') {
        const body = await readBody(req);
        return json(res, 201, await createSpreadsheet({ title: body?.title || 'Bulk Site Automation' }));
      }
      if (req.method === 'GET' && ui === '/issues') {
        return json(res, 200, { stats: issueStats(), issues: listIssues({ status: url.searchParams.get('status') || undefined, slug: url.searchParams.get('slug') || undefined }) });
      }
      if (req.method === 'POST' && ui === '/issues') {
        const body = await readBody(req);
        if (body.action && body.id) {
          if (body.action === 'resolve') return json(res, 200, resolveIssue(body.id, body));
          if (body.action === 'reopen') return json(res, 200, reopenIssue(body.id, body.by));
          if (body.action === 'comment') return json(res, 200, commentIssue(body.id, body.comment, body.by));
          return json(res, 200, updateIssue(body.id, body));
        }
        return json(res, 201, createIssue(body));
      }
      if (req.method === 'POST' && ui === '/issues/respond') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'respond', payload: { issueId: body.issueId, redeploy: body.redeploy !== false }, priority: 1 });
        if (body.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, body.timeoutMs || 240000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      if (req.method === 'POST' && ui === '/issues/respond-auto') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'respond-auto', payload: {}, priority: 2 });
        if (body.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, body.timeoutMs || 600000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      if (req.method === 'GET' && ui.startsWith('/references/')) {
        const slug = decodeURIComponent(ui.slice('/references/'.length));
        const data = loadReferences(slug);
        return data ? json(res, 200, data) : json(res, 404, { error: 'references 없음' });
      }
      if (req.method === 'POST' && ui === '/revise') {
        const body = await readBody(req);
        const task = queue.enqueue({
          type: 'revise',
          payload: { slug: body.slug, instruction: body.instruction, pages: body.pages, redeploy: body.redeploy, provider: body.provider },
          priority: 3,
        });
        return json(res, 202, { task: task.id, status: task.status });
      }
      if (req.method === 'POST' && ui === '/revise-bulk') {
        const body = await readBody(req);
        const slugs = Array.isArray(body.slugs) ? body.slugs.filter(Boolean) : [];
        if (!slugs.length) return json(res, 400, { error: 'slugs 배열이 필요합니다' });
        if (!body.instruction || !String(body.instruction).trim()) return json(res, 400, { error: 'instruction 이 필요합니다' });
        const tasks = slugs.map((slug) =>
          queue.enqueue({
            type: 'revise',
            payload: { slug, instruction: body.instruction, pages: body.pages, redeploy: body.redeploy, provider: body.provider, model: body.model },
            priority: body.priority ?? 4,
            maxRetries: body.maxRetries ?? 1,
          })
        );
        return json(res, 202, { count: tasks.length, tasks: tasks.map((t) => ({ id: t.id, slug: t.payload.slug })) });
      }
      if (req.method === 'POST' && ui === '/references') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'references', payload: { slug: body.slug, urls: body.urls || [], summarize: body.summarize !== false } });
        return json(res, 202, { task: task.id, status: task.status });
      }
      if (req.method === 'POST' && ui === '/template-set') {
        const body = await readBody(req);
        const task = queue.enqueue({ type: 'template-set', payload: { slug: body.slug, template: body.template } });
        if (body.wait === false) return json(res, 202, { task: task.id });
        const done = await waitForTask(task.id, 30000);
        return json(res, done.status === 'done' ? 200 : 500, done);
      }
      if (req.method === 'POST' && ui === '/monitor/run') {
        const body = await readBody(req);
        const result = await runMonitorOnce(body?.slugs);
        broadcast();
        return json(res, 200, result);
      }
      if (req.method === 'POST' && ui === '/enqueue') {
        const body = await readBody(req);
        const tasks = (body.sites || []).map((s) =>
          queue.enqueue({
            type: 'pipeline',
            payload: { brief: s.brief || s, slug: s.slug, provider: s.provider || body.provider, skipDeploy: Boolean(body.skipDeploy) },
            priority: s.priority ?? 5,
          })
        );
        return json(res, 202, { count: tasks.length, tasks: tasks.map((t) => t.id) });
      }
      return json(res, 404, { error: 'not found' });
    }

    // health 는 인증 없이
    if (req.method === 'GET' && pathname === '/health') {
      return json(res, 200, healthPayload());
    }

    if (!authorized(req)) return json(res, 401, { error: 'unauthorized' });

    // 봇 설정은 공개 UI 프록시에 두지 않고 API 토큰 및 동일 출처를 확인한다.
    if (pathname === '/api/telegram') {
      const { origin, host } = req.headers;
      const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
      if ((!API_TOKEN && !local) || (origin && ![`http://${host}`, `https://${host}`].includes(origin))) {
        return json(res, 403, { error: '로컬 대시보드에서 설정하세요.' });
      }
      if (req.method === 'GET') return json(res, 200, telegramStatus());
      if (req.method === 'POST' && req.headers['content-type']?.startsWith('application/json')) {
        const body = await readBody(req);
        try {
          return json(res, 200, await configureTelegram(body));
        } catch (error) {
          return json(res, error.status || 500, { error: error.status === 400 ? error.message : '텔레그램 설정을 처리하지 못했습니다.' });
        }
      }
    }

    // ---- GET ----
    if (req.method === 'GET' && pathname === '/api/events') {
      return addSseClient(req, res);
    }
    if (req.method === 'GET' && pathname === '/api/queue') {
      return json(res, 200, { stats: queue.stats(), tasks: queue.list().slice(-100).reverse() });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/queue/')) {
      const id = pathname.split('/')[3];
      return json(res, 200, queue.get(id) || { error: 'not found' });
    }
    if (req.method === 'GET' && pathname === '/api/sites') {
      return json(res, 200, listSites());
    }
    if (req.method === 'GET' && pathname.startsWith('/api/sites/')) {
      const slug = decodeURIComponent(pathname.split('/')[3] || '');
      const site = getSite(slug);
      if (!site) return json(res, 404, { error: '사이트 없음' });
      return json(res, 200, { ...site, files: listBuiltFiles(slug) });
    }
    if (req.method === 'GET' && pathname === '/api/openrouter/models') {
      const models = await listModels();
      return json(res, 200, { count: models.length, models: models.slice(0, 200).map((m) => m.id) });
    }
    if (req.method === 'GET' && pathname === '/api/monitor') {
      return json(res, 200, loadMonitorState());
    }
    if (req.method === 'GET' && pathname === '/api/accounts') {
      return json(res, 200, { ...accountsSnapshot(), multiAccounts: accountSummaries() });
    }
    if (req.method === 'GET' && pathname === '/api/accounts/manage') {
      return json(res, 200, { accounts: accountSummaries(), providers: PROVIDER_CRED_FIELDS });
    }
    if (req.method === 'GET' && pathname === '/api/sheets/status') {
      return json(res, 200, await sheetStatus());
    }
    if (req.method === 'GET' && pathname === '/api/firstrefs') {
      return json(res, 200, firstRefsStatus());
    }
    if (req.method === 'GET' && pathname === '/api/settings') {
      return json(res, 200, getSettings());
    }
    // 대시보드가 토큰 모드에서 호출하는 스냅샷/헬스 별칭 (UI 프록시와 동일 응답)
    if (req.method === 'GET' && pathname === '/api/snapshot') {
      return json(res, 200, snapshot());
    }
    if (req.method === 'GET' && pathname === '/api/health') {
      return json(res, 200, healthPayload());
    }
    if (req.method === 'GET' && pathname.startsWith('/api/fingerprint/')) {
      const slug = decodeURIComponent(pathname.split('/')[3] || '');
      try { return json(res, 200, { slug, fingerprint: getSiteFingerprint(slug), fields: FINGERPRINT_FIELDS }); }
      catch (e) { return json(res, 404, { error: String(e.message || e) }); }
    }
    if (req.method === 'GET' && pathname === '/api/dolphin/status') {
      const ok = dolphinEnabled();
      let profiles = null, error = null;
      if (ok) { try { const r = await listProfiles({ limit: 20 }); profiles = (r?.data || []).map((p) => ({ id: p.id, name: p.name })); } catch (e) { error = String(e.message || e); } }
      return json(res, 200, { enabled: ok, profiles, error });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/design-qa/')) {
      const slug = decodeURIComponent(pathname.split('/')[3] || '');
      try {
        const site = getSite(slug);
        if (!site) return json(res, 404, { error: '사이트 없음' });
        return json(res, 200, { slug, lastDesignQa: site.lastDesignQa || null, history: site.designQa || [] });
      } catch (e) { return json(res, 500, { error: String(e.message || e) }); }
    }
    if (req.method === 'GET' && pathname.startsWith('/api/keywords/')) {
      const slug = decodeURIComponent(pathname.split('/')[3] || '');
      return json(res, 200, { ...getKeywords(slug), history: getRankHistory(slug).history });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/cards/')) {
      const parts = pathname.split('/').slice(3).map(decodeURIComponent);
      if (parts[1]) return json(res, 200, getCard(parts[0], parts[1]));
      return json(res, 200, listCards(parts[0]));
    }
    if (req.method === 'GET' && pathname === '/api/issues') {
      return json(res, 200, { stats: issueStats(), issues: listIssues({ status: url.searchParams.get('status') || undefined, slug: url.searchParams.get('slug') || undefined }) });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/issues/')) {
      const id = decodeURIComponent(pathname.split('/')[3] || '');
      const issue = getIssue(id);
      return issue ? json(res, 200, issue) : json(res, 404, { error: '이슈 없음' });
    }
    if (req.method === 'GET' && pathname === '/api/templates') {
      return json(res, 200, { templates: listTemplates() });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/templates/')) {
      const name = decodeURIComponent(pathname.split('/')[3] || '');
      const src = getTemplateSource(name);
      if (src == null) return json(res, 404, { error: '템플릿 없음' });
      return json(res, 200, { name, source: src });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/references/')) {
      const slug = decodeURIComponent(pathname.split('/')[3] || '');
      const data = loadReferences(slug);
      if (!data) return json(res, 404, { error: 'references 없음' });
      return json(res, 200, data);
    }

    // ---- POST ----
    if (req.method === 'POST' && pathname === '/api/pipeline') {
      const body = await readBody(req);
      if (!body.brief) return json(res, 400, { error: 'brief 가 필요합니다' });
      const task = queue.enqueue({
        type: 'pipeline',
        payload: {
          brief: body.brief,
          slug: body.slug,
          provider: body.provider,
          skipDeploy: Boolean(body.skipDeploy),
          deployOptions: body.deployOptions || {},
        },
        priority: body.priority ?? 3,
        maxRetries: body.maxRetries ?? 1,
      });
      if (body.wait === false) return json(res, 202, { task });
      const done = await waitForTask(task.id, body.timeoutMs || 180000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/plan') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'plan', payload: { brief: body.brief || body } });
      if (body.wait === false) return json(res, 202, { task });
      const done = await waitForTask(task.id);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/write') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'write', payload: { plan: body.plan || body } });
      if (body.wait === false) return json(res, 202, { task });
      const done = await waitForTask(task.id);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/build') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'build', payload: { slug: body.slug, baseUrl: body.baseUrl } });
      const done = await waitForTask(task.id);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/qa') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'qa', payload: { slug: body.slug } });
      const done = await waitForTask(task.id);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/deploy') {
      const body = await readBody(req);
      const task = queue.enqueue({
        type: 'deploy',
        payload: { slug: body.slug, provider: body.provider, options: body.options || {} },
      });
      if (body.wait === false) return json(res, 202, { task });
      const done = await waitForTask(task.id, body.timeoutMs || 180000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/deploy-all') {
      const body = await readBody(req);
      const task = queue.enqueue({
        type: 'deploy-all',
        payload: { provider: body.provider, slugs: body.slugs },
        priority: body.priority ?? 5,
      });
      if (body.wait === false) return json(res, 202, { task });
      const done = await waitForTask(task.id, body.timeoutMs || 600000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/bulk') {
      const body = await readBody(req);
      const sites = Array.isArray(body.sites) ? body.sites : [];
      if (!sites.length) return json(res, 400, { error: 'sites 배열이 필요합니다' });
      const tasks = sites.map((s, idx) =>
        queue.enqueue({
          type: 'pipeline',
          payload: {
            brief: s.brief || s,
            slug: s.slug,
            provider: s.provider || body.provider,
            skipDeploy: body.skipDeploy ?? s.skipDeploy ?? false,
            deployOptions: s.deployOptions || body.deployOptions || {},
          },
          priority: s.priority ?? body.priority ?? 5,
          maxRetries: body.maxRetries ?? 1,
        })
      );
      return json(res, 202, { count: tasks.length, tasks: tasks.map((t) => ({ id: t.id, slug: t.payload.slug })) });
    }

    if (req.method === 'POST' && pathname === '/api/register') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'register', payload: { slug: body.slug } });
      if (body.wait === false) return json(res, 202, { task });
      const done = await waitForTask(task.id, body.timeoutMs || 60000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/monitor/run') {
      const body = await readBody(req);
      const result = await runMonitorOnce(body.slugs);
      return json(res, 200, result);
    }

    if (req.method === 'POST' && pathname === '/api/templates') {
      const body = await readBody(req);
      const r = await createTemplate(body.name, body.html || null);
      return json(res, 201, r);
    }

    if (req.method === 'POST' && pathname === '/api/references') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'references', payload: { slug: body.slug, urls: body.urls || body.references || [], summarize: body.summarize !== false } });
      if (body.wait === false) return json(res, 202, { task });
      const done = await waitForTask(task.id, body.timeoutMs || 120000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/revise') {
      const body = await readBody(req);
      if (!body.slug) return json(res, 400, { error: 'slug 가 필요합니다' });
      if (!body.instruction) return json(res, 400, { error: 'instruction 이 필요합니다' });
      const task = queue.enqueue({
        type: 'revise',
        payload: { slug: body.slug, instruction: body.instruction, pages: body.pages, redeploy: body.redeploy, provider: body.provider, model: body.model },
        priority: body.priority ?? 3,
      });
      if (body.wait === false) return json(res, 202, { task });
      const done = await waitForTask(task.id, body.timeoutMs || 180000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }
    // 대량 본문 수정: { slugs: [...], instruction, pages?, redeploy?, provider? } → 사이트별 revise 작업 큐 등록
    if (req.method === 'POST' && pathname === '/api/revise-bulk') {
      const body = await readBody(req);
      const slugs = Array.isArray(body.slugs) ? body.slugs.filter(Boolean) : [];
      if (!slugs.length) return json(res, 400, { error: 'slugs 배열이 필요합니다' });
      if (!body.instruction || !String(body.instruction).trim()) return json(res, 400, { error: 'instruction 이 필요합니다' });
      const tasks = slugs.map((slug) =>
        queue.enqueue({
          type: 'revise',
          payload: { slug, instruction: body.instruction, pages: body.pages, redeploy: body.redeploy, provider: body.provider, model: body.model },
          priority: body.priority ?? 4,
          maxRetries: body.maxRetries ?? 1,
        })
      );
      return json(res, 202, { count: tasks.length, tasks: tasks.map((t) => ({ id: t.id, slug: t.payload.slug })) });
    }

    if (req.method === 'POST' && pathname === '/api/template-set') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'template-set', payload: { slug: body.slug, template: body.template } });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, 30000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/issues') {
      const body = await readBody(req);
      return json(res, 201, createIssue(body));
    }

    if (req.method === 'POST' && pathname === '/api/sheets/create') {
      const body = await readBody(req);
      return json(res, 201, await createSpreadsheet({ title: body?.title || 'Bulk Site Automation' }));
    }

    if (req.method === 'POST' && pathname === '/api/firstrefs/collect') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'firstrefs', payload: { sample: Number(body?.sample || 40), concurrency: Number(body?.concurrency || 6) }, priority: 4 });
      if (body?.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, 600000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/settings') {
      const body = await readBody(req);
      return json(res, 200, applySettings(body?.patch || body || {}));
    }

    if (req.method === 'POST' && pathname === '/api/settings/test') {
      const body = await readBody(req);
      return json(res, 200, await testSettings(body?.which || 'all'));
    }
    if (req.method === 'POST' && pathname === '/api/accounts/manage') {
      const body = await readBody(req);
      try {
        if (body.action === 'delete') return json(res, 200, deleteAccount(body.id));
        if (body.action === 'default') return json(res, 200, setDefaultAccount(body.id));
        if (body.action === 'assign' || body.action === 'set') return json(res, 200, assignSiteAccount(body.slug, body.accountId || ''));
        return json(res, 201, upsertAccount(body));
      } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
    }
    if (req.method === 'POST' && pathname === '/api/accounts/create') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'account-create', payload: { provider: body.provider, label: body.label, email: body.email, password: body.password, isDefault: Boolean(body.isDefault) }, priority: 1 });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, body.timeoutMs || 300000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }
    // ---- 업체(company) 관리 ----
    if (req.method === 'GET' && pathname === '/api/companies') {
      return json(res, 200, { companies: listCompanies() });
    }
    if (req.method === 'POST' && pathname === '/api/companies') {
      const body = await readBody(req);
      try {
        if (body.action === 'delete') return json(res, 200, deleteCompany(body.id));
        return json(res, 200, upsertCompany(body));
      } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
    }
    // ---- AI 대량 등록 계획 ----
    if (req.method === 'POST' && pathname === '/api/ai-bulk') {
      const body = await readBody(req);
      try {
        const plan = await planBulkByAI({ instruction: body.instruction, provider: body.provider, count: body.count, companyId: body.companyId, template: body.template });
        return json(res, 200, plan);
      } catch (e) { return json(res, 400, { error: String(e.message || e) }); }
    }
    if (req.method === 'GET' && pathname === '/api/email/status') {
      return json(res, 200, { provider: activeEmailProvider(), configured: emailConfigured() });
    }
    if (req.method === 'POST' && pathname === '/api/email/address') {
      const body = await readBody(req);
      try { return json(res, 201, await createAddress(body || {})); }
      catch (e) { return json(res, 500, { error: String(e.message || e), code: e.code }); }
    }
    if (req.method === 'POST' && pathname === '/api/email/messages') {
      const body = await readBody(req);
      try { return json(res, 200, { messages: await listMessages(body.address, body) }); }
      catch (e) { return json(res, 500, { error: String(e.message || e) }); }
    }
    if (req.method === 'POST' && pathname === '/api/email/wait') {
      const body = await readBody(req);
      try { return json(res, 200, await waitForVerification(body.address, body)); }
      catch (e) { return json(res, 500, { error: String(e.message || e) }); }
    }
    if (req.method === 'GET' && pathname === '/api/signup/status') {
      const { captchaProvider, captchaConfigured } = await import('./captcha.js');
      const { emailConfigured: ec, activeEmailProvider } = await import('./emailbox.js');
      return json(res, 200, { captcha: { provider: captchaProvider(), configured: captchaConfigured() }, email: { provider: activeEmailProvider(), configured: ec() } });
    }
    if (req.method === 'GET' && pathname.startsWith('/api/naver/check/')) {
      const slug = decodeURIComponent(pathname.split('/')[4] || '');
      try { return json(res, 200, await checkNaverConsole(slug)); }
      catch (e) { return json(res, 500, { error: String(e.message || e) }); }
    }
    if (req.method === 'POST' && pathname === '/api/naver/register') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'naver-console', payload: { slug: body.slug, submitSitemap: body.submitSitemap !== false, requestIndexing: body.requestIndexing !== false }, priority: 1 });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, body.timeoutMs || 360000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }
    if (req.method === 'POST' && pathname === '/api/signup') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'signup', payload: { provider: body.provider, email: body.email, password: body.password }, priority: 1 });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, body.timeoutMs || 300000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }
    if (req.method === 'POST' && pathname === '/api/fingerprint') {
      const body = await readBody(req);
      if (body.action === 'regenerate' && body.slug) return json(res, 200, { slug: body.slug, fingerprint: regenerateFingerprint(body.slug) });
      return json(res, 200, { fingerprint: generateFingerprint() });
    }
    if (req.method === 'POST' && pathname === '/api/design-qa') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'designqa', payload: { slug: body.slug, url: body.url, createIssues: body.createIssues !== false }, priority: 2 });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, body.timeoutMs || 180000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }
    if (req.method === 'POST' && pathname === '/api/verify') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'preview', payload: { slug: body.slug, action: 'verify', createIssues: body.createIssues !== false }, priority: 2 });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, body.timeoutMs || 180000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }
    if (req.method === 'POST' && pathname === '/api/inspect') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'inspect', payload: { slug: body.slug, createIssues: body.createIssues !== false }, priority: 2 });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, body.timeoutMs || 240000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/keywords') {
      const body = await readBody(req);
      if (body.action === 'set') return json(res, 200, setKeywords(body.slug, body.keywords));
      const task = queue.enqueue({ type: 'keywords', payload: { slug: body.slug, action: body.action || 'get', keywords: body.keywords, keyword: body.keyword } });
      const done = await waitForTask(task.id, 30000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/rankcheck') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'rankcheck', payload: { slug: body.slug, engine: body.engine, maxRank: body.maxRank } });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, 120000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/cards') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'cards', payload: body });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, 180000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/issues/respond') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'respond', payload: { issueId: body.issueId, redeploy: body.redeploy !== false }, priority: 1 });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, body.timeoutMs || 240000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname === '/api/issues/respond-auto') {
      const body = await readBody(req);
      const task = queue.enqueue({ type: 'respond-auto', payload: {}, priority: 2 });
      if (body.wait === false) return json(res, 202, { task: task.id });
      const done = await waitForTask(task.id, body.timeoutMs || 600000);
      return json(res, done.status === 'done' ? 200 : 500, done);
    }

    if (req.method === 'POST' && pathname.startsWith('/api/issues/')) {
      const id = decodeURIComponent(pathname.split('/')[3] || '');
      const body = await readBody(req);
      if (body.action === 'resolve') return json(res, 200, resolveIssue(id, body));
      if (body.action === 'reopen') return json(res, 200, reopenIssue(id, body.by));
      if (body.action === 'comment') return json(res, 200, commentIssue(id, body.comment, body.by));
      return json(res, 200, updateIssue(id, body));
    }

    return json(res, 404, { error: 'not found', path: pathname });
  } catch (e) {
    log.error('server error', { error: String(e.stack || e) });
    return json(res, e.status || 500, { error: String(e.message || e), code: e.code });
  }
});

server.listen(PORT, HOST, () => {
  log.info(`오케스트레이터 서버 시작: http://${HOST}:${PORT}`);
  startMonitor();
  console.log(`\n▶ Bulk Site Automation API: http://localhost:${PORT}`);
  console.log(`  대시보드: http://localhost:${PORT}/`);
  console.log(`  health  : http://localhost:${PORT}/health`);
  console.log(`  SSE     : http://localhost:${PORT}/api/events?token=<API_TOKEN>`);
  console.log(`  인증    : Authorization: Bearer <API_TOKEN>\n`);
});
