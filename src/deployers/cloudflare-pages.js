/**
 * Cloudflare Pages 직접 배포 (Git 없이 Wrangler 없이 REST API 사용)
 * 흐름:
 *  1) 프로젝트 존재 확인 / 없으면 생성 (Direct Upload)
 *  2) dist/ 파일을 각각 sha256 해시 → 업로드 필요한 파일만 /pages/projects/{p}/upload
 *  3) /pages/projects/{p}/deployments 로 manifest + branch + commit 메시지 전달 → deployment 생성
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cfg, requireEnv } from '../env.js';
import { log } from '../logger.js';

const CF_BASE = 'https://api.cloudflare.com/client/v4';

function headers() {
  requireEnv(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'], 'Cloudflare Pages');
  return {
    Authorization: `Bearer ${cfg('CLOUDFLARE_API_TOKEN')}`,
  };
}

async function cfFetch(route, init = {}) {
  const res = await fetch(`${CF_BASE}${route}`, {
    ...init,
    headers: { ...headers(), ...(init.headers || {}) },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok || data.success === false) {
    const msg = (data.errors || []).map((e) => `${e.code}:${e.message}`).join('; ') || text.slice(0, 500);
    const err = new Error(`Cloudflare API ${res.status}: ${msg}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data.result;
}

async function ensureProject(projectName, productionBranch = 'main') {
  const accountId = cfg('CLOUDFLARE_ACCOUNT_ID');
  try {
    return await cfFetch(`/accounts/${accountId}/pages/projects/${encodeURIComponent(projectName)}`);
  } catch (e) {
    if (e.status !== 404 && !/8000007|not found|does not exist/i.test(String(e.message))) throw e;
  }
  log.info('Cloudflare Pages 프로젝트 생성', { projectName });
  return cfFetch(`/accounts/${accountId}/pages/projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: projectName,
      production_branch: productionBranch,
    }),
  });
}

function walk(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, base));
    else out.push({ full, rel: '/' + path.relative(base, full).split(path.sep).join('/') });
  }
  return out;
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

export async function deployCloudflarePages({ slug, distDir, projectName, branch = 'main', commitMessage }) {
  requireEnv(['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'], 'Cloudflare Pages');
  if (!fs.existsSync(distDir)) throw new Error(`빌드 결과 없음: ${distDir}`);
  const accountId = cfg('CLOUDFLARE_ACCOUNT_ID');
  const project = projectName || slug;

  await ensureProject(project);

  const files = walk(distDir);
  // 1) 업로드할 파일 결정: manifest(hash -> content-type)
  const manifest = {};
  const uploads = [];
  for (const f of files) {
    const buf = fs.readFileSync(f.full);
    const hash = sha256(buf);
    const ct = contentType(f.rel);
    manifest[f.rel] = { hash, content_type: ct };
    uploads.push({ ...f, hash, buf, ct });
  }

  // 2) 업로드 (Pages Direct Upload: multipart form, field name "file", filename = "/path")
  //    개별 파일 업로드 방식: POST /pages/projects/{p}/upload
  for (const u of uploads) {
    const form = new FormData();
    form.append('file', new Blob([u.buf], { type: u.ct }), u.rel);
    const token = cfg('CLOUDFLARE_API_TOKEN');
    const res = await fetch(
      `${CF_BASE}/accounts/${accountId}/pages/projects/${encodeURIComponent(project)}/upload`,
      { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form }
    );
    if (!res.ok) {
      const text = await res.text();
      // 이미 존재하는 해시는 409 등이 올 수 있으나 실패로 간주
      throw new Error(`Cloudflare upload failed (${res.status}) ${u.rel}: ${text.slice(0, 400)}`);
    }
  }

  // 3) 배포 생성
  const deployment = await cfFetch(
    `/accounts/${accountId}/pages/projects/${encodeURIComponent(project)}/deployments`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        branch,
        commit_dirty: true,
        commit_message: commitMessage || `deploy ${slug} ${new Date().toISOString()}`,
        manifest,
      }),
    }
  );

  const url = deployment?.url || `https://${project}.pages.dev`;
  return {
    provider: 'cloudflare-pages',
    project,
    deploymentId: deployment?.id,
    url,
    aliases: deployment?.aliases || [],
    files: files.length,
  };
}

function contentType(rel) {
  const ext = path.extname(rel).toLowerCase();
  return (
    {
      '.html': 'text/html; charset=utf-8',
      '.htm': 'text/html; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
      '.xml': 'application/xml; charset=utf-8',
      '.txt': 'text/plain; charset=utf-8',
      '.svg': 'image/svg+xml',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.webp': 'image/webp',
      '.gif': 'image/gif',
      '.ico': 'image/x-icon',
      '.woff2': 'font/woff2',
    }[ext] || 'application/octet-stream'
  );
}
