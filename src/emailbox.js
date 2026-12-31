/**
 * 가상 이메일(인박스) 어댑터 — 계정 가입·이메일 인증 자동화용
 *
 * 지원 제공자:
 *  1) mailsac  (권장): 유료/무료 키 하나로 주소별 인박스 + "wait" API(메일 도착 대기·코드·링크 추출)
 *       - MAILSAC_API_KEY 필요  → https://mailsac.com/api-keys
 *       - 주소는 자유 생성: signup-xxxx@mailsac.com (무료는 공개 도메인), 커스텀 도메인은 유료
 *       - API: GET /api/addresses/{email}/messages, /messages/wait?timeout=50, /messages/{id}
 *  2) maildrop: 키 없이 GraphQL 인박스(공개). 주소 형식 <name>@maildrop.cc
 *  3) mailtm:  키 없이 계정 생성→토큰→메시지 (도메인 목록이 비어있을 때 실패할 수 있음)
 *  4) simplelogin: 별칭 이메일(alias) 서비스. API 키 필요(SIMPLELOGIN_API_KEY). 별칭 생성 → 사용자 실메일로 포워딩
 *       - 한계: API로 메일 본문을 직접 읽는 엔드포인트가 공개 문서에 없음(포워딩된 메일함을 읽어야 함; MailBridge/IMAP)
 *       - 우리는 alias 생성 + 목록/활성화까지만 지원. 메일 수신 파싱은 실메일함(Python IMAP 등) 쪽 연동 필요
 *  5) addy.io:  SimpleLogin 과 유사한 별칭 서비스. ADDY_API_KEY(토큰) 필요 (Addy-Authorization 헤더)
 *
 * 공통 인터페이스:
 *   createAddress({ slug? })          → { address, provider, inboxRef? }
 *   listMessages(address)             → [{ id, subject, from, received, text, links, codes }]
 *   waitForMessage(address, {timeout, match}) → message | null
 *   extractAuth(address, msg)         → { code?, link? }  (인증번호/인증링크)
 *
 * 환경변수:
 *   EMAIL_PROVIDER=mailsac|maildrop|mailtm   (기본: mailsac)
 *   MAILSAC_API_KEY=...
 *   EMAIL_DOMAIN=               (커스텀 도메인 옵션)
 *   EMAIL_PREFIX=bsa
 *   SIMPLELOGIN_API_KEY=   (simplelogin 선택)
 *   ADDY_API_KEY=          (addy 선택)
 *   TESTMAIL_API_KEY=      (testmail 선택)
 *   TESTMAIL_NAMESPACE=    (testmail 콘솔의 namespace)
 */
import crypto from 'node:crypto';
import { cfg } from './env.js';
import { log } from './logger.js';

function provider() {
  return String(cfg('EMAIL_PROVIDER', 'mailsac')).toLowerCase();
}
function randLocal() {
  const prefix = cfg('EMAIL_PREFIX', 'bsa');
  return `${prefix}${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`;
}

// ---------------- mailsac ----------------
function mailsacHeaders() {
  const key = cfg('MAILSAC_API_KEY');
  if (!key) {
    const e = new Error('MAILSAC_API_KEY 미설정 (https://mailsac.com/api-keys 에서 발급)');
    e.code = 'MISSING_ENV';
    throw e;
  }
  return { 'Mailsac-Key': key, Accept: 'application/json' };
}
async function mailsacFetch(path) {
  const res = await fetch(`https://mailsac.com/api${path}`, { headers: mailsacHeaders() });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = { raw: text }; }
  if (!res.ok) {
    const e = new Error(`mailsac ${res.status}: ${data?.message || text.slice(0, 200)}`);
    e.status = res.status;
    throw e;
  }
  return data;
}

const mailsac = {
  async createAddress({ local } = {}) {
    const domain = cfg('EMAIL_DOMAIN', '') || 'mailsac.com';
    const address = `${local || randLocal()}@${domain}`;
    // mailsac 는 주소 선예약 없이도 수신 가능(사용 시점에 자동 생성)
    return { address, provider: 'mailsac' };
  },
  async listMessages(address) {
    const list = await mailsacFetch(`/addresses/${encodeURIComponent(address)}/messages?limit=20`);
    return (Array.isArray(list) ? list : []).map((m) => ({
      id: m._id, subject: m.subject, from: m.from?.[0]?.address || '', received: m.received,
      text: m.text || '', links: m.links || [], codes: m.codes || [],
    }));
  },
  async waitForMessage(address, { timeout = 50, subject, from } = {}) {
    const qs = new URLSearchParams({ timeout: String(Math.min(50, Math.max(1, timeout))) });
    if (subject) qs.set('subject', subject);
    if (from) qs.set('from', from);
    try {
      const m = await mailsacFetch(`/addresses/${encodeURIComponent(address)}/messages/wait?${qs}`);
      return { id: m._id, subject: m.subject, from: m.from?.[0]?.address || '', received: m.received, text: m.text || '', links: m.links || [], codes: m.codes || [] };
    } catch (e) {
      if (e.status === 404) return null;
      throw e;
    }
  },
};

