import { randomBytes } from 'node:crypto';
import { cfg } from './env.js';
import { log } from './logger.js';
import { saveTelegramSettings } from './settings.js';
import { deploymentStatus } from './deployers/status.js';

function settings() {
  return {
    token: cfg('TELEGRAM_BOT_TOKEN'), chatId: cfg('TELEGRAM_CHAT_ID'),
    enabled: cfg('TELEGRAM_ENABLED') === 'true',
    issues: cfg('TELEGRAM_NOTIFY_ISSUES') !== 'false',
    deploys: cfg('TELEGRAM_NOTIFY_DEPLOYS') !== 'false',
  };
}

export function telegramStatus() {
  const { token, chatId, ...flags } = settings();
  return { ...flags, hasToken: Boolean(token), paired: Boolean(chatId) };
}

function problem(message) {
  return Object.assign(new Error(message), { status: 400 });
}

// Telegram URLs include the bot token. Only surface fixed messages, never a raw fetch error.
async function call(token, method, body = {}) {
  let response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal: AbortSignal.timeout(7000), redirect: 'error',
    });
  } catch {
    throw problem('텔레그램에 연결하지 못했습니다. 네트워크를 확인하세요.');
  }
  const data = await response.json().catch(() => null);
  if (response.ok && data?.ok) return data.result;
  const messages = {
    400: '개인 채팅 ID와 봇 대화 시작 여부를 확인하세요.',
    401: '봇 토큰을 확인하세요.', 404: '봇 토큰을 확인하세요.',
    403: '텔레그램에서 봇 차단을 해제하고 대화를 시작하세요.',
    409: '다른 서비스에서 사용 중인 봇입니다. 전용 봇 또는 개인 채팅 ID를 사용하세요.',
    429: '요청이 많습니다. 잠시 후 다시 시도하세요.',
  };
  const error = problem(messages[response.status] || '텔레그램 요청에 실패했습니다.');
  if (response.status === 429) error.retry = Number(data?.parameters?.retry_after) || 2;
  throw error;
}

function send({token, chatId}, text) {
  return call(token, 'sendMessage', { chat_id: chatId, text, link_preview_options: { is_disabled: true } });
}

// Explicit dashboard actions only. Never select an arbitrary last sender as the recipient.
let pairing;
export async function configureTelegram(body) {
  const config = settings();
  const token = String(body.token || config.token).trim();
  if (body.action === 'disconnect') {
    pairing = null;
    saveTelegramSettings({ ...config, token: '', chatId: '', enabled: false });
  } else if (body.action === 'save') {
    const chatId = String(body.chatId || (token === config.token ? config.chatId : '')).trim();
    if (token && !/^\d+:[a-zA-Z0-9_-]+$/.test(token)) throw problem('BotFather에서 발급한 봇 토큰을 확인하세요.');
    if (chatId && !/^[1-9]\d{0,15}$/.test(chatId)) throw problem('개인 채팅 ID는 양의 정수입니다.');
    if (body.enabled && (!token || !chatId)) throw problem('봇과 개인 채팅을 먼저 연결하세요.');
    if (body.enabled && !body.issues && !body.deploys) throw problem('알림을 받을 항목을 선택하세요.');
    pairing = null;
    saveTelegramSettings({ token, chatId, enabled: body.enabled === true, issues: body.issues !== false, deploys: body.deploys !== false });
  } else if (body.action === 'link') {
    if (!/^\d+:[a-zA-Z0-9_-]+$/.test(token)) throw problem('BotFather에서 발급한 봇 토큰을 입력하세요.');
    const bot = await call(token, 'getMe');
    if (!bot?.is_bot || !/^\w+$/.test(bot.username)) throw problem('봇 계정을 확인하지 못했습니다.');
    const code = randomBytes(16).toString('hex');
    pairing = { code, token, expires: Date.now() + 300000 };
    setTimeout(() => { if (pairing?.code === code) pairing = null; }, 300000).unref();
    return { link: `https://t.me/${bot.username}?start=${code}`, code };
  } else if (body.action === 'pair') {
    const pending = pairing;
    if (!pending || body.code !== pending.code || pending.expires < Date.now()) throw problem('연결 링크를 다시 만들어 주세요.');
    const updates = await call(pending.token, 'getUpdates', { timeout: 0, limit: 100 });
    const message = updates.map(u => u.message).find(m =>
      m?.chat?.type === 'private' && m.from?.id === m.chat.id && !m.from.is_bot && m.text === '/start ' + pending.code
    );
    if (!message) throw problem('연결 링크에서 시작을 누른 뒤 다시 확인하세요.');
    if (pairing !== pending || pending.expires < Date.now()) throw problem('연결 링크가 만료되었습니다.');
    pairing = null;
    saveTelegramSettings({ ...config, token: pending.token, chatId: String(message.chat.id), enabled: false });
    return { ...telegramStatus(), chatId: String(message.chat.id) };
  } else if (body.action === 'test') {
    if (!config.token || !config.chatId) throw problem('봇을 먼저 연결하세요.');
    await send(config, 'BulkSite · 텔레그램 알림 테스트\n이 채팅으로 알림을 받을 수 있습니다.');
  } else {
    throw problem('지원하지 않는 알림 설정입니다.');
  }
  return telegramStatus();
}

