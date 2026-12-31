/**
 * 홈페이지 검증 (배포 전) / 검수 (배포 후)
 *
 *  - 배포 전: 빌드된 dist/ 를 로컬 정적 서버로 띄워(임시 포트) Playwright(designqa) 검증
 *      → 디자인 QA(스크린샷/구조) + 미리보기 URL(/preview/<slug>/) 제공
 *  - 배포 후: 공개 URL 로 designqa + monitor 를 실행 (검수)
 *
 *  모듈:
 *   startPreview(slug)        → { slug, port, url, distDir }  (dist 를 serve)
 *   stopPreview(slug)
 *   verifyBeforeDeploy(slug)  → { ok, score, checks, issues, shots, previewUrl }  (배포 전 검증)
 *   inspectAfterDeploy(slug)  → { ok, designQa, monitor }                          (배포 후 검수)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { getSite, saveSite } from './sites.js';
import { buildSite } from './builder.js';
import { runDesignQa } from './designqa.js';
import { runMonitorOnce } from './monitor.js';
import { createIssue } from './issues.js';
import { log } from './logger.js';

const servers = new Map(); // slug -> { server, port }
const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.xml': 'application/xml; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
};

function serveDir(webRoot) {
  return http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      let p = decodeURIComponent(url.pathname);
      if (p.endsWith('/')) p += 'index.html';
      const target = path.join(webRoot, p);
      if (!target.startsWith(webRoot)) { res.writeHead(403); return res.end('forbidden'); }
      let file = target;
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
        // 디렉토리면 index.html, 없으면 /index.html (SPA fallback) 또는 404
        if (fs.existsSync(target) && fs.statSync(target).isDirectory()) file = path.join(target, 'index.html');
        else file = path.join(webRoot, '404.html');
      }
      if (!fs.existsSync(file)) { res.writeHead(404); return res.end('not found'); }
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    } catch (e) {
      res.writeHead(500); res.end(String(e));
    }
  });
}

/** dist/ 를 로컬 포트로 서빙 (미리보기) */
export async function startPreview(slug) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const distDir = path.join(site.dir, 'dist');
  if (!fs.existsSync(distDir)) await buildSite(slug, { baseUrl: site.baseUrl });
  if (servers.has(slug)) return servers.get(slug);

  const server = serveDir(distDir);
  await new Promise((resolve) => server.listen(0, '0.0.0.0', resolve));
  const port = server.address().port;
  // 미리보기 서버는 같은 컨테이너에서 Playwright도 접근하므로 127.0.0.1 로 실행.
  // 호스트(다른 PC)에서 보고 싶으면 호스트 포트 매핑(-p) 또는 PREVIEW_PUBLIC_HOST 로 외부 URL 을 안내.
  const publicHost = process.env.PREVIEW_PUBLIC_HOST || '';
  const entry = { slug, port, url: `http://127.0.0.1:${port}`, publicUrl: publicHost ? `http://${publicHost}:${port}` : '', distDir, server };
  servers.set(slug, entry);
  log.info('미리보기 서버 시작', { slug, port });
  return entry;
}

export function stopPreview(slug) {
  const entry = servers.get(slug);
  if (!entry) return false;
  try { entry.server?.close?.(); } catch { /* ignore */ }
  servers.delete(slug);
  return true;
}

export function listPreviews() {
  return [...servers.values()].map((e) => ({ slug: e.slug, port: e.port, url: e.url }));
}

/**
 * 배포 전 검증
 *  - 빌드 → 로컬 미리보기 서빙 → Playwright(designqa) 검증 → 통과 판정
 *  - 결과를 site.preDeployVerify 에 저장. error 이슈가 있으면 ok=false
 */
export async function verifyBeforeDeploy(slug, { createIssues = false } = {}) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  // 최신 상태로 빌드
  await buildSite(slug, { baseUrl: site.baseUrl });
  const entry = await startPreview(slug);
  const previewUrl = entry.url;
  let result;
  try {
    result = await runDesignQa(slug, { url: previewUrl, createIssues: false });
  } catch (e) {
    return { slug, ok: false, error: String(e.message || e), previewUrl };
  }
  const errors = (result.checks || []).filter((c) => !c.ok && /HTTP 200|title|h1|viewport/.test(c.name));
  const ok = Boolean(result && result.score >= 70 && errors.length === 0);
  const verify = {
    ok,
    at: new Date().toISOString(),
    score: result.score,
    passed: result.passed,
    total: result.total,
    issues: result.issues || [],
    shots: result.shots || [],
    previewUrl,
  };
  saveSite({ ...getSite(slug), preDeployVerify: verify, preDeployOk: ok });
  if (createIssues && !ok) {
    createIssue({
      slug, source: 'qa', severity: 'medium',
      title: `배포 전 검증 실패: ${result.score}점 (${(result.issues || [])[0] || ''})`.slice(0, 150),
      detail: (result.issues || []).join('\n').slice(0, 1000),
      dedupeKey: `predeploy:${slug}:${(result.issues || [])[0] || 'fail'}`,
    });
  }
  log.info('배포 전 검증', { slug, ok, score: result.score, previewUrl });
  return { slug, ...verify, designQa: result };
}

/**
 * 배포 후 검수: 공개 URL 로 디자인 QA + 모니터링
 */
export async function inspectAfterDeploy(slug, { createIssues = true } = {}) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const url = site.deploy?.result?.url || site.baseUrl || '';
  if (!url) return { slug, ok: false, error: '배포 URL 없음' };
  const designQa = await runDesignQa(slug, { url, createIssues });
  const monitor = await runMonitorOnce([slug]);
  const inspect = {
    ok: Boolean(monitor.ok >= 1 && designQa.score >= 70),
    at: new Date().toISOString(),
    url,
    score: designQa.score,
    passed: designQa.passed,
    total: designQa.total,
    issues: designQa.issues || [],
    monitor: { checked: monitor.checked, ok: monitor.ok },
  };
  saveSite({ ...getSite(slug), postDeployInspect: inspect });
  return { slug, ...inspect, designQa, monitor };
}
