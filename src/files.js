import fs from 'node:fs';
import path from 'node:path';

export function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

export function safeJoin(base, rel) {
  const target = path.resolve(base, rel);
  const baseResolved = path.resolve(base) + path.sep;
  if (target !== path.resolve(base) && !target.startsWith(baseResolved)) {
    throw new Error(`경로 이탈 감지: ${rel}`);
  }
  return target;
}

export function writeProjectFile(baseDir, relPath, content) {
  const target = safeJoin(baseDir, relPath);
  ensureDir(path.dirname(target));
  fs.writeFileSync(target, content, 'utf8');
  return target;
}

export function readIfExists(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** 디렉터리 트리 목록 (상대경로) */
export function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(full, base));
    else out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

export function rmrf(dir) {
  if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
}

export function escapeHtml(s = '') {
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
