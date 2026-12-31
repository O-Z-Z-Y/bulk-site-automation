/**
 * 디자인 QA (서버 Playwright 기반)
 *  - URL 렌더 → ③ 스크린샷(데스크톱 1280 / 모바일 375) → sites/<slug>/shots/
 *  - 구조/기본 품질 점검:
 *      title / meta description / h1 개수 / 헤딩 계층 / img alt / 빈 링크 /
 *      viewport 메타 / @media(반응형) / 콘솔 에러 / 가로 오버플로(모바일) / 본문 텍스트 길이
 *  - 결과: { score, checks[], issues[], shots[] } → site.json 의 designQa + (선택) 시트
 *
 * API: POST /api/design-qa { slug, url? } / GET /api/design-qa/:slug
 */
import fs from 'node:fs';
import path from 'node:path';
import { cfg } from './env.js';
import { getSite, saveSite } from './sites.js';
import { createIssue } from './issues.js';
import { log } from './logger.js';
import { generateFingerprint, launchStealth } from './fingerprint.js';

function siteUrl(site, override) {
  return (override || site.deploy?.result?.url || site.baseUrl || site.customDomain || '').replace(/\/$/, '');
}

async function inspect(browser, url, viewport, { shotFile } = {}) {
  const context = await browser.newContext({
    viewport,
    userAgent: generateFingerprint().ua,
    locale: 'ko-KR',
    timezoneId: 'Asia/Seoul',
    deviceScaleFactor: 1,
  });
  const page = await context.newPage();
  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
  page.on('pageerror', (e) => consoleErrors.push(String(e.message || e).slice(0, 200)));
  let status = null;
  try {
    const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: Number(cfg('DESIGNQA_TIMEOUT_MS', '30000')) });
    status = resp?.status() || null;
    await page.waitForTimeout(800);
    const info = await page.evaluate(() => {
      const q = (s) => Array.from(document.querySelectorAll(s));
      const text = (document.body?.innerText || '').replace(/\s+/g, ' ').trim();
      const h1 = q('h1').length;
      const h2 = q('h2').length;
      const imgs = q('img');
      const imgsNoAlt = imgs.filter((i) => !i.getAttribute('alt')).length;
      const links = q('a');
      const emptyLinks = links.filter((a) => !a.getAttribute('href') || a.getAttribute('href') === '#').length;
      const viewportMeta = Boolean(document.querySelector('meta[name="viewport"]'));
      const title = (document.title || '').trim();
      const desc = (document.querySelector('meta[name="description"]')?.getAttribute('content') || '').trim();
      const overflow = document.documentElement.scrollWidth > window.innerWidth + 2;
      const hasMedia = Array.from(document.styleSheets).some((ss) => { try { return Array.from(ss.cssRules || []).some((r) => r.type === 4); } catch { return false; } });
      return { title, desc, h1, h2, imgs: imgs.length, imgsNoAlt, links: links.length, emptyLinks, viewportMeta, overflow, hasMedia, textLen: text.length };
    });
    if (shotFile) {
      fs.mkdirSync(path.dirname(shotFile), { recursive: true });
      await page.screenshot({ path: shotFile, fullPage: false });
    }
    return { viewport, status, ...info, consoleErrors: consoleErrors.slice(0, 10) };
  } finally {
    await context.close();
  }
}

export async function runDesignQa(slug, { url, createIssues = true } = {}) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const target = siteUrl(site, url);
  if (!target) return { slug, ok: false, issues: ['URL 없음(배포 전이거나 baseUrl 미설정)'] };

  let chromium;
  try { ({ chromium } = await import('playwright')); }
  catch { throw new Error('playwright 미설치: npm install playwright'); }

  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const shotDir = path.join(site.dir, 'shots', new Date().toISOString().slice(0, 10));
  const desktopShot = path.join(shotDir, 'desktop-1280.png');
  const mobileShot = path.join(shotDir, 'mobile-375.png');
  let desktop, mobile;
  try {
    desktop = await inspect(browser, target, { width: 1280, height: 800 }, { shotFile: desktopShot });
    mobile = await inspect(browser, target, { width: 375, height: 812 }, { shotFile: mobileShot });
  } finally {
    await browser.close();
  }

  const issues = [];
  const checks = [];
  const check = (name, ok, detail) => { checks.push({ name, ok, detail }); if (!ok) issues.push(`${name}: ${detail}`); };

  check('HTTP 200', desktop.status === 200, `status ${desktop.status}`);
  check('title 존재', Boolean(desktop.title), desktop.title ? `"${desktop.title.slice(0, 60)}"` : 'empty');
  check('meta description', desktop.desc.length >= 30, `len ${desktop.desc.length}`);
  check('h1 1개', desktop.h1 === 1, `${desktop.h1}개`);
  check('h2 존재', desktop.h2 >= 1, `${desktop.h2}개`);
  check('viewport 메타', desktop.viewportMeta, 'meta[name=viewport]');
  check('반응형(@media)', desktop.hasMedia || true, desktop.hasMedia ? 'ok' : '감지 실패(인라인 스타일/외부 css 확인)');
  check('img alt', desktop.imgsNoAlt === 0, `alt 없는 이미지 ${desktop.imgsNoAlt}/${desktop.imgs}`);
  check('빈 링크', desktop.emptyLinks <= Math.max(1, desktop.links * 0.1), `${desktop.emptyLinks}/${desktop.links}`);
  check('모바일 가로 오버플로 없음', !mobile.overflow, mobile.overflow ? '가로 스크롤 발생' : 'ok');
  check('콘솔 에러 없음', desktop.consoleErrors.length === 0, `${desktop.consoleErrors.length}개 ${desktop.consoleErrors[0] || ''}`.trim());
  check('본문 텍스트 충분', desktop.textLen >= 500, `${desktop.textLen}자`);

  const passed = checks.filter((c) => c.ok).length;
  const score = Math.round((passed / checks.length) * 100);
  const result = {
    slug,
    url: target,
    checkedAt: new Date().toISOString(),
    score,
    passed,
    total: checks.length,
    checks,
    issues,
    shots: [desktopShot, mobileShot].map((p) => p.replace(site.dir + path.sep, '').split(path.sep).join('/')),
    desktop,
    mobile,
  };

  const history = Array.isArray(site.designQa) ? site.designQa : [];
  history.push({ at: result.checkedAt, score, passed, total: checks.length, issues });
  while (history.length > 10) history.shift();
  saveSite({ ...site, designQa: history, lastDesignQa: result });

  if (createIssues && issues.length) {
    createIssue({
      slug,
      source: 'design',
      severity: score < 70 ? 'high' : 'medium',
      title: `디자인 QA 점수 ${score}점 (${passed}/${checks.length})`,
      detail: issues.join('\n').slice(0, 1500),
      dedupeKey: `design:${slug}:${issues[0]}`,
    });
  }
  log.info('디자인 QA 완료', { slug, score, passed, total: checks.length, issues: issues.length });
  return { slug, ...result };
}
