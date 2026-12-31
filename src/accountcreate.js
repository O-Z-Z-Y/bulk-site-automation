/**
 * 배포 계정 자동 생성 (가입 → 인증 → API 토큰 발급 → 계정 저장)
 *
 * 흐름:
 *  1) 가상이메일 발급 (emailbox: testmail/mailsac 등)
 *  2) 가입 페이지 자동 입력 + 캡차(CapSolver) → 인증 메일 → 인증 링크 클릭
 *  3) 로그인 상태에서 API 토큰 페이지 진입 → 토큰 생성 → 값 추출
 *  4) accounts.js 에 계정 저장 (multi account)
 *
 * 지원: netlify (reCAPTCHA Enterprise + testmail), cloudflare-pages (Turnstile — 자동화 난이도 높음)
 *
 * 주의: Netlify/Cloudflare 가입은 봇 차단(reCAPTCHA Enterprise / Turnstile)이 있고,
 *       헤드리스 Playwright에서는 통과가 어렵다. 실제 로그인된 브라우저(Aside 등)가 더 안정적.
 *       이 모듈은 '가능한 경로'를 자동화하며, 실패 시 명확한 사유와 함께 수동 절차를 반환한다.
 */
import crypto from 'node:crypto';
import { cfg } from './env.js';
import { log } from './logger.js';
import { createAddress, waitForVerification } from './emailbox.js';
import { solveCaptcha, captchaConfigured } from './captcha.js';
import { upsertAccount } from './accounts.js';
import { signupNetlify, signupCloudflare } from './signup.js';

function genPassword() {
  return cfg('SIGNUP_PASSWORD') || 'Bsa' + crypto.randomBytes(6).toString('hex') + '!9A';
}

async function browserLaunch() {
  const { chromium } = await import('playwright');
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'America/New_York' });
  const page = await context.newPage();
  return { browser, context, page };
}

/** Netlify 로그인 상태에서 Personal access token 생성 */
async function createNetlifyToken(page, { email, password }) {
  await page.goto('https://app.netlify.com/user/applications/personal', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(2500);
  // 로그인 안 돼 있으면 로그인
  if (/login/i.test(page.url()) || (await page.locator('input[type=email]').count())) {
    await page.fill('input[type=email]', email).catch(() => {});
    await page.fill('input[type=password]', password).catch(() => {});
    await page.getByRole('button', { name: /log in|sign in/i }).first().click().catch(() => {});
    await page.waitForTimeout(6000);
  }
  // New access token 폼
  const newBtn = page.getByRole('link', { name: /new access token/i }).or(page.getByRole('button', { name: /new access token/i }));
  if (await newBtn.count()) { await newBtn.first().click(); await page.waitForTimeout(2000); }
  const desc = page.locator('input[name*=description], input[placeholder*=escription], #description').first();
  if (await desc.count()) await desc.fill(`bulk-site-automation ${new Date().toISOString().slice(0, 10)}`);
  const gen = page.getByRole('button', { name: /generate token/i }).first();
  if (await gen.count()) { await gen.click(); await page.waitForTimeout(4000); }
  // 토큰 값은 한 번만 표시 — 페이지에서 토큰 패턴 추출
  const body = await page.evaluate(() => document.body.innerText);
  const m = body.match(/\b([A-Za-z0-9_-]{40,})\b/);
  const token = m ? m[1] : null;
  return { token, url: page.url(), text: body.slice(0, 400) };
}

/** Cloudflare 대시보드에서 API 토큰 생성 (Pages: Edit) */
async function createCloudflareToken(page, { email, password }) {
  await page.goto('https://dash.cloudflare.com/profile/api-tokens', { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForTimeout(3000);
  if (/login/i.test(page.url())) {
    return { token: null, blocked: true, text: 'Cloudflare 로그인 필요 (가입 직후 로그인 상태 아님)' };
  }
  if (/just a moment|challenge/i.test(await page.title())) {
    return { token: null, blocked: true, text: 'Cloudflare challenge 차단' };
  }
  const createBtn = page.getByRole('button', { name: /create token/i }).or(page.getByRole('link', { name: /create token/i }));
  if (await createBtn.count()) { await createBtn.first().click(); await page.waitForTimeout(2000); }
  const body = await page.evaluate(() => document.body.innerText);
  return { token: null, blocked: true, text: 'Cloudflare 토큰은 수동 발급 필요 (폼 복잡/챌린지) — ' + body.slice(0, 120) };
}

/**
 * 배포 계정 자동 생성
 * @param {{ provider: 'netlify'|'cloudflare-pages', label?: string, email?: string, password?: string, isDefault?: boolean }} opts
 */
export async function createDeployAccount({ provider, label, email, password, isDefault = false } = {}) {
  if (!['netlify', 'cloudflare-pages'].includes(provider)) throw new Error('지원: netlify | cloudflare-pages');
  const addr = email || (await createAddress()).address;
  const pw = password || genPassword();
  log.info('배포 계정 자동 생성 시작', { provider, email: addr });

  // 1) 가입
  let signupResult;
  if (provider === 'netlify') signupResult = await signupNetlify({ email: addr, password: pw });
  else signupResult = await signupCloudflare({ email: addr, password: pw });

  // 2) 토큰 발급
  let tokenResult = { token: null };
  if (signupResult.ok) {
    try {
      const { browser, page } = await browserLaunch();
      try {
        tokenResult = provider === 'netlify' ? await createNetlifyToken(page, { email: addr, password: pw }) : await createCloudflareToken(page, { email: addr, password: pw });
      } finally {
        await browser.close().catch(() => {});
      }
    } catch (e) {
      tokenResult = { token: null, error: String(e.message || e) };
    }
  }

  // 3) 계정 저장 (토큰이 있으면 등록, 없으면 가입 정보만 기록)
  let saved = null;
  if (signupResult.ok && tokenResult.token) {
    const credentials = provider === 'netlify'
      ? { NETLIFY_AUTH_TOKEN: tokenResult.token, NETLIFY_TEAM_ID: '' }
      : { CLOUDFLARE_API_TOKEN: tokenResult.token, CLOUDFLARE_ACCOUNT_ID: '' };
    saved = upsertAccount({ provider, label: label || `${provider} 자동계정`, credentials, isDefault });
  }

  return {
    provider,
    email: addr,
    password: pw,
    signup: { ok: signupResult.ok, captchaSolved: signupResult.captchaSolved, detail: signupResult.detail, errorText: signupResult.errorText },
    token: tokenResult.token ? { issued: true, masked: tokenResult.token.slice(0, 4) + '…' + tokenResult.token.slice(-4) } : { issued: false, blocked: tokenResult.blocked || false, note: tokenResult.text || tokenResult.error || '토큰 미발급' },
    saved: saved ? { id: saved.id, label: saved.label } : null,
  };
}