// ---------------- maildrop (공개, 키 없음) ----------------
const MAILDROP_GQL = 'https://api.maildrop.cc/graphql';
async function maildropQuery(query, variables) {
  const res = await fetch(MAILDROP_GQL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-apollo-operation-name': 'q', 'apollo-require-preflight': 'true' },
    body: JSON.stringify({ query, variables }),
  });
  const data = await res.json();
  if (data.errors) throw new Error('maildrop: ' + JSON.stringify(data.errors).slice(0, 200));
  return data.data;
}
const maildrop = {
  async createAddress({ local } = {}) {
    const name = local || randLocal();
    return { address: `${name}@maildrop.cc`, provider: 'maildrop', inboxRef: name };
  },
  async listMessages(address) {
    const box = address.split('@')[0];
    const d = await maildropQuery('query($box:String!){inbox(mailbox:$box){id headerfrom subject date}}', { box });
    return (d.inbox || []).map((m) => ({ id: m.id, subject: m.subject, from: m.headerfrom || '', received: m.date || m.created, text: '', links: [], codes: [] }));
  },
  async waitForMessage(address, { timeout = 60 } = {}) {
    const deadline = Date.now() + timeout * 1000;
    while (Date.now() < deadline) {
      try {
        const msgs = await this.listMessages(address);
        if (msgs.length) return msgs[0];
      } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 3000));
    }
    return null;
  },
};

