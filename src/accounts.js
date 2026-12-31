/**
 * 배포 계정 관리 (다중 계정)
 *
 * 같은 플랫폼(Netlify, Cloudflare Pages, 닷홈)에 여러 계정을 두고
 * 사이트별로 어떤 계정으로 배포할지 지정할 수 있다.
 *
 * 저장: state/accounts.json  (평문 토큰은 저장하지 않고 마스킹 표시; 저장 시 원문 보관은 로컬 파일)
 * 예시:
 *   { id: 'netlify-1', provider: 'netlify', label: 'Netlify 1번', credentials: { NETLIFY_AUTH_TOKEN: '...', NETLIFY_TEAM_ID: '' }, isDefault: true }
 *
 * 계정 해석:
 *   resolveAccount(provider, accountId?)  → 계정 또는 null (null이면 env 기본값 사용)
 *   deployCredentials(provider, accountId) → 배포 어댑터에 넘길 credentials 객체 (env fallback 포함)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from './env.js';
import { log } from './logger.js';
import { getSite, saveSite } from './sites.js';

const FILE = path.join(ROOT, 'state', 'accounts.json');

export const PROVIDER_CRED_FIELDS = {
  'cloudflare-pages': ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'],
  netlify: ['NETLIFY_AUTH_TOKEN', 'NETLIFY_TEAM_ID'],
  dothome: ['DOTHOME_FTP_HOST', 'DOTHOME_FTP_PORT', 'DOTHOME_FTP_USER', 'DOTHOME_FTP_PASSWORD', 'DOTHOME_FTP_ROOT', 'DOTHOME_SFTP', 'DOTHOME_SFTP_PORT', 'DOTHOME_SFTP_PRIVATE_KEY_PATH', 'DOTHOME_SFTP_PASSPHRASE', 'DOTHOME_DOMAIN'],
};

function load() {
  try {
    const list = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}
function save(list) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(list, null, 2));
}

function mask(v) {
  if (!v) return '';
  const s = String(v);
  if (s.length <= 8) return '****';
  return s.slice(0, 4) + '…' + s.slice(-4);
}
const SECRET_FIELDS = new Set(['CLOUDFLARE_API_TOKEN', 'NETLIFY_AUTH_TOKEN', 'DOTHOME_FTP_PASSWORD', 'DOTHOME_SFTP_PASSPHRASE']);

export function listAccounts({ includeSecrets = false } = {}) {
  return load().map((a) => ({
    ...a,
    credentials: Object.fromEntries(
      Object.entries(a.credentials || {}).map(([k, v]) => [k, SECRET_FIELDS.has(k) && !includeSecrets ? mask(v) : v])
    ),
  }));
}

export function getAccount(id) {
  return load().find((a) => a.id === id) || null;
}

export function normalizeAccount(input = {}) {
  const provider = String(input.provider || input.type || '').trim();
  if (!PROVIDER_CRED_FIELDS[provider]) throw new Error(`지원하지 않는 프로바이더: ${provider}`);
  const id = String(input.id || `${provider}-${crypto.randomBytes(3).toString('hex')}`).replace(/[^a-zA-Z0-9_-]/g, '');
  const creds = {};
  for (const k of PROVIDER_CRED_FIELDS[provider]) {
    if (input.credentials?.[k] !== undefined) creds[k] = input.credentials[k];
    else if (input[k] !== undefined) creds[k] = input[k];
  }
  return {
    id,
    provider,
    label: String(input.label || input.name || id),
    credentials: creds,
    isDefault: Boolean(input.isDefault),
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    note: input.note || '',
  };
}

/** 계정 추가/수정 */
export function upsertAccount(input) {
  const list = load();
  const acc = normalizeAccount(input);
  if (acc.isDefault) for (const a of list) if (a.provider === acc.provider) a.isDefault = false;
  const idx = list.findIndex((a) => a.id === acc.id);
  if (idx >= 0) list[idx] = { ...list[idx], ...acc, createdAt: list[idx].createdAt };
  else list.push(acc);
  save(list);
  log.info('배포 계정 저장', { id: acc.id, provider: acc.provider });
  return { ...acc, credentials: Object.fromEntries(Object.entries(acc.credentials).map(([k, v]) => [k, SECRET_FIELDS.has(k) ? mask(v) : v])) };
}

export function deleteAccount(id) {
  const list = load();
  const next = list.filter((a) => a.id !== id);
  if (next.length === list.length) return { deleted: false };
  save(next);
  return { deleted: true, id };
}

export function setDefaultAccount(id) {
  const list = load();
  const acc = list.find((a) => a.id === id);
  if (!acc) throw new Error(`계정 없음: ${id}`);
  for (const a of list) if (a.provider === acc.provider) a.isDefault = a.id === id;
  save(list);
  return acc;
}

/** 사이트에 배포 계정 지정 */
export function assignSiteAccount(slug, accountId) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  if (accountId) {
    const acc = getAccount(accountId);
    if (!acc) throw new Error(`계정 없음: ${accountId}`);
    if (acc.provider !== site.provider) throw new Error(`프로바이더 불일치: 사이트 ${site.provider} vs 계정 ${acc.provider}`);
    saveSite({ ...site, accountId });
  } else {
    saveSite({ ...site, accountId: '' });
  }
  return { slug, accountId: accountId || '' };
}

/** 프로바이더 + 계정ID → 계정 (없으면 프로바이더의 기본 계정, 없으면 null=env) */
export function resolveAccount(provider, accountId) {
  const list = load();
  if (accountId) {
    const a = list.find((x) => x.id === accountId && x.provider === provider);
    if (a) return a;
    const any = list.find((x) => x.id === accountId);
    if (any) return any;
  }
  return list.find((x) => x.provider === provider && x.isDefault) || null;
}

/** 배포 어댑터에 넘길 credentials (계정 있으면 그 값 우선, 없으면 null → env 사용) */
export function deployCredentials(provider, { accountId, site, slug } = {}) {
  // 계정 지정 우선: 파라미터 accountId → 사이트 accountId → 프로바이더 기본 계정
  let siteAccountId = site?.accountId || '';
  if (!siteAccountId && slug) {
    try { siteAccountId = getSite(slug)?.accountId || ''; } catch { /* ignore */ }
  }
  const chosen = resolveAccount(provider, accountId || siteAccountId);
  if (!chosen) return null;
  return chosen.credentials || {};
}

/** 계정별 상태(간단): credentials 채워졌는지 + 사이트 수 */
export function accountSummaries() {
  const list = load();
  const sites = [];
  try { sites.push(...fs.readdirSync(path.join(ROOT, 'sites'))); } catch { /* ignore */ }
  return list.map((a) => {
    const fields = PROVIDER_CRED_FIELDS[a.provider] || [];
    const filled = fields.filter((k) => Boolean(a.credentials?.[k]));
    const mapped = sites.filter((slug) => {
      try { return getSite(slug)?.accountId === a.id; } catch { return false; }
    });
    return {
      id: a.id,
      provider: a.provider,
      label: a.label,
      isDefault: Boolean(a.isDefault),
      configured: filled.length >= (a.provider === 'netlify' ? 1 : 2),
      fields: Object.fromEntries(fields.map((k) => [k, SECRET_FIELDS.has(k) ? mask(a.credentials?.[k]) : a.credentials?.[k] || ''])),
      sites: mapped,
      note: a.note || '',
    };
  });
}
