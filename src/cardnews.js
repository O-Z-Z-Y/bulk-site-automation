/**
 * 카드뉴스 생성 API
 *  - 슬라이드 문구: OpenRouter LLM (또는 직접 slides 입력)
 *  - 렌더: 외부 라이브러리 없이 HTML 슬라이드 + SVG(1080×1080) 생성
 *  - 저장: sites/<slug>/cards/<name>/slide-01.html ... + cards.json
 *
 * API:
 *   POST /api/cards { slug, topic?, keyword?, count?, style?, name?, slides?, render? }
 *   GET  /api/cards?slug=  (목록) , GET /api/cards/:slug/:name (상세)
 */
import fs from 'node:fs';
import path from 'node:path';
import { chatJson } from './llm.js';
import { getSite } from './sites.js';
import { escapeHtml, ensureDir } from './files.js';
import { log } from './logger.js';
import { normalizedKeywords } from './keywords.js';

const STYLES = {
  bold: { bg: '#0f172a', ink: '#ffffff', accent: '#22d3ee', sub: '#94a3b8' },
  clean: { bg: '#ffffff', ink: '#0f172a', accent: '#2563eb', sub: '#64748b' },
  warm: { bg: '#fff7ed', ink: '#431407', accent: '#ea580c', sub: '#7c2d12' },
  green: { bg: '#f0fdf4', ink: '#052e16', accent: '#16a34a', sub: '#166534' },
};

const CARD_SYSTEM = `너는 카드뉴스 콘텐츠 제작자다.
- 입력: 주제(topic)/키워드/사이트 정보/슬라이드 수(count).
- 한국어 카드뉴스 슬라이드를 설계한다. 첫 슬라이드는 표지, 마지막 슬라이드는 CTA/정리.
- 각 슬라이드: {"title":"짧은 제목(15자 내외)","body":"본문 2~3문장(60~120자)","badge":"표지면 카테고리, 아니면 생략","cta":"마지막 슬라이드 CTA 문구"}
- 출력 JSON: {"title":"카드뉴스 전체 제목","slides":[{...}]}
- 과장/허위 금지.`;

export function listStyles() {
  return Object.keys(STYLES);
}

function renderSlideHtml({ slide, index, total, style, site, cardTitle }) {
  const c = STYLES[style] || STYLES.bold;
  const isFirst = index === 0;
  const isLast = index === total - 1;
  const badge = slide.badge || (isFirst ? cardTitle : `${index + 1}/${total}`);
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8" />
<meta name="viewport" content="width=1080, initial-scale=1" />
<title>${escapeHtml(slide.title || cardTitle)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin:0; background:${c.bg}; color:${c.ink}; font-family: system-ui,"Noto Sans KR","Malgun Gothic",sans-serif; }
  .card { width:1080px; height:1080px; padding:96px 88px; display:flex; flex-direction:column; justify-content:space-between; position:relative; overflow:hidden; }
  .badge { display:inline-block; font-size:26px; font-weight:800; letter-spacing:-0.01em; padding:10px 22px; border-radius:999px; background:${c.accent}; color:${isLight(style) ? '#fff' : '#0b1220'}; align-self:flex-start; }
  h1 { font-size:${isFirst ? 84 : 64}px; line-height:1.22; margin:0; letter-spacing:-0.03em; font-weight:900; }
  p.body { font-size:${isFirst ? 38 : 36}px; line-height:1.6; color:${c.sub}; margin:24px 0 0; }
  .cta { font-size:32px; font-weight:800; color:${c.accent}; margin-top:20px; }
  .foot { display:flex; justify-content:space-between; align-items:center; font-size:24px; color:${c.sub}; }
  .dot { width:10px; height:10px; border-radius:50%; background:${c.accent}; display:inline-block; margin-right:10px; }
</style></head>
<body>
  <div class="card">
    <div>
      <span class="badge">${escapeHtml(badge)}</span>
      <h1 style="margin-top:36px">${escapeHtml(slide.title || '')}</h1>
      <p class="body">${escapeHtml(slide.body || '')}</p>
      ${slide.cta || isLast ? `<div class="cta">${escapeHtml(slide.cta || '지금 확인하세요 →')}</div>` : ''}
    </div>
    <div class="foot">
      <span><span class="dot"></span>${escapeHtml(site?.title || cardTitle)}</span>
      <span>${index + 1} / ${total}</span>
    </div>
  </div>
</body></html>`;
}

function isLight(style) {
  return style === 'clean' || style === 'warm' || style === 'green';
}

/** 슬라이드 SVG (1080x1080) — HTML과 동일 레이아웃을 단순화 */
function renderSlideSvg({ slide, index, total, style, site, cardTitle }) {
  const c = STYLES[style] || STYLES.bold;
  const lightInk = isLight(style) ? '#ffffff' : '#0b1220';
  const wrap = (text, maxChars) => {
    const out = [];
    let line = '';
    for (const ch of String(text || '')) {
      line += ch;
      if (line.length >= maxChars) { out.push(line); line = ''; }
    }
    if (line) out.push(line);
    return out.slice(0, 6);
  };
  const titleLines = wrap(slide.title, index === 0 ? 13 : 16);
  const bodyLines = wrap(slide.body, index === 0 ? 24 : 26);
  const esc = (s) => escapeHtml(s);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
  <rect width="1080" height="1080" fill="${c.bg}"/>
  <rect x="88" y="96" rx="28" width="${Math.min(600, 40 + (slide.badge || cardTitle).length * 24)}" height="64" fill="${c.accent}"/>
  <text x="112" y="140" font-family="system-ui,Noto Sans KR,sans-serif" font-size="28" font-weight="800" fill="${lightInk}">${esc(slide.badge || cardTitle)}</text>
  ${titleLines.map((l, i) => `<text x="88" y="${300 + i * (index === 0 ? 104 : 84)}" font-family="system-ui,Noto Sans KR,sans-serif" font-size="${index === 0 ? 96 : 76}" font-weight="900" fill="${c.ink}">${esc(l)}</text>`).join('\n  ')}
  ${bodyLines.map((l, i) => `<text x="88" y="${340 + titleLines.length * (index === 0 ? 104 : 84) + i * 56}" font-family="system-ui,Noto Sans KR,sans-serif" font-size="38" fill="${c.sub}">${esc(l)}</text>`).join('\n  ')}
  <text x="88" y="980" font-family="system-ui,Noto Sans KR,sans-serif" font-size="26" fill="${c.sub}">${esc(site?.title || cardTitle)} · ${index + 1}/${total}</text>
</svg>`;
}

