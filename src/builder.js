import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { ROOT, cfg } from './env.js';
import { renderTemplate } from './template.js';
import { ensureDir, rmrf, writeProjectFile, escapeHtml } from './files.js';
import { getSite, saveSite } from './sites.js';
import { withTopics } from './topics.js';
import { resolveTemplate } from './templates.js';

const TEMPLATE_DIR = path.join(ROOT, 'templates', 'static-site');

function buildSitemapXml(site, baseUrl) {
  const pages = site.pages || [{ slug: '/', title: site.title }];
  const urls = pages
    .map((p) => {
      const loc = `${baseUrl.replace(/\/$/, '')}${p.slug === '/' ? '/' : '/' + p.slug.replace(/^\//, '')}`;
      return `  <url><loc>${escapeHtml(loc)}</loc></url>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

function buildJsonLd(site, canonical, hasList) {
  if (site.meta?.jsonLd === false || (site.meta?.schemaType === 'ItemList' && hasList)) return null;
  const ld = {
    '@context': 'https://schema.org',
    '@type': site.meta?.schemaType || 'WebSite',
    name: site.businessName || site.title,
    description: site.description || '',
    url: canonical.startsWith('/') ? undefined : canonical,
  };
  return JSON.stringify(ld, null, 2).replaceAll("<","\\u003c");
}

const pagePath = page => '/' + page.slug.replace(/^\/+/, '');
const shortName = title => String(title).split(/\s+[|｜—]\s+/)[0].trim();

// A generated brief often uses #contact without supplying an element with that ID.
function actionLink(href, page, pages) {
  if (!href || href === '#') return '#content';
  if (href !== '#contact') return href;
  const anchor = p => (p.sections || []).some(s => /\bid\s*=\s*["']contact["']/i.test(s.body));
  if (anchor(page)) return href;
  const contact = pages.find(p => /^\/(contact|consult)\/?$/.test(pagePath(p)));
  if (contact && contact.slug !== page.slug) return pagePath(contact);
  for (const p of [page, ...pages.filter(p => p !== page)]) {
    const prefix = p === page ? '' : pagePath(p);
    if (anchor(p)) return prefix + href;
    const index = (p.sections || []).findIndex(s => /문의 (방법|창구)|상담 (예약|방법|안내)|연락처|예약 문의|contact/i.test(s.heading));
    if (index !== -1) return prefix + '#section-' + (index + 1);
  }
  return '#content';
}

export function renderPage(site, page, baseUrl, options = {}) {
  const tplInfo = resolveTemplate(site.template || site.meta?.template || 'local');
  return renderPageSource(site,page,baseUrl,fs.readFileSync(tplInfo.path,'utf8'),{...options, templateName:tplInfo.name});
}

export function renderPageSource(site, page, baseUrl, source, { preview = false, templateName = site.template, images } = {}) {
  const slugPath = page.slug === '/' ? '' : page.slug.replace(/^\//, '');
  const canonical = `${baseUrl.replace(/\/$/, '')}/${slugPath}`.replace(/\/$/, '/');
  const pages = site.pages || [page];
  const sections = (page.sections || []).map((s, index) => ({
    id: 'section-' + (index + 1),
    number: String(index + 1).padStart(2, '0'),
    heading: s.heading,
    caption: s.caption,
    summary: s.summary,
    html: /<[a-z][\s\S]*>/i.test(s.body || '') ? s.body : `<p>${escapeHtml(s.body || '')}</p>`,
  }));
  const faq = page.faq || site.faq || [];
  const {template:tpl,rail,topicListLd} = withTopics(source,sections,faq,{
    preview,images,structured:site.meta?.jsonLd !== false,
    canonical:/^https?:\/\//i.test(canonical) && URL.canParse(canonical) ? canonical : null,
  });
  const headline = String(page.headline || page.title || site.title || site.slug).replace(/\s+[|｜—]\s+/g,'\n');
  const [headlineTop,...rest] = headline.split('\n');
  return renderTemplate(tpl, {
    topicCarousel:rail,
    topicListLd,
    hasTopics:Boolean(rail),
    baseStyles: tpl.includes('{{{baseStyles}}}') ? fs.readFileSync(path.join(TEMPLATE_DIR, 'base.css'), 'utf8') : '',
    brand: site.businessName || shortName(site.title || site.slug),
    businessName: site.businessName || shortName(site.title || site.slug),
    primaryKeyword: site.meta?.primaryKeyword || '',
    home: pagePath(pages.find(p => p.slug === '/') || pages[0] || page),
    navigation: pages.length > 1 ? pages.map(p => ({
      label: p.navLabel || (p.slug === '/' ? '홈' : shortName(p.title || p.slug)),
      href: pagePath(p),
      current: p.slug === page.slug,
    })) : [],
    actionHref: actionLink(page.ctaHref || site.meta?.ctaHref, page, pages),
    title: page.title || site.title,
    headline, headlineTop, headlineBottom:rest.join(" "),
    description: page.description || site.description || '',
    canonical,
    cta: page.cta || site.meta?.cta || '',
    ctaHref: page.ctaHref || site.meta?.ctaHref || '#',
    sections,
    faq,
    year: new Date().getFullYear(),
    siteName: site.businessName || site.title || site.slug,
    jsonLd: buildJsonLd(site, canonical, Boolean(rail)),
    // 검색노출/분석: 사이트별 코드 우선, 없으면 전역 env
    naverVerification: preview ? '' : site.naverVerificationCode || cfg('NAVER_VERIFICATION_CODE', ''),
    ga4Id: preview ? '' : site.ga4Id || cfg('GA4_MEASUREMENT_ID', ''),
    template: templateName,
  });
}

// Convert only artwork generated by the local renderer. A site's HTML is never fed to sharp.
export function topicJpeg(svg) {
  return sharp(Buffer.from(svg)).jpeg({quality:92,chromaSubsampling:'4:4:4'}).toBuffer();
}

/**
 * 사이트의 src/ + templates/ 로 정적 사이트 dist/ 생성
 * dist/ 구조:
 *   index.html
 *   <slug>/index.html
 *   404.html, robots.txt, sitemap.xml, _headers(Netlify/CF)
 */
export async function buildSite(slug, { baseUrl } = {}) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);

  resolveTemplate(site.template || site.meta?.template || 'local');
  const distDir = path.join(site.dir, 'dist');
  const domain = site.customDomain?.replace(/^https?:\/\//i,'');
  const publicUrl = baseUrl || site.baseUrl || (domain && 'https://'+domain) || site.deploy?.result?.url;
  const siteBaseUrl = (publicUrl || 'https://' + slug + '.site').replace(/\/$/, '');

  // Finish the asynchronous image work before replacing the previous build.
  const pages = site.pages || [{ slug: '/', title: site.title, description: site.description, sections: site.sections || [] }];
  const images = new Map();
  const rendered = pages.map(page => ({
    rel: page.slug === '/' ? 'index.html' : path.join(page.slug.replace(/^\//, ''), 'index.html'),
    html: renderPage(site, page, publicUrl || '', {images}),
  }));
  for (const [file,svg] of images) images.set(file,await topicJpeg(svg));

  rmrf(distDir);
  ensureDir(distDir);
  const srcDir = path.join(site.dir, 'src');
  if (fs.existsSync(srcDir)) copyDir(srcDir, distDir);
  for (const [file,jpeg] of images) writeProjectFile(distDir,file,jpeg);
  for (const {rel,html} of rendered) writeProjectFile(distDir,rel,html);

  // 3) 404
  if (!fs.existsSync(path.join(distDir, '404.html'))) {
    writeProjectFile(
      distDir,
      '404.html',
      `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>404</title></head><body><h1>404</h1><p>페이지를 찾을 수 없습니다.</p><p><a href="/">홈으로</a></p></body></html>`
    );
  }
  // 4) robots + sitemap
  writeProjectFile(distDir, 'robots.txt', `User-agent: *\nAllow: /\nSitemap: ${siteBaseUrl}/sitemap.xml\n`);
  writeProjectFile(distDir, 'sitemap.xml', buildSitemapXml(site, siteBaseUrl));

  // 5) 캐시 헤더 (Cloudflare Pages / Netlify 공통 지원)
  const headersTxt = [
    '/*',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '',
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
  ].join('\n');
  writeProjectFile(distDir, '_headers', headersTxt);

  // 6) 커스텀 도메인 파일
  if (site.customDomain) {
    writeProjectFile(distDir, 'CNAME', site.customDomain);
  }

  const builtAt = new Date().toISOString();
  saveSite({ ...getSite(slug), dir: site.dir, builtAt, distDir });
  return { slug, distDir, builtAt, pages: pages.length };
}

function copyDir(src, dest) {
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    const from = path.join(src, e.name);
    const to = path.join(dest, e.name);
    if (e.isDirectory()) {
      ensureDir(to);
      copyDir(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

export function listBuiltFiles(slug) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const dir = path.join(site.dir, 'dist');
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const f = path.join(d, e.name);
      if (e.isDirectory()) walk(f);
      else out.push(path.relative(dir, f).split(path.sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}