// Keep API/CLI jobs independent of outbound notifications. Serialize bursts to one private chat.
let pending = Promise.resolve();
let nextSend = 0;
function enqueue(event, text, time) {
  const config = settings();
  if (!config.enabled || !config[event] || !config.token || !config.chatId) return;
  const at = new Date(time || Date.now()).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', hour12: false });
  pending = pending.then(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const delay = nextSend - Date.now();
      if (delay > 0) await new Promise(resolve => setTimeout(resolve, delay));
      const current = settings();
      if (!current.enabled || !current[event] || current.chatId !== config.chatId || current.token !== config.token) return;
      nextSend = Date.now() + 1100;
      try {
        await send(config, `${text}\n${at} KST`);
        return;
      } catch (err) {
        if (attempt || !err.retry || err.retry > 30) throw err;
        nextSend = Date.now() + err.retry * 1000;
      }
    }
  }).catch(err => log.warn('텔레그램 알림 실패', { event, reason: err.status === 400 ? err.message : '전송 오류' }));
  return pending;
}

function siteId(slug) {
  return slug ? String(slug).replace(/[^a-zA-Z0-9가-힣_.-]/g, '').slice(0, 63) : '공통';
}

export function notifyIssue(issue, reopened = false) {
  const type = { pipeline: '배포', deploy: '배포', revise: '본문 수정', monitor: '모니터링', register: '검색 등록',
    qa: '품질 검사', design: '디자인 검사', rank: '노출 점검', manual: '수동 등록' };
  const severity = { critical: '긴급', high: '높음', medium: '보통', low: '낮음' };
  return enqueue('issues', `⚠️ BulkSite · ${reopened ? '이슈 재발생' : '새 이슈'}\n${siteId(issue.slug)} · ${type[issue.source] || '기타'}\n${issue.id} · 중요도 ${severity[issue.severity] || '미지정'}`);
}

export function notifyDeployment(slug, result) {
  const provider = result.provider;
  const name = { netlify: 'Netlify', 'cloudflare-pages': 'Cloudflare Pages', dothome: '닷홈' }[provider];
  const status = deploymentStatus(result);
  let origin = '';
  try {
    const url = new URL(result.url);
    if (['https:', 'http:'].includes(url.protocol)) origin = '\n' + url.origin;
  } catch { /* 공급자가 URL을 제공하지 않은 경우 */ }
  const label = status === 'failed' ? '배포 실패' : status === 'done' ? '사이트 발행 완료' : '배포 접수 · 완료 미확인';
  const duration = result.timing ? '\n소요 ' + (result.timing.durationMs / 1000).toFixed(1) + '초' : '';
  return enqueue('deploys', `BulkSite · ${label}\n${siteId(slug)} · ${name}${origin}${duration}`, result.timing?.at);
}
