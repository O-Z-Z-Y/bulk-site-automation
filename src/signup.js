/**
 * 회원가입 자동화 (가상이메일 + 캡차솔버 + Playwright)
 *
 * 목표: 가상이메일 발급 → Netlify/Cloudflare 가입 폼 입력 → 캡차 해결 → 인증 메일 → 계정 생성
 *
 * 지원:
 *   netlify  : https://app.netlify.com/signup/email  (email + password) — reCAPTCHA Enterprise(WAF/reCAPTCHA)
 *   cloudflare: https://dash.cloudflare.com/sign-up  (Cloudflare Turnstile 보호 — 자동화 사실상 어려움)
 *
 * 환경변수:
 *   SIGNUP_PASSWORD   (가입에 쓸 비밀번호, 없으면 랜덤 생성)
 *   EMAIL_PROVIDER / MAILSAC_API_KEY  (src/emailbox.js)
 *   CAPTCHA_PROVIDER / CAPSOLVER_API_KEY / TWOCAPTCHA_API_KEY  (src/captcha.js)
 *
 * 반환: { ok, provider, email, password, verified, inboxRef, detail }
 */
import crypto from 'node:crypto';
import { cfg } from './env.js';
import { log } from './logger.js';
import { createAddress, waitForVerification } from './emailbox.js';
import { solveCaptcha, captchaConfigured } from './captcha.js';

function genPassword() {
  return cfg('SIGNUP_PASSWORD') || 'Bsa' + crypto.randomBytes(6).toString('hex') + '!9A';
}

async function launch() {
  let chromium;
  try { ({ chromium } = await import('playwright')); }
  catch { throw new Error('playwright 미설치'); }
  const browser = await chromium.launch({ headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled'] });
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'en-US', timezoneId: 'America/New_York' });
  const page = await context.newPage();
  return { browser, context, page };
}

/** 페이지에서 reCAPTCHA sitekey 추출 (iframe k= 파라미터 또는 data-sitekey) */
async function findRecaptchaSiteKey(page) {
  return page.evaluate(() => {
    const ifr = document.querySelector('iframe[src*="recaptcha"]');
    if (ifr) { const m = (ifr.src.match(/[?&]k=([^&]+)/) || [])[1]; if (m) return decodeURIComponent(m); }
    const el = document.querySelector('[data-sitekey]');
    if (el) return el.getAttribute('data-sitekey');
    if (window.___grecaptcha_cfg) { try { const c = window.___grecaptcha_cfg.clients; const k = Object.keys(c)[0]; const cl = c[k]; for (const x of Object.values(cl)) { if (x && x.sitekey) return x.sitekey; } } catch {} }
    return null;
  });
}
async function findTurnstileSiteKey(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-sitekey]');
    return el ? el.getAttribute('data-sitekey') : null;
  });
}

/** reCAPTCHA 토큰을 페이지 폼에 주입 */
async function injectRecaptchaToken(page, token) {
  await page.evaluate((t) => {
    // Netlify reCAPTCHA(v3 invisible)는 id="g-recaptcha-response-100000" 처럼 접미사가 붙은 textarea로 토큰을 읽는다.
    const set = (el) => { try { el.style.display = 'block'; el.value = t; el.setAttribute('data-injected', '1'); } catch {} };
    document.querySelectorAll('textarea[id^="g-recaptcha-response"], textarea[name="g-recaptcha-response"]').forEach(set);
    // 위젯이 없으면 하나 만들어 이름/ID 최대한 호환
    if (!document.querySelector('textarea[id^="g-recaptcha-response"]')) {
      const x = document.createElement('textarea'); x.id = 'g-recaptcha-response'; x.name = 'g-recaptcha-response'; x.style.display = 'none'; document.body.appendChild(x); set(x);
    }
    // reCAPTCHA JS 내부 응답 캐시도 덮어쓰기(있으면)
    try { if (window.___grecaptcha_cfg) { const c = window.___grecaptcha_cfg.clients; for (const k in c) { const cl = c[k]; for (const key in cl) { const v = cl[key]; if (v && typeof v === 'object' && 'getResponse' in v) { try { v.getResponse = () => t; } catch {} } } } } } catch {}
  }, token);
}

/**
 * Netlify 이메일 가입
 */
