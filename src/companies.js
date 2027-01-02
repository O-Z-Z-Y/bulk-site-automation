/**
 * 업체(company) 관리 — 업체명 · 전화번호 · 키워드 (+ 파비콘 ID)
 *
 * state/companies.json:
 *  { id, name, phone, keywords:[], faviconId, active, version, createdAt, updatedAt }
 *
 * 필드는 업체명·전화번호·키워드만. 주소/영업시간/로고는 없다.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from './env.js';
import { log } from './logger.js';

const FILE = path.join(ROOT, 'state', 'companies.json');

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(j) ? j : Array.isArray(j.companies) ? j.companies : [];
  } catch { return []; }
}
function save(list) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify({ schemaVersion: 1, companies: list }, null, 2));
}

/** 전화번호 정규화: 숫자만, 표시용은 하이픈 포맷 */
export function normalizePhone(phone) {
  const digits = String(phone || '').replace(/[^0-9]/g, '');
  if (!digits) return '';
  if (digits.length === 11) return `${digits.slice(0, 3)}-${digits.slice(3, 7)}-${digits.slice(7)}`;
  if (digits.length === 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)}-${digits.slice(6)}`;
  return digits;
}

export function normalizeCompany(input = {}) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('업체명이 필요합니다');
  let phone = String(input.phone || '').trim();
  const digits = phone.replace(/[^0-9]/g, '');
  if (!digits) throw new Error('전화번호가 필요합니다');
  if (input.phone && !input.phoneDisplay) phone = normalizePhone(digits);
  const keywords = Array.isArray(input.keywords)
    ? input.keywords.map((k) => String(k).trim()).filter(Boolean)
    : String(input.keywords || '').split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  const id = String(input.id || `cmp-${crypto.randomBytes(3).toString('hex')}`).replace(/[^a-zA-Z0-9_-]/g, '');
  return {
    id,
    name,
    phone: phone || normalizePhone(digits),
    phoneDigits: digits,
    keywords,
    faviconId: input.faviconId || `fav-${id}`,
    active: input.active !== false,
    version: input.version ? Number(input.version) : 1,
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export function listCompanies() {
  return load();
}
export function getCompany(id) {
  return load().find((c) => c.id === id) || null;
}
/** 배포/템플릿 변수로 변환 */
export function companyVars(c) {
  if (!c) return {};
  const display = normalizePhone(c.phoneDigits || c.phone);
  return {
    id: c.id,
    name: c.name,
    phone: display,
    phoneDigits: c.phoneDigits || display.replace(/[^0-9]/g, ''),
    telHref: `tel:${c.phoneDigits || display.replace(/[^0-9]/g, '')}`,
    smsHref: `sms:${c.phoneDigits || display.replace(/[^0-9]/g, '')}`,
    keywords: c.keywords || [],
    favicon: c.faviconId || '',
  };
}

export function upsertCompany(input) {
  const list = load();
  const c = normalizeCompany(input);
  const idx = list.findIndex((x) => x.id === c.id);
  if (idx >= 0) {
    c.createdAt = list[idx].createdAt;
    c.version = (list[idx].version || 1) + 1;
    list[idx] = { ...list[idx], ...c };
  } else list.push(c);
  save(list);
  log.info('업체 저장', { id: c.id, name: c.name, version: c.version });
  return c;
}

export function deleteCompany(id) {
  const list = load();
  const next = list.filter((c) => c.id !== id);
  if (next.length === list.length) return { deleted: false };
  save(next);
  return { deleted: true, id };
}
