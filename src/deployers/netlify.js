/**
 * Netlify 배포 (REST API + digests 파일 업로드)
 *  - 사이트 없으면 생성 (POST /api/v1/sites, name=<slug>)
 *  - dist/ 파일 sha1 계산 → POST /api/v1/sites/{id}/deploys {files: {path: sha1}, draft:false}
 *  - required 목록에 대해 POST /api/v1/deploys/{deployId}/files/{path} 로 업로드
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cfg, requireEnv } from '../env.js';
import { log } from '../logger.js';

const NETLIFY_BASE = 'https://api.netlify.com/api/v1';

function authHeaders(extra = {}, creds = null) {
  const token = creds?.NETLIFY_AUTH_TOKEN || cfg('NETLIFY_AUTH_TOKEN');
  if (!token) { const e = new Error('NETLIFY_AUTH_TOKEN 미설정'); e.code = 'MISSING_ENV'; throw e; }
  return {
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

async function netlifyFetch(route, init = {}, creds = null) {
  const res = await fetch(`${NETLIFY_BASE}${route}`, {
    ...init,
    headers: { ...authHeaders({}, creds), ...(init.headers || {}) },
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    const err = new Error(`Netlify API ${res.status}: ${data?.message || text.slice(0, 500)}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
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

/** 사이트 이름으로 검색, 없으면 생성 */
async function ensureSite(name, { customDomain, siteId, creds = null } = {}) {
  if (siteId) {
    return netlifyFetch(`/sites/${siteId}`, {}, creds);
  }
  // 기존 사이트 조회 (이름이 정확히 일치하는 것)
  try {
    const list = await netlifyFetch(`/sites?name=${encodeURIComponent(name)}`, {}, creds);
    const found = (Array.isArray(list) ? list : []).find((s) => s.name === name);
    if (found) return found;
  } catch {
    /* 목록 조회 실패 시 생성을 시도 */
  }

  const teamId = creds?.NETLIFY_TEAM_ID || cfg('NETLIFY_TEAM_ID');
  const body = { name };
  if (teamId) body.account_slug = teamId;
  if (customDomain) body.custom_domain = customDomain;

  log.info('Netlify 사이트 생성', { name });
  try {
    return await netlifyFetch(`/sites`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }, creds);
  } catch (e) {
    // 이미 이름이 존재하면 다시 조회
    if (e.status === 422) {
      const list = await netlifyFetch(`/sites?name=${encodeURIComponent(name)}`, {}, creds);
      const found = (Array.isArray(list) ? list : []).find((s) => s.name === name);
      if (found) return found;
    }
    throw e;
  }
}

export async function deployNetlify({ slug, distDir, siteName, siteId, customDomain, deployMessage, credentials }) {
  const creds = credentials || null;
  requireEnv(['NETLIFY_AUTH_TOKEN'], 'Netlify');
  if (!fs.existsSync(distDir)) throw new Error(`빌드 결과 없음: ${distDir}`);
  const name = siteName || slug;

  const site = await ensureSite(name, { customDomain, siteId, creds });

  // 새 사이트는 팀/계정 SSO 로그인 요구가 기본으로 켜져 공개 401 이 난다 → 배포 전 자동 해제
  if (site.sso_login || site.account_sso_login) {
    try {
      await netlifyFetch(`/sites/${site.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sso_login: false, account_sso_login: false }),
      }, creds);
      log.info('Netlify SSO 로그인 요구 해제', { site: site.id, name: site.name });
    } catch (e) {
      log.warn('Netlify SSO 해제 실패(공개 접근 시 수동 확인 필요)', { error: String(e.message || e) });
    }
  }

  const files = walk(distDir);
  const digests = {};
  const byHash = new Map();
  for (const f of files) {
    const buf = fs.readFileSync(f.full);
    const sha = crypto.createHash('sha1').update(buf).digest('hex');
    digests[f.rel] = sha;
    byHash.set(sha, { ...f, buf });
  }

  // 배포 생성(파일 해시 매니페스트 전달)
  const deploy = await netlifyFetch(`/sites/${site.id}/deploys`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      files: digests,
      draft: false,
      async: true,
      title: deployMessage || `deploy ${slug} ${new Date().toISOString()}`,
    }),
  }, creds);

  // 업로드 필요한 파일 목록
  const required = Array.isArray(deploy.required) ? deploy.required : [];
  // required 가 비어 있으면(이미 전부 업로드된 경우) 업로드할 파일 없음 → 잘못된 422 방지
  const toUpload = required.length ? required : [];
  const uploaded = [];

  for (const sha of toUpload) {
    const entry = byHash.get(sha);
    if (!entry) continue;
    const res = await fetch(
      `${NETLIFY_BASE}/deploys/${deploy.id}/files/${encodeURIComponent(entry.rel)}`,
      {
        method: 'PUT',
        headers: authHeaders({ 'Content-Type': 'application/octet-stream' }, creds),
        body: entry.buf,
      }
    );
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`Netlify upload failed (${res.status}) ${entry.rel}: ${text.slice(0, 400)}`);
    }
    uploaded.push(entry.rel);
  }

  // 배포 완료 대기(최대 60초)
  let finalDeploy = deploy;
  const started = Date.now();
  while (finalDeploy.state !== 'ready' && Date.now() - started < 60000) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const d = await netlifyFetch(`/deploys/${deploy.id}`, {}, creds);
      finalDeploy = d;
      if (d.state === 'error') break;
    } catch {
      break;
    }
  }

  return {
    provider: 'netlify',
    siteId: site.id,
    name: site.name,
    deployId: deploy.id,
    state: finalDeploy.state || 'unknown',
    url: finalDeploy.ssl_url || finalDeploy.url || site.ssl_url || site.url,
    uploaded: uploaded.length,
    files: files.length,
  };
}
