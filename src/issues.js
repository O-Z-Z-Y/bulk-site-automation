/**
 * 이슈 트래커 (파일 기반: state/issues.json)
 *
 * - 자동 생성: 배포 실패, 수정/재배포 실패, 모니터링 이상, 네이버 등록 실패, QA error
 * - dedupeKey: 같은 원인(사이트+출처+제목)이 열려 있으면 중복 생성 대신 occurrences++ / lastSeen 갱신
 * - 상태: open → in_progress → resolved (또는 wontfix), resolved 후 같은 이슈 재발생 시 자동 재오픈
 * - 해결(resolve) 시 site/issue 기록
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from './env.js';
import { log } from './logger.js';
import { notifyIssue } from './telegram.js';

const STATE_FILE = path.join(ROOT, 'state', 'issues.json');
const listeners = new Set();

function load() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch {
    return [];
  }
}

function save(list) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(list, null, 2));
  for (const fn of listeners) {
    try {
      fn(list);
    } catch {
      /* ignore */
    }
  }
}

export function onIssuesChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function listIssues({ status, slug, source } = {}) {
  let list = load();
  if (status) list = list.filter((i) => i.status === status);
  if (slug) list = list.filter((i) => i.slug === slug);
  if (source) list = list.filter((i) => i.source === source);
  return list.sort((a, b) => String(b.lastSeenAt || b.createdAt).localeCompare(String(a.lastSeenAt || a.createdAt)));
}

export function getIssue(id) {
  return load().find((i) => i.id === id) || null;
}

export function issueStats() {
  const list = load();
  const s = { open: 0, in_progress: 0, resolved: 0, wontfix: 0, total: list.length };
  for (const i of list) s[i.status] = (s[i.status] || 0) + 1;
  return s;
}

/**
 * 이슈 생성(또는 기존 이슈 갱신)
 * @param {object} opts
 * @param {string} [opts.slug]
 * @param {string} opts.source  deploy|revise|monitor|register|qa|pipeline|manual
 * @param {string} opts.title
 * @param {string} [opts.detail]
 * @param {'critical'|'high'|'medium'|'low'} [opts.severity]
 * @param {string} [opts.dedupeKey]
 */
export function createIssue({ slug, source, title, detail, severity = 'medium', dedupeKey }) {
  const list = load();
  const key = dedupeKey || `${slug || '-'}:${source}:${title}`;
  const existing = list.find((i) => i.dedupeKey === key && i.status !== 'resolved' && i.status !== 'wontfix');
  const now = new Date().toISOString();

  if (existing) {
    existing.occurrences = (existing.occurrences || 1) + 1;
    existing.lastSeenAt = now;
    existing.detail = detail || existing.detail;
    if (existing.status === 'resolved') existing.status = 'open';
    save(list);
    return existing;
  }

  const issue = {
    id: 'ISS-' + crypto.randomBytes(3).toString('hex').toUpperCase(),
    dedupeKey: key,
    slug: slug || '',
    source: source || 'manual',
    severity,
    status: 'open',
    title: String(title || '').slice(0, 200),
    detail: detail ? String(detail).slice(0, 2000) : '',
    occurrences: 1,
    createdAt: now,
    lastSeenAt: now,
    updatedAt: now,
    resolvedAt: null,
    resolvedBy: null,
    resolution: null,
    events: [{ at: now, type: 'created', by: 'system' }],
  };
  list.unshift(issue);
  save(list);
  notifyIssue(issue);
  log.warn('이슈 생성', { id: issue.id, slug: issue.slug, source: issue.source, title: issue.title });
  return issue;
}

export function updateIssue(id, patch) {
  const list = load();
  const issue = list.find((i) => i.id === id);
  if (!issue) throw new Error(`이슈 없음: ${id}`);
  const wasClosed = issue.status === 'resolved' || issue.status === 'wontfix';
  const now = new Date().toISOString();
  for (const k of ['status', 'severity', 'assignee', 'title', 'detail']) {
    if (patch[k] !== undefined) issue[k] = patch[k];
  }
  issue.updatedAt = now;
  if (patch.comment) (issue.events = issue.events || []).push({ at: now, type: 'comment', by: patch.by || 'user', text: String(patch.comment).slice(0, 1000) });
  if (patch.status === 'resolved') {
    issue.resolvedAt = now;
    issue.resolvedBy = patch.by || 'user';
    issue.resolution = patch.resolution || null;
    issue.events.push({ at: now, type: 'resolved', by: patch.by || 'user', text: patch.resolution || '' });
  }
  if (patch.status === 'open' && issue.resolvedAt && patch.reopen) {
    issue.resolvedAt = null;
    issue.events.push({ at: now, type: 'reopened', by: patch.by || 'user' });
  }
  save(list);
  if (wasClosed && issue.status === 'open') notifyIssue(issue, true);
  return issue;
}

export function commentIssue(id, text, by = 'user') {
  return updateIssue(id, { comment: text, by });
}

export function resolveIssue(id, { by = 'user', resolution } = {}) {
  return updateIssue(id, { status: 'resolved', by, resolution });
}

export function reopenIssue(id, by = 'user') {
  const issue = getIssue(id);
  if (!issue) throw new Error(`이슈 없음: ${id}`);
  if (issue.status !== 'resolved' && issue.status !== 'wontfix') return issue;
  return updateIssue(id, { status: 'open', by, reopen: true });
}