// ---------------- mailtm (키 없음, 도메인 목록 필요) ----------------
const mailtm = {
  async createAddress() {
    const domains = await (await fetch('https://api.mail.tm/domains')).json();
    const domain = domains?.['hydra:member']?.[0]?.domain;
    if (!domain) throw new Error('mail.tm 도메인 없음(서비스 상태 확인 필요)');
    const address = `${randLocal()}@${domain}`;
    const password = 'Bsa_' + crypto.randomBytes(6).toString('hex') + '!';
    await fetch('https://api.mail.tm/accounts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address, password }) });
    const t = await (await fetch('https://api.mail.tm/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address, password }) })).json();
    return { address, provider: 'mailtm', inboxRef: { token: t.token } };
  },
  async listMessages(address, { token } = {}) {
    const t = token || (await this.createAddress()).inboxRef?.token;
    const data = await (await fetch('https://api.mail.tm/messages', { headers: { Authorization: 'Bearer ' + t } })).json();
    return (data?.['hydra:member'] || []).map((m) => ({ id: m.id, subject: m.subject, from: m.from?.address || '', received: m.createdAt, text: m.intro || '', links: [], codes: [] }));
  },
  async waitForMessage(address, { token, timeout = 60 } = {}) {
    const deadline = Date.now() + timeout * 1000;
    while (Date.now() < deadline) {
      try {
        const msgs = await this.listMessages(address, { token });
        if (msgs.length) return msgs[0];
      } catch { /* ignore */ }
      await new Promise((r) => setTimeout(r, 3000));
    }
    return null;
  },
};

// ---------------- SimpleLogin (별칭 생성만; 메일 본문 API 없음) ----------------
const simplelogin = {
  async createAddress({ note } = {}) {
    const key = cfg('SIMPLELOGIN_API_KEY');
    if (!key) throw new Error('SIMPLELOGIN_API_KEY 미설정 (app.simplelogin.io → API Key)');
    const res = await fetch('https://app.simplelogin.io/api/alias/random/new', {
      method: 'POST',
      headers: { Authentication: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: note || 'bulk-site-automation' }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`simplelogin ${res.status}: ${JSON.stringify(data).slice(0, 160)}`);
    return { address: data.email, provider: 'simplelogin', inboxRef: { aliasId: data.id, note: data.note } };
  },
  async listMessages() { return []; },
  async waitForMessage() { throw new Error('SimpleLogin 은 API 로 메일 본문을 읽을 수 없습니다. 실메일함(IMAP/MailBridge)에서 확인하세요.'); },
};

// ---------------- addy.io (별칭 생성만) ----------------
const addy = {
  async createAddress({ note } = {}) {
    const key = cfg('ADDY_API_KEY');
    if (!key) throw new Error('ADDY_API_KEY 미설정 (addy.io → Settings → API)');
    const res = await fetch('https://app.addy.io/api/v1/aliases', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ domain: cfg('ADDY_DOMAIN', '') || 'anonaddy.me', description: note || 'bulk-site-automation' }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`addy ${res.status}: ${JSON.stringify(data).slice(0, 160)}`);
    return { address: data.data?.email || data.email, provider: 'addy', inboxRef: { aliasId: data.data?.id } };
  },
  async listMessages() { return []; },
  async waitForMessage() { throw new Error('addy.io 는 API 로 메일 본문을 읽을 수 없습니다.'); },
};

// ---------------- testmail.app ----------------
function testmailUrl(params) {
  const qs = new URLSearchParams({ apikey: cfg('TESTMAIL_API_KEY'), namespace: cfg('TESTMAIL_NAMESPACE'), ...params });
  return `https://api.testmail.app/api/json?${qs}`;
}
function mapTestmailEmail(m) {
  const text = m.text || m.html || '';
  const links = Array.from(String(text).matchAll(/https?:\/\/[^\s"'<>]+/g)).map((x) => x[0]);
  const codes = Array.from(String(text).matchAll(/\b(\d{4,8})\b/g)).map((x) => x[1]);
  return { id: m.id, subject: m.subject, from: m.from?.address || m.from || '', received: new Date(m.timestamp).toISOString(), text: String(text).slice(0, 5000), links, codes };
}
const testmail = {
  async createAddress({ tag } = {}) {
    const ns = cfg('TESTMAIL_NAMESPACE');
    if (!cfg('TESTMAIL_API_KEY') || !ns) throw new Error('TESTMAIL_API_KEY / TESTMAIL_NAMESPACE 미설정 (testmail.app 콘솔)');
    const t = (tag || `${cfg('EMAIL_PREFIX', 'bsa')}${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`).toLowerCase().replace(/[^a-z0-9._-]/g, '');
    return { address: `${ns}.${t}@inbox.testmail.app`, provider: 'testmail', inboxRef: { namespace: ns, tag: t } };
  },
  async listMessages(address, { tag } = {}) {
    const ns = cfg('TESTMAIL_NAMESPACE');
    const t = tag || (address.startsWith(ns + '.') ? address.slice(ns.length + 1).split('@')[0] : undefined);
    const r = await fetch(testmailUrl({ ...(t ? { tag: t } : {}), limit: '10' }));
    const d = await r.json();
    if (d.result !== 'success') throw new Error(`testmail: ${d.message || r.status}`);
    return (d.emails || []).map(mapTestmailEmail);
  },
  async waitForMessage(address, { timeout = 60, tag, since } = {}) {
    const ns = cfg('TESTMAIL_NAMESPACE');
    const t = tag || (address.startsWith(ns + '.') ? address.slice(ns.length + 1).split('@')[0] : undefined);
    const started = Date.now();
    // livequery: 이미 매칭 이메일이 있으면 즉시 반환, 없으면 최대 1분 대기 후 307 → 재요청
    while (Date.now() - started < timeout * 1000) {
      try {
        const r = await fetch(testmailUrl({ ...(t ? { tag: t } : {}), ...(since ? { timestamp_from: String(since) } : {}), livequery: 'true', limit: '5' }));
        const d = await r.json();
        if (d.result === 'success' && d.emails?.length) return mapTestmailEmail(d.emails[0]);
      } catch { /* ignore and retry */ }
      await new Promise((res) => setTimeout(res, 2000));
    }
    return null;
  },
};

const PROVIDERS = { mailsac, maildrop, mailtm, simplelogin, addy, testmail };

export function activeEmailProvider() {
  return provider();
}

export function emailConfigured() {
  const p = provider();
  if (p === 'mailsac') return Boolean(cfg('MAILSAC_API_KEY'));
  if (p === 'simplelogin') return Boolean(cfg('SIMPLELOGIN_API_KEY'));
  if (p === 'addy') return Boolean(cfg('ADDY_API_KEY'));
  if (p === 'testmail') return Boolean(cfg('TESTMAIL_API_KEY') && cfg('TESTMAIL_NAMESPACE'));
  return true; // maildrop/mailtm 은 키 없이 시도
}

/** 가상 이메일 주소 발급 */
export async function createAddress(opts = {}) {
  const p = provider();
  const impl = PROVIDERS[p];
  if (!impl) throw new Error(`알 수 없는 EMAIL_PROVIDER: ${p}`);
  const r = await impl.createAddress(opts);
  log.info('가상 이메일 발급', { provider: p, address: r.address });
  return r;
}

export async function listMessages(address, opts = {}) {
  const impl = PROVIDERS[provider()];
  return impl.listMessages(address, opts);
}

export async function waitForMessage(address, opts = {}) {
  const impl = PROVIDERS[provider()];
  return impl.waitForMessage(address, opts);
}

/** 메시지에서 인증번호/인증링크 추출 */
export function extractAuth(msg) {
  if (!msg) return {};
  const text = `${msg.text || ''}\n${(msg.links || []).join('\n')}`;
  const codes = [...(msg.codes || [])];
  for (const m of text.matchAll(/\b(\d{4,8})\b/g)) codes.push(m[1]);
  const code = codes.find((c) => /\d{4,8}/.test(c)) || null;
  const link =
    (msg.links || []).find((l) => /confirm|verify|activate|token|auth|signup|email/i.test(l)) ||
    (text.match(/https?:\/\/[^\s"'<>]+/) || [])[0] || null;
  return { code, link, subject: msg.subject };
}

/**
 * 주소 발급 → 인증 메일 대기 → {code, link} 반환 (가입 폼 제출 뒤에 호출)
 */
export async function waitForVerification(address, { timeout = 90, subject, from, inboxRef } = {}) {
  const msg = await waitForMessage(address, { timeout, subject, from, token: inboxRef?.token });
  if (!msg) return { address, ok: false, error: 'timeout' };
  const auth = extractAuth(msg);
  return { address, ok: Boolean(auth.code || auth.link), ...auth, messageId: msg.id };
}

export { PROVIDERS };
