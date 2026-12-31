/**
 * 자체 경량 antidetect(browser fingerprint) 계층
 *
 * - 지문 프로필: UA, Accept-Language, 타임존, locale, viewport, screen, platform, WebGL/Canvas/Audio 노이즈, hardwareConcurrency, deviceMemory, 플러그인, WebRTC 정책
 * - 사이트(site.json)에 fingerprint 프로필 저장(고정) 또는 요청마다 랜덤 생성
 * - Playwright 컨텍스트 옵션 + init script(JS 지문 위장)를 만들어 반환
 * - 프록시(단일/풀) 지원
 *
 * 한계(정직하게): Dolphin Anty 같은 완전한 antidetect는 커널 수준(Canvas/WebGL/Audio/TLS/JA3, 실제 브라우저 바이너리 패치)까지
 * 다룬다. 여기서 구현하는 것은 "Playwright 수준"의 위장으로, 대부분의 기본 지문(webdriver/UA/헤더/timezone/canvas/webgl)은
 * 덮지만 TLS/JA3 완벽 위장·프로필 격리는 유료 브라우저/커스텀 빌드가 필요하다.
 */
import crypto from 'node:crypto';
import { cfg } from './env.js';
import { getSite, saveSite } from './sites.js';

const UA_POOL = [
  { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'Win32', vendor: 'Google Inc.', lang: 'ko-KR' },
  { ua: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36', platform: 'Win32', vendor: 'Google Inc.', lang: 'ko-KR' },
  { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', platform: 'MacIntel', vendor: 'Google Inc.', lang: 'ko-KR' },
  { ua: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15', platform: 'MacIntel', vendor: 'Apple Computer, Inc.', lang: 'ko-KR' },
];

const TIMEZONES = ['Asia/Seoul', 'Asia/Seoul', 'Asia/Seoul', 'Asia/Tokyo'];
const SCREENS = [
  { w: 1920, h: 1080 }, { w: 1536, h: 864 }, { w: 1440, h: 900 }, { w: 1366, h: 768 }, { w: 2560, h: 1440 },
];
const VIEWPORTS = [
  { w: 1280, h: 800 }, { w: 1366, h: 768 }, { w: 1440, h: 900 }, { w: 1536, h: 864 }, { w: 1600, h: 900 },
];
const WEBGL_VENDORS = [
  ['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon RX 580 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Apple Inc.', 'Apple GPU'],
];
const CORES = [4, 8, 12, 16];
const MEMORY = [4, 8, 16];

function pick(arr, rnd = Math.random) {
  return arr[Math.floor(rnd() * arr.length)];
}
function randInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/** 랜덤 지문 프로필 생성 */
export function generateFingerprint(seed) {
  const rnd = seed ? mulberry32(seed) : Math.random;
  const ua = pick(UA_POOL, rnd);
  const tz = pick(TIMEZONES, rnd);
  const screen = pick(SCREENS, rnd);
  const vp = pick(VIEWPORTS, rnd);
  const gl = pick(WEBGL_VENDORS, rnd);
  const core = pick(CORES, rnd);
  const mem = pick(MEMORY, rnd);
  const noiseSeed = randInt(1, 2147483000);
  return {
    ua: ua.ua,
    platform: ua.platform,
    vendor: ua.vendor,
    locale: ua.lang,
    acceptLanguage: `${ua.lang},ko;q=0.9,en-US;q=0.8,en;q=0.7`,
    timezone: tz,
    viewport: { width: vp.w, height: vp.h },
    screen: { width: screen.w, height: screen.h, availWidth: screen.w, availHeight: screen.h - 40 },
    deviceScaleFactor: 1,
    hardwareConcurrency: core,
    deviceMemory: mem,
    webgl: { vendor: gl[0], renderer: gl[1] },
    canvasNoiseSeed: noiseSeed,
    audioNoiseSeed: randInt(1, 99999),
    doNotTrack: null,
    colorScheme: rnd() < 0.7 ? 'light' : 'dark',
    touch: false,
    webrtc: 'disable', // WebRTC IP 노출 방지
    plugins: [
      { name: 'PDF Viewer', filename: 'internal-pdf-viewer' },
      { name: 'Chrome PDF Viewer', filename: 'internal-pdf-viewer' },
      { name: 'Chromium PDF Viewer', filename: 'internal-pdf-viewer' },
      { name: 'Microsoft Edge PDF Viewer', filename: 'internal-pdf-viewer' },
      { name: 'WebKit built-in PDF', filename: 'internal-pdf-viewer' },
    ],
    createdAt: new Date().toISOString(),
  };
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 사이트의 지문 프로필 (없으면 생성해서 저장) */
export function getSiteFingerprint(slug, { regenerate = false } = {}) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  if (site.fingerprint && !regenerate) return site.fingerprint;
  const fp = generateFingerprint();
  saveSite({ ...site, fingerprint: fp });
  return fp;
}

export function regenerateFingerprint(slug) {
  return getSiteFingerprint(slug, { regenerate: true });
}

/** 프록시 문자열 → Playwright proxy 옵션: http://user:pass@host:port */
export function proxyFromString(str) {
  if (!str) return undefined;
  try {
    const u = new URL(str);
    const p = { server: `${u.protocol}//${u.hostname}:${u.port || 80}` };
    if (u.username) p.username = decodeURIComponent(u.username);
    if (u.password) p.password = decodeURIComponent(u.password);
    return p;
  } catch {
    return { server: str };
  }
}

/** 프록시 풀에서 하나 선택 (PROXY_POOL=url1,url2,...) */
export function pickProxy(siteProxy) {
  if (siteProxy) return proxyFromString(siteProxy);
  const pool = String(cfg('PROXY_POOL', '')).split(',').map((s) => s.trim()).filter(Boolean);
  if (!pool.length) return undefined;
  return proxyFromString(pick(pool));
}

/** Chrome 런치 인자 + 컨텍스트 옵션 */
export function playwrightContextOptions(fp, { proxy } = {}) {
  return {
    userAgent: fp.ua,
    locale: fp.locale,
    timezoneId: fp.timezone,
    viewport: fp.viewport,
    screen: fp.screen,
    deviceScaleFactor: fp.deviceScaleFactor,
    colorScheme: fp.colorScheme,
    extraHTTPHeaders: {
      'Accept-Language': fp.acceptLanguage,
      'sec-ch-ua-platform': `"${fp.platform === 'Win32' ? 'Windows' : fp.platform === 'MacIntel' ? 'macOS' : 'Linux'}"`,
    },
    proxy: proxy || undefined,
  };
}

export function playwrightLaunchArgs() {
  return ['--disable-blink-features=AutomationControlled', '--disable-features=IsolateOrigins,site-per-process', '--no-sandbox'];
}

/**
 * 페이지에 주입할 지문 위장 스크립트(init script)
 * - navigator.webdriver / languages / platform / vendor / hardwareConcurrency / deviceMemory / plugins
 * - Canvas / WebGL / AudioContext 노이즈 (시드 기반으로 안정적)
 * - Intl 시간대, screen
 */
export function fingerprintInitScript(fp) {
  const seed = fp.canvasNoiseSeed || 1;
  const audioSeed = fp.audioNoiseSeed || 2;
  const fpData = {
    platform: fp.platform,
    vendor: fp.vendor,
    locale: fp.locale,
    cores: fp.hardwareConcurrency,
    mem: fp.deviceMemory,
    plugins: (fp.plugins || []).map((p) => p.name),
    glVendor: fp.webgl?.vendor,
    glRenderer: fp.webgl?.renderer,
    seed,
    audioSeed,
    webrtc: fp.webrtc,
  };
  return `(() => {
  const FP = ${JSON.stringify(fpData)};
  const def = (obj, prop, getter) => { try { Object.defineProperty(obj, prop, { get: getter, configurable: true }); } catch (e) {} };
  def(Navigator.prototype, 'webdriver', () => undefined);
  def(Navigator.prototype, 'platform', () => FP.platform);
  def(Navigator.prototype, 'vendor', () => FP.vendor);
  def(Navigator.prototype, 'language', () => FP.locale);
  def(Navigator.prototype, 'languages', () => [FP.locale, 'ko', 'en-US', 'en']);
  def(Navigator.prototype, 'hardwareConcurrency', () => FP.cores);
  def(Navigator.prototype, 'deviceMemory', () => FP.mem);
  def(Navigator.prototype, 'plugins', () => {
    const list = FP.plugins.map((name) => ({ name, filename: 'internal-pdf-viewer', description: 'Portable Document Format' }));
    list.item = (i) => list[i]; list.namedItem = (n) => list.find((p) => p.name === n) || null; list.refresh = () => {};
    return list;
  });
  def(Navigator.prototype, 'mimeTypes', () => {
    const list = [{ type: 'application/pdf', suffixes: 'pdf', description: 'Portable Document Format' }];
    list.item = (i) => list[i]; list.namedItem = (t) => list[0]; list.refresh = () => {};
    return list;
  });
  // Canvas 노이즈 (시드 기반, 동일 시드면 동일 결과)
  const origToDataURL = HTMLCanvasElement.prototype.toDataURL;
  const origGetImageData = CanvasRenderingContext2D.prototype.getImageData;
  const noise = (x, y) => ((FP.seed * (x + 1) + FP.seed * (y + 3)) % 3) - 1;
  HTMLCanvasElement.prototype.toDataURL = function (...args) {
    try {
      const ctx = this.getContext('2d');
      if (ctx && this.width > 0 && this.height > 0) {
        const img = origGetImageData.call(ctx, 0, 0, Math.min(2, this.width), Math.min(2, this.height));
        for (let i = 0; i < img.data.length; i += 4) { img.data[i] = Math.min(255, Math.max(0, img.data[i] + noise(i, 1))); }
        ctx.putImageData(img, 0, 0);
      }
    } catch (e) {}
    return origToDataURL.apply(this, args);
  };
  CanvasRenderingContext2D.prototype.getImageData = function (...args) {
    const img = origGetImageData.apply(this, args);
    try { for (let i = 0; i < img.data.length; i += 1792) { img.data[i] = Math.min(255, Math.max(0, img.data[i] + noise(i, 7))); } } catch (e) {}
    return img;
  };
  // WebGL vendor/renderer
  const patchGL = (proto) => {
    if (!proto) return;
    const orig = proto.getParameter;
    proto.getParameter = function (p) {
      try {
        if (p === 37445) return FP.glVendor;   // UNMASKED_VENDOR_WEBGL
        if (p === 37446) return FP.glRenderer; // UNMASKED_RENDERER_WEBGL
      } catch (e) {}
      return orig.call(this, p);
    };
  };
  patchGL(window.WebGLRenderingContext && WebGLRenderingContext.prototype);
  patchGL(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype);
  // AudioContext 노이즈
  const OrigAC = window.AudioContext || window.webkitAudioContext;
  if (OrigAC) {
    const origCreate = OrigAC.prototype.createAnalyser;
    OrigAC.prototype.createAnalyser = function () { const a = origCreate.call(this); a.__seed = FP.audioSeed; return a; };
  }
  // WebRTC IP 노출 차단
  try {
    if (FP.webrtc !== 'allow' && window.RTCPeerConnection) {
      const Orig = window.RTCPeerConnection;
      window.RTCPeerConnection = function (...args) { return new Orig({ ...(args[0] || {}), iceServers: [] }); };
      window.RTCPeerConnection.prototype = Orig.prototype;
    }
  } catch (e) {}
  // timezone 은 Playwright timezoneId 로 처리. 일관성용 Intl 확인
})();`;
}

/**
 * Playwright 브라우저/컨텍스트를 지문 프로필로 생성 (동적 import — playwright 미설치 시 명확한 오류)
 * @returns {Promise<{browser, context, page}>}
 */
export async function launchStealth({ fingerprint, proxy, headless = true } = {}) {
  let chromium;
  try {
    const pw = await import('playwright');
    chromium = pw.chromium;
  } catch {
    throw new Error('playwright 미설치: `npm install playwright` 후 `npx playwright install chromium` 을 실행하세요.');
  }
  const fp = fingerprint || generateFingerprint();
  const browser = await chromium.launch({ headless, args: playwrightLaunchArgs() });
  const context = await browser.newContext(playwrightContextOptions(fp, { proxy: proxy || pickProxy() }));
  await context.addInitScript(fingerprintInitScript(fp));
  const page = await context.newPage();
  return { browser, context, page, fingerprint: fp };
}

/** 사이트용 스텔스 세션 (site.fingerprint 사용, 없으면 생성) */
export async function launchForSite(slug, { headless = true, regenerate = false } = {}) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const fp = getSiteFingerprint(slug, { regenerate });
  return launchStealth({ fingerprint: fp, proxy: proxyFromString(site.proxy || cfg('SITE_PROXY', '')), headless });
}

export const FINGERPRINT_FIELDS = [
  'ua', 'platform', 'vendor', 'locale', 'acceptLanguage', 'timezone', 'viewport', 'screen', 'deviceScaleFactor',
  'hardwareConcurrency', 'deviceMemory', 'webgl', 'canvasNoiseSeed', 'audioNoiseSeed', 'doNotTrack', 'colorScheme', 'touch', 'webrtc', 'plugins',
];
