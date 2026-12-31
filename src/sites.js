import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.js';

export const SITES_DIR = path.join(ROOT, 'sites');

export function ensureDirs() {
  for (const d of [SITES_DIR, path.join(ROOT, 'state'), path.join(ROOT, 'logs')]) {
    fs.mkdirSync(d, { recursive: true });
  }
}

/** sites/<slug>/site.json 형태로 관리 */
export function listSites() {
  ensureDirs();
  const out = [];
  for (const entry of fs.readdirSync(SITES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = path.join(SITES_DIR, entry.name, 'site.json');
    if (!fs.existsSync(manifest)) continue;
    try {
      out.push({ dir: path.join(SITES_DIR, entry.name), ...JSON.parse(fs.readFileSync(manifest, 'utf8')) });
    } catch (e) {
      out.push({ dir: path.join(SITES_DIR, entry.name), slug: entry.name, error: String(e) });
    }
  }
  return out;
}

export function getSite(slug) {
  const dir = path.join(SITES_DIR, slug);
  const manifest = path.join(dir, 'site.json');
  if (!fs.existsSync(manifest)) return null;
  return { dir, ...JSON.parse(fs.readFileSync(manifest, 'utf8')) };
}

export function saveSite(site) {
  const dir = site.dir || path.join(SITES_DIR, site.slug);
  fs.mkdirSync(dir, { recursive: true });
  const { dir: _d, ...rest } = site;
  fs.writeFileSync(path.join(dir, 'site.json'), JSON.stringify(rest, null, 2));
  return { dir, ...rest };
}

export function slugify(input) {
  return String(input)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^a-z0-9가-힣._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63) || `site-${Date.now()}`;
}

/** site.config.json(일괄 배포 목록) 읽기 */
export function loadSiteConfigFile(file = path.join(ROOT, 'site.config.json')) {
  if (!fs.existsSync(file)) return { sites: [] };
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
