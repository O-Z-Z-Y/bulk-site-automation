import fs from 'node:fs';
import path from 'node:path';
import { decodeHTML } from 'entities';
import { ROOT } from './env.js';
import { escapeHtml } from './files.js';

const read = file => fs.readFileSync(path.join(ROOT,'templates','components',file),'utf8');
const styles = read('topics.css');
export const controls = read('topics.js');
const icons = [
  '<rect x="16" y="6" width="33" height="53" rx="8" class="solid"/><rect x="20" y="11" width="25" height="40" rx="4" fill="white"/><path d="M28 14h9" stroke="#c5d4ff" stroke-width="3" fill="none"/><circle cx="43" cy="39" r="13" fill="#36cfa5"/><path d="m37 39 4 4 8-8" fill="none" stroke="white" stroke-width="3.5"/>',
  '<path class="solid" d="M12 14a6 6 0 0 1 6-6h30a5 5 0 0 1 5 5v44l-7-5-7 5-7-5-7 5-7-5-6 5Z"/><path d="M22 20h21M22 29h21M22 38h12" fill="none" stroke="white" stroke-width="3.5"/><circle cx="46" cy="43" r="9" fill="#ffc452"/>',
  '<rect class="solid" x="7" y="14" width="50" height="42" rx="9"/><rect x="11" y="25" width="42" height="27" rx="5" fill="#fff"/><path d="M19 10v9M44 10v9" stroke="#39476b" stroke-width="5" fill="none"/><path d="M20 34h4m7 0h4m7 0h1M20 43h4m7 0h4" stroke="#f69332" stroke-width="4" fill="none"/>',
  '<rect class="solid" x="6" y="14" width="52" height="36" rx="8"/><path d="M8 24h48" stroke="#4f3b9f" stroke-width="7" fill="none"/><rect x="13" y="33" width="10" height="8" rx="2" fill="#ffe17c"/><path d="M37 41h12" fill="none" stroke="white" stroke-width="3.5"/>',
  '<circle class="solid" cx="28" cy="27" r="21"/><circle cx="28" cy="27" r="15" fill="#fff"/><path d="m42 43 11 12" stroke="#354575" stroke-width="9" fill="none"/><path d="M21 28a9 9 0 0 1 9-9" stroke="#a4c3ff" stroke-width="4" fill="none"/>',
  '<path d="M32 5 55 14V30Q55 48 32 60Q9 48 9 30V14Z" class="solid"/><path d="m21 30 7 7 15-15" stroke-width="5" fill="none" stroke="white"/>',
  '<path d="M6 32a26 26 0 1 1 52 0" fill="none" stroke="#314768" stroke-width="6"/><path d="M53 36q0 20-20 20" stroke="#314768" stroke-width="4" fill="none"/><rect class="solid" x="4" y="25" width="14" height="23" rx="7"/><rect class="solid" x="46" y="25" width="14" height="23" rx="7"/><circle class="solid" cx="31" cy="55" r="6"/>',
  '<path d="M9 21h47v31q0 5-5 5H14q-5 0-5-5Z" class="solid"/><path d="M10 21h46" stroke="#514392" stroke-width="4" fill="none"/><rect x="5" y="9" width="54" height="13" rx="4" class="solid"/><path d="M25 33h14" fill="none" stroke="white" stroke-width="3.5"/>',
];

const arrow = '<svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linecap="round" stroke-width="1.9"><path d="M5 12h14m-7-7 7 7-7 7"/></svg>';

function icon(i) {
  const id = 'card-gloss-' + i;
  const shape = icons[i % icons.length];
  const gloss = [...shape.matchAll(/<(?:path|rect|circle) [^>]*class="solid"[^>]*\/>/g)]
    .map(([el])=>el.replace('class="solid"','fill="url(#'+id+')"')).join('');
  return `<svg class="topic-icon" viewBox="0 0 64 64" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round">
    <defs><linearGradient id="${id}" x1="0" y1="0" x2=".42" y2="1"><stop stop-color="#fff" stop-opacity=".4"/><stop offset=".54" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#151e5e" stop-opacity=".17"/></linearGradient></defs>
    <g transform="rotate(${i%2 ? 9 : -9} 32 32)" style="filter:drop-shadow(0 5px 3px #2f3b7626)">${shape}${gloss}</g>
  </svg>`;
}

export function plainText(html) {
  return decodeHTML(String(html || '').replace(/<[^>]*>/g,' ')).replace(/\s+/g,' ').trim();
}

function card({heading,id,summary,html}, i) {
  const text = plainText(summary || html);
  const detail = text.length > 58 ? text.slice(0,57).trimEnd()+'…' : text;
  return `<a href="#${id}" class="topic-card">
    <span class="topic-top" data-number="${String(i+1).padStart(2,"0")}">${icon(i)}<span class="topic-goto" aria-hidden="true">${arrow}</span></span>
    <strong>${escapeHtml(heading)}</strong>${detail ? '<span class="topic-note">'+escapeHtml(detail)+'</span>' : ''}
  </a>`;
}

// Markers keep ZIP input script-free. Only the renderer supplies controls.
export function withTopics(template, sections, faq) {
  const marker = '<div data-topic-carousel=""></div>';
  // Compatibility with the first Still / Orbit / Bloom archives.
  if (!template.includes(marker) && template.includes('<div class="hero">')) {
    const start = '<div class="wrap" id="content">';
    template = template.replace(start,marker+start);
  }
  if (!template.includes(marker)) return { template, rail:'' };
  const items = sections.filter(s=>s.heading);
  if (faq.length && template.includes('id="faq"')) {
    items.push({heading:'자주 묻는 질문',id:'faq',summary:faq[0].q});
  }
  if (items.length < 2) return {template:template.replace(marker,''),rail:''};
  return {
    template:template.replace(marker,'{{{topicCarousel}}}').replace('</head>','<style>'+styles+'</style></head>').replace('</body>','<script>'+controls+'</script></body>'),
    rail:`<section class="topic-rail" id="topics" aria-label="주제별 바로가기" aria-roledescription="캐러셀">
      <div class="topic-head"><h2>주제별로 살펴보기</h2>
        <div class="topic-tools" hidden><span class="topic-count" aria-live="polite"></span>
          <button class="topic-prev" type="button" aria-label="이전 주제" aria-controls="topic-list" disabled>${arrow}</button>
          <button class="topic-next" type="button" aria-label="다음 주제" aria-controls="topic-list">${arrow}</button>
        </div>
      </div>
      <div class="topic-list" id="topic-list" tabindex="0" role="group" aria-label="좌우 화살표로 주제 탐색">${items.map(card).join('')}</div>
      <div class="topic-progress" hidden></div>
    </section>`,
  };
}