export async function signupNetlify({ email, password } = {}) {
  const { browser, page } = await launch();
  try {
    const addr = email || (await createAddress()).address;
    const pw = password || genPassword();
    log.info('Netlify 가입 시작', { email: addr });
    await page.goto('https://app.netlify.com/signup/email', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(2000);
    await page.fill('input[type=email]', addr);
    await page.fill('input[type=password]', pw);

    // reCAPTCHA 감지 → solve
    const siteKey = await findRecaptchaSiteKey(page);
    let captchaSolved = false;
    if (siteKey) {
      if (!captchaConfigured()) throw new Error('reCAPTCHA 감지됐는데 CAPTCHA_PROVIDER/키가 없습니다');
      const token = await solveCaptcha({ type: 'recaptcha_enterprise', siteKey, pageUrl: page.url(), action: 'signup', minScore: 0.7 });
      await injectRecaptchaToken(page, token);
      captchaSolved = true;
      log.info('reCAPTCHA 토큰 주입 완료', { len: String(token).length });
    } else {
      log.warn('reCAPTCHA sitekey 미감지 (reCAPTCHA 없이 제출 시도)');
    }

    await page.getByRole('button', { name: /^sign up$/i }).first().click();
    await page.waitForTimeout(8000);
    const after = await page.evaluate(() => ({
      url: location.href.slice(0, 120),
      text: (document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 400),
      alerts: Array.from(document.querySelectorAll('[role=alert], [class*=error], [class*=Error], [data-testid*=error]'))
        .map((e) => (e.textContent || '').trim()).filter(Boolean).slice(0, 4),
    }));
    // 성공 판정: 인증 화면/대시보드로 이동했는지 (같은 /signup/email 페이지에 머문 'Sign up' 문구는 제외)
    const moved = !/app\.netlify\.com\/signup\/email/i.test(after.url) || !/Sign up with email/i.test(after.text);
    const okSignup = moved && /verify|check your email|confirm|welcome|dashboard|app\.netlify\.com\/[a-z]{2,}/i.test(after.url + ' ' + after.text);

    // 인증 메일 대기
    let verify = null;
    if (okSignup) verify = await waitForVerification(addr, { timeout: 90 });
    return { ok: okSignup, provider: 'netlify', email: addr, password: pw, captchaSolved, verify, detail: after, errorText: after.alerts?.[0] || null };
  } finally {
    await browser.close().catch(() => {});
  }
}

/**
 * Cloudflare 대시보드 가입 (Turnstile 보호 — 자동화 성공률 낮음)
 */
export async function signupCloudflare({ email, password } = {}) {
  const { browser, page } = await launch();
  try {
    const addr = email || (await createAddress()).address;
    const pw = password || genPassword();
    await page.goto('https://dash.cloudflare.com/sign-up', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForTimeout(3000);
    const blocked = /just a moment|challenge/i.test(await page.title());
    if (blocked) {
      // Cloudflare 챌린지(Turnstile/Managed Challenge) → 토큰이 있어도 우회 어려움
      const siteKey = await findTurnstileSiteKey(page);
      if (!siteKey || !captchaConfigured()) return { ok: false, provider: 'cloudflare', email: addr, detail: 'Cloudflare challenge(Just a moment...) 차단 — Turnstile 자동화 불가/한계' };
      const token = await solveCaptcha({ type: 'turnstile', siteKey, pageUrl: page.url() });
      await page.evaluate((t) => { document.querySelectorAll('input[name="cf-turnstile-response"]').forEach((i) => (i.value = t)); }, token);
      await page.waitForTimeout(3000);
    }
    const inputs = await page.evaluate(() => Array.from(document.querySelectorAll('input')).map((i) => `${i.type}:${i.name || i.id || ''}`).slice(0, 10));
    return { ok: false, provider: 'cloudflare', email: addr, detail: { note: 'Cloudflare 대시보드 가입은 Managed Challenge로 자동화가 막힘', inputs } };
  } finally {
    await browser.close().catch(() => {});
  }
}

export async function signup(provider, opts = {}) {
  if (provider === 'netlify') return signupNetlify(opts);
  if (provider === 'cloudflare') return signupCloudflare(opts);
  throw new Error(`지원하지 않는 가입처: ${provider} (netlify|cloudflare)`);
}