/** LLM으로 슬라이드 생성 */
export async function generateSlides({ topic, keyword, site, count = 5 }) {
  const { data } = await chatJson({
    model: process.env.MODEL_WRITER || 'openai/gpt-4o-mini',
    messages: [
      { role: 'system', content: CARD_SYSTEM },
      {
        role: 'user',
        content: JSON.stringify(
          {
            topic: topic || `${site?.title || ''} ${keyword || ''}`.trim(),
            keyword: keyword || '',
            site: site ? { title: site.title, description: site.description, keywords: normalizedKeywords(site).map((k) => k.keyword) } : null,
            count,
          },
          null,
          2
        ),
      },
    ],
    temperature: 0.6,
    maxTokens: 3000,
  });
  const slides = Array.isArray(data.slides) ? data.slides.slice(0, count) : [];
  if (!slides.length) throw new Error('카드뉴스 슬라이드 생성 실패');
  return { title: data.title || topic || '카드뉴스', slides };
}

/**
 * 카드뉴스 생성 실행
 */
export async function createCardNews({ slug, topic, keyword, count = 5, style = 'bold', name, slides, render = true }) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const cardName = String(name || `card-${Date.now().toString(36)}`).replace(/[^a-zA-Z0-9_-]/g, '');
  let cardTitle = topic || keyword || site.title || '카드뉴스';
  let slideList = Array.isArray(slides) && slides.length ? slides : null;

  if (!slideList) {
    const gen = await generateSlides({ topic, keyword, site, count });
    cardTitle = gen.title;
    slideList = gen.slides;
  } else {
    if (topic) cardTitle = topic;
  }

  const dir = path.join(site.dir, 'cards', cardName);
  ensureDir(dir);
  const files = [];
  const total = slideList.length;
  for (let i = 0; i < total; i++) {
    const slide = slideList[i];
    if (render) {
      const htmlFile = path.join(dir, `slide-${String(i + 1).padStart(2, '0')}.html`);
      fs.writeFileSync(htmlFile, renderSlideHtml({ slide, index: i, total, style, site, cardTitle }), 'utf8');
      const svgFile = path.join(dir, `slide-${String(i + 1).padStart(2, '0')}.svg`);
      fs.writeFileSync(svgFile, renderSlideSvg({ slide, index: i, total, style, site, cardTitle }), 'utf8');
      files.push(path.basename(htmlFile), path.basename(svgFile));
    }
  }

  const meta = {
    slug,
    name: cardName,
    title: cardTitle,
    topic: topic || '',
    keyword: keyword || '',
    style: STYLES[style] ? style : 'bold',
    count: total,
    slides: slideList,
    files,
    dir,
    createdAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(dir, 'card.json'), JSON.stringify(meta, null, 2), 'utf8');

  // 인덱스(사이트 카드 목록)
  const indexFile = path.join(site.dir, 'cards', 'index.json');
  let index = [];
  try { index = JSON.parse(fs.readFileSync(indexFile, 'utf8')); } catch { index = []; }
  index = index.filter((x) => x.name !== cardName);
  index.unshift({ name: cardName, title: cardTitle, style: meta.style, count: total, createdAt: meta.createdAt, topic: meta.topic, keyword: meta.keyword });
  fs.writeFileSync(indexFile, JSON.stringify(index, null, 2), 'utf8');

  log.info('카드뉴스 생성', { slug, name: cardName, count: total, style: meta.style });
  return {
    slug,
    name: cardName,
    title: cardTitle,
    style: meta.style,
    count: total,
    slides: slideList,
    files,
    htmlPath: path.join(dir, 'slide-01.html'),
  };
}

export function listCards(slug) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const indexFile = path.join(site.dir, 'cards', 'index.json');
  try {
    return { slug, cards: JSON.parse(fs.readFileSync(indexFile, 'utf8')) };
  } catch {
    return { slug, cards: [] };
  }
}

export function getCard(slug, name) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  const file = path.join(site.dir, 'cards', String(name).replace(/[^a-zA-Z0-9_-]/g, ''), 'card.json');
  if (!fs.existsSync(file)) throw new Error('카드뉴스 없음: ' + name);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}
