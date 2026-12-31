import fs from 'node:fs';
import path from 'node:path';
import { decodeHTML } from 'entities';
import { createHash } from 'node:crypto';
import { topicIllustrator, imageSize } from './topic-art.js';
import { ROOT } from './env.js';
import { escapeHtml } from './files.js';

const read = file => fs.readFileSync(path.join(ROOT,'templates','components',file),'utf8');
const styles = read('topics.css');
export const controls = read('topics.js');
const arrow = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.9"><path d="M5 12h14m-7-7 7 7-7 7"/></svg>';

export function plainText(html) {
  return decodeHTML(String(html || '').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim();
}

function caption(item) {
  const text = plainText(item.caption) || plainText(item.heading) || '상세 안내';
  const chars = Array.from(text);
  return chars.length > 26 ? chars.slice(0,25).join('').trimEnd() + '…' : text;
}

function card({id,name,src,alt}, i, microdata) {
  const scope = microdata ? ' itemprop="itemListElement" itemscope itemtype="https://schema.org/ListItem"' : '';
  return `<a href="#${id}" class="topic-card">
    <figure${scope}>
      <img${microdata?' itemprop="image"':''} src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" width="${imageSize}" height="${imageSize}">
      <figcaption${microdata?' itemprop="name"':''}>${escapeHtml(name)}</figcaption>
      ${microdata?'<meta itemprop="position" content="'+(i+1)+'">':''}
    </figure>
  </a>`;
}

// A preview is standalone. Published pages link to crawlable, content-addressed JPEG originals.
export function withTopics(template, sections, faq, {preview=false, images, canonical, structured=true} = {}) {
  const marker = '<div data-topic-carousel=""></div>';
  if (!template.includes(marker) && template.includes('<div class="hero">')) {
    const start = '<div class="wrap" id="content">';
    template = template.replace(start,marker+start);
  }
  if (!template.includes(marker)) return { template, rail:'' };
  const items = sections.filter(s=>s.heading);
  if (faq.length && template.includes('id="faq"')) {
    items.push({heading:'자주 묻는 질문',id:'faq'});
  }
  const illustrate = topicIllustrator(template);
  const slides = [];
  const labels = new Set();
  for (const item of items) {
    const label = caption(item);
    if (labels.has(label)) continue;
    const artwork = illustrate(item.heading,slides.length);
    if (!artwork) continue;
    labels.add(label);
    const {name,alt,svg} = artwork;
    const hash = createHash('sha256').update(svg).digest('hex').slice(0,16);
    const file = 'assets/topics/'+name+'-'+hash+'.jpg';
    const src = preview ? 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64') : '/' + file;
    slides.push({id:item.id,name:label,alt,src,file,svg});
  }
  if (slides.length < 2) return {template:template.replace(marker,''),rail:''};
  for (const {file,svg} of slides) images?.set(file,svg);

  // When the host is assigned after deployment, microdata resolves images on the actual origin.
  // Never give a crawler an invented hostname, an offline data URI, or a second ItemList.
  const publish = structured && !preview && !template.includes('schema.org/ItemList');
  const microdata = publish && !canonical;
  let topicListLd;
  if (publish && canonical) {
    topicListLd = JSON.stringify({
      '@context':'https://schema.org', '@type':'ItemList',
      itemListElement:slides.map(({name,src,id},i)=>({
        '@type':'ListItem', position:i+1, name, image:new URL(src,canonical).href, url:new URL('#'+id,canonical).href,
      })),
    }).replaceAll('<','\\u003c');
    template = template.replace('</head>','<script type="application/ld+json">{{{topicListLd}}}</script></head>');
  }
  const scope = microdata ? ' itemscope itemtype="https://schema.org/ItemList"' : '';
  return {
    topicListLd,
    template:template.replace(marker,'{{{topicCarousel}}}').replace('</head>','<style>'+styles+'</style></head>').replace('</body>','<script>'+controls+'</script></body>'),
    rail:`<section class="topic-rail" id="topics" aria-label="주제별 바로가기" aria-roledescription="캐러셀">
      <div class="topic-head"><h2>주제별로 살펴보기</h2>
        <div class="topic-tools" hidden><span class="topic-count" aria-live="polite"></span>
          <button class="topic-prev" type="button" aria-label="이전 주제" aria-controls="topic-list" disabled>${arrow}</button>
          <button class="topic-next" type="button" aria-label="다음 주제" aria-controls="topic-list">${arrow}</button>
        </div>
      </div>
      <div class="topic-list" id="topic-list" tabindex="0" role="group" aria-label="좌우 화살표로 주제 탐색"${scope}>${slides.map((slide,i)=>card(slide,i,microdata)).join('')}</div>
      <div class="topic-progress" hidden></div>
    </section>`,
  };
}
