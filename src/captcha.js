/**
 * 캡차 솔버 어댑터 (CapSolver 주력, 2Captcha 폴백)
 *
 * - CapSolver: POST https://api.capsolver.com/createTask / getTaskResult
 *     지원: reCAPTCHA v2/v3(Enterprise 포함), Cloudflare Turnstile, hCaptcha, FunCaptcha, 이미지
 * - 2Captcha:  POST https://2captcha.com/in.php / res.php (폴백)
 *
 * 환경변수:
 *   CAPTCHA_PROVIDER=capsolver|2captcha|anticaptcha  (기본 capsolver)
 *   CAPSOLVER_API_KEY=...
 *   TWOCAPTCHA_API_KEY=...
 *   ANTICAPTCHA_API_KEY=...
 *
 * 사용:
 *   const token = await solveRecaptcha({ siteKey, pageUrl, type: 'reCAPTCHAEnterprise' })
 *   const token = await solveTurnstile({ siteKey, pageUrl })
 *   const token = await solveCaptcha({ type, siteKey, pageUrl })   // 통합
 */
import { cfg } from './env.js';
import { log } from './logger.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function captchaProvider() {
  return String(cfg('CAPTCHA_PROVIDER', 'capsolver')).toLowerCase();
}
export function captchaConfigured() {
  const p = captchaProvider();
  if (p === 'capsolver') return Boolean(cfg('CAPSOLVER_API_KEY'));
  if (p === '2captcha') return Boolean(cfg('TWOCAPTCHA_API_KEY'));
  if (p === 'anticaptcha') return Boolean(cfg('ANTICAPTCHA_API_KEY'));
  return false;
}
function solverKey(p) {
  if (p === 'capsolver') return cfg('CAPSOLVER_API_KEY');
  if (p === '2captcha') return cfg('TWOCAPTCHA_API_KEY');
  if (p === 'anticaptcha') return cfg('ANTICAPTCHA_API_KEY');
  return '';
}

// ---------- CapSolver ----------
async function capSolverCreate(task) {
  const res = await fetch('https://api.capsolver.com/createTask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientKey: cfg('CAPSOLVER_API_KEY'), task }),
  });
  const data = await res.json();
  if (data.errorId) throw new Error(`CapSolver createTask: ${data.errorCode} ${data.errorDescription || ''}`);
  return data.taskId;
}
async function capSolverResult(taskId, timeoutMs = 180000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    await sleep(2000);
    const res = await fetch('https://api.capsolver.com/getTaskResult', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientKey: cfg('CAPSOLVER_API_KEY'), taskId }),
    });
    const data = await res.json();
    if (data.errorId) throw new Error(`CapSolver getTaskResult: ${data.errorCode} ${data.errorDescription || ''}`);
    if (data.status === 'ready') return data.solution?.gRecaptchaResponse || data.solution?.token || data.solution || null;
    if (data.status === 'failed') throw new Error('CapSolver: task failed');
  }
  throw new Error('CapSolver: timeout');
}

function capSolverTask({ type, siteKey, pageUrl, minScore, action, proxy }) {
  const base = { websiteURL: pageUrl };
  if (type === 'recaptcha_v2') return { type: 'ReCaptchaV2TaskProxyless', ...base, websiteKey: siteKey };
  if (type === 'recaptcha_v3') return { type: 'ReCaptchaV3TaskProxyless', ...base, websiteKey: siteKey, pageAction: action || 'submit', minScore: minScore || 0.7 };
  if (type === 'recaptcha_enterprise') return { type: 'ReCaptchaV3EnterpriseTaskProxyless', ...base, websiteKey: siteKey, pageAction: action || 'signup', minScore: minScore || 0.7 };
  if (type === 'turnstile') return { type: 'AntiTurnstileTaskProxyLess', ...base, websiteKey: siteKey, metadata: {} };
  if (type === 'hcaptcha') return { type: 'HCaptchaTaskProxyless', ...base, websiteKey: siteKey };
  throw new Error(`CapSolver: 지원하지 않는 유형 ${type}`);
}

async function solveCapsolver(type, { siteKey, pageUrl, minScore, action }) {
  if (!cfg('CAPSOLVER_API_KEY')) throw new Error('CAPSOLVER_API_KEY 미설정');
  const task = capSolverTask({ type, siteKey, pageUrl, minScore, action });
  const taskId = await capSolverCreate(task);
  log.info('CapSolver 작업 생성', { type, taskId: String(taskId).slice(0, 8) });
  return capSolverResult(taskId);
}

// ---------- 2Captcha (폴백) ----------
async function solve2Captcha(type, { siteKey, pageUrl, minScore, action }) {
  if (!cfg('TWOCAPTCHA_API_KEY')) throw new Error('TWOCAPTCHA_API_KEY 미설정');
  const method = type === 'turnstile' ? 'turnstile' : type === 'hcaptcha' ? 'hcaptcha' : 'userrecaptcha';
  const params = { key: cfg('TWOCAPTCHA_API_KEY'), method, googlekey: siteKey, pageurl: pageUrl, json: 1 };
  if (type === 'recaptcha_v3' || type === 'recaptcha_enterprise') {
    params.version = 'v3';
    params.action = action || 'signup';
    params.min_score = String(minScore || 0.5);
  }
  const inRes = await fetch('https://2captcha.com/in.php?' + new URLSearchParams(params));
  const inData = await inRes.json();
  if (inData.status !== 1) throw new Error(`2Captcha in.php: ${inData.request}`);
  const id = inData.request;
  const started = Date.now();
  while (Date.now() - started < 240000) {
    await sleep(5000);
    const out = await (await fetch(`https://2captcha.com/res.php?key=${encodeURIComponent(cfg('TWOCAPTCHA_API_KEY'))}&action=get&id=${id}&json=1`)).json();
    if (out.status === 1) return out.request;
    if (out.request !== 'CAPCHA_NOT_READY') throw new Error(`2Captcha res.php: ${out.request}`);
  }
  throw new Error('2Captcha: timeout');
}

/**
 * 통합 캡차 해결
 * @param {{type: 'recaptcha_v2'|'recaptcha_v3'|'recaptcha_enterprise'|'turnstile'|'hcaptcha', siteKey: string, pageUrl: string, minScore?: number, action?: string}} opts
 */
export async function solveCaptcha(opts) {
  const p = captchaProvider();
  if (!p) throw new Error('CAPTCHA_PROVIDER 미설정');
  if (!solverKey(p)) throw new Error(`${p} 키 미설정 — .env 의 CAPSOLVER_API_KEY/TWOCAPTCHA_API_KEY 확인`);
  try {
    if (p === 'capsolver') return await solveCapsolver(opts.type, opts);
    if (p === '2captcha') return await solve2Captcha(opts.type, opts);
    throw new Error(`${p} 어댑터 미구현`);
  } catch (e) {
    // 폴백: capsolver 실패 시 2captcha 키가 있으면 시도
    if (p === 'capsolver' && cfg('TWOCAPTCHA_API_KEY')) {
      log.warn('CapSolver 실패 → 2Captcha 폴백', { error: String(e.message || e).slice(0, 120) });
      return solve2Captcha(opts.type, opts);
    }
    throw e;
  }
}

export const solveRecaptcha = (o) => solveCaptcha({ ...o, type: o.type || 'recaptcha_v2' });
export const solveTurnstile = (o) => solveCaptcha({ ...o, type: 'turnstile' });
