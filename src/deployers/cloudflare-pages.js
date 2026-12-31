/**
 * Cloudflare Pages 배포 — Wrangler CLI 기반 (공식 Direct Upload 경로)
 *
 * 배경: Cloudflare Pages 의 REST `/pages/projects/{p}/upload` 엔드포인트가 405/스펙 변경으로
 *       동작하지 않는다(2026-12-31 확인: 405 method_not_allowed, deployments POST 는 manifest 요구).
 *       Cloudflare 공식 문서도 Direct Upload 는 `wrangler pages deploy <dir> --project-name=<p>` 를 권장.
 *
 * 사용: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID 환경변수 + wrangler 패키지(node_modules/.bin/wrangler)
 *      프로젝트가 없으면 먼저 REST 로 생성(POST /accounts/{a}/pages/projects) 한다.
 */
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { cfg, requireEnv, ROOT } from '../env.js';
import { log } from '../logger.js';
import { wranglerState } from './status.js';

const CF_BASE = 'https://api.cloudflare.com/client/v4';
const WRANGLER_BIN = path.join(ROOT, 'node_modules', '.bin', process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler');

async function cfFetch(route, init = {}, creds) {
  const token = creds?.CLOUDFLARE_API_TOKEN || cfg('CLOUDFLARE_API_TOKEN');
  const acct = creds?.CLOUDFLARE_ACCOUNT_ID || cfg('CLOUDFLARE_ACCOUNT_ID');
  if (!token || !acct) { const e = new Error('CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID 미설정'); e.code = 'MISSING_ENV'; throw e; }
  const res = await fetch(`${CF_BASE}${route}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok || data.success === false) {
    const msg = (data.errors || []).map((e) => `${e.code}:${e.message}`).join('; ') || text.slice(0, 400);
    const err = new Error(`Cloudflare API ${res.status}: ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data.result;
}

async function ensureProject(projectName, productionBranch = 'main', creds) {
  const accountId = creds?.CLOUDFLARE_ACCOUNT_ID || cfg('CLOUDFLARE_ACCOUNT_ID');
  try {
    return await cfFetch(`/accounts/${accountId}/pages/projects/${encodeURIComponent(projectName)}`, {}, creds);
  } catch (e) {
    if (e.status !== 404 && !/8000007|not found|does not exist/i.test(String(e.message))) throw e;
  }
  log.info('Cloudflare Pages 프로젝트 생성', { projectName });
  return cfFetch(`/accounts/${accountId}/pages/projects`, {
    method: 'POST',
    body: JSON.stringify({ name: projectName, production_branch: productionBranch }),
  }, creds);
}

function runWrangler(args, { timeoutMs = 300000, creds = null } = {}) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      CLOUDFLARE_API_TOKEN: creds?.CLOUDFLARE_API_TOKEN || cfg('CLOUDFLARE_API_TOKEN'),
      CLOUDFLARE_ACCOUNT_ID: creds?.CLOUDFLARE_ACCOUNT_ID || cfg('CLOUDFLARE_ACCOUNT_ID'),
      CI: '1',
    };
    execFile(WRANGLER_BIN, args, { env, cwd: ROOT, timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        const e = new Error(`wrangler 실패: ${String(stderr || stdout || err.message).slice(-600)}`);
        e.stderr = stderr;
        e.stdout = stdout;
        return reject(e);
      }
      resolve({ stdout: String(stdout), stderr: String(stderr) });
    });
  });
}

/**
 * Cloudflare Pages 배포 (wrangler pages deploy)
 */
export async function deployCloudflarePages({ slug, distDir, projectName, branch = 'main', commitMessage, credentials }) {
  const creds = credentials || null;
  const token = creds?.CLOUDFLARE_API_TOKEN || cfg('CLOUDFLARE_API_TOKEN');
  const acct = creds?.CLOUDFLARE_ACCOUNT_ID || cfg('CLOUDFLARE_ACCOUNT_ID');
  if (!token || !acct) { const e = new Error('CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID 미설정'); e.code = 'MISSING_ENV'; throw e; }
  if (!fs.existsSync(distDir)) throw new Error(`빌드 결과 없음: ${distDir}`);
  if (!fs.existsSync(WRANGLER_BIN)) throw new Error('wrangler 미설치: `npm install wrangler` 필요');

  const project = projectName || slug;
  const projectInfo = await ensureProject(project, branch, creds);
  const projectSubdomain = projectInfo?.subdomain || `${project}.pages.dev`;

  const args = [
    'pages', 'deploy', distDir,
    '--project-name', project,
    '--branch', branch,
    '--commit-dirty=true',
  ];
  if (commitMessage) args.push('--commit-message', commitMessage);

  log.info('Cloudflare Pages 배포 시작 (wrangler)', { slug, project, distDir });
  const { stdout, stderr } = await runWrangler(args, { creds });
  const out = `${stdout}\n${stderr}`;

  // 출력에서 배포 URL 추출: "Take a peek over at https://xxxx.seoul-plumbing.pages.dev"
  const m = out.match(/https:\/\/[a-z0-9-]+\.([a-z0-9-]+)\.pages\.dev/i);
  const productionUrl = `https://${projectSubdomain}`;
  const deployUrl = m ? m[0] : productionUrl;

  return {
    provider: 'cloudflare-pages',
    project,
    deploymentId: null,
    state: wranglerState(out),
    url: productionUrl,
    deployUrl,
    files: undefined,
    log: out.slice(-800),
  };
}
