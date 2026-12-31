import assert from 'node:assert/strict';
import test from 'node:test';
import { renderPage } from '../src/builder.js';

const pages = [
  {slug:'/', title:'파도 펜션 | 숙박 안내', description:'객실 & 요금 안내', cta:'예약 문의', ctaHref:'#contact',
    sections:[{heading:'객실 소개', body:'창문 너머 바다'}], faq:[{q:'입실 시간은?', a:'오후 3시입니다.'}]},
  {slug:'/rooms', title:'객실 안내', sections:[{heading:'예약 문의 방법', body:'<p>성수기 예약</p>'}]},
];
for (const template of ['local','clean','landing']) {
  test(template + ' · navigation, content, CTA and metadata', () => {
    const site = {slug:'beach', title:'파도 펜션', template, pages, ga4Id:'G-EXAMPLE', naverVerificationCode:'test-code'};
    const html = renderPage(site, pages[0], 'https://example.org');
    assert.equal(html.match(/<h1>/g).length, 1);
    assert.match(html, /<h1>파도 펜션\n숙박 안내<\/h1>/);
    assert.match(html, /<title>파도 펜션 \| 숙박 안내<\/title>/);
    assert.match(html, /객실 &amp; 요금 안내/);
    assert.match(html, /href="\/rooms#section-1"/);
    assert.match(html, /<summary>입실 시간은\?<\/summary>/);
    assert.match(html, /naver-site-verification/);
    assert.match(html, /gtag\('config', 'G-EXAMPLE'\)/);
    assert.match(html, /application\/ld\+json/);
    assert.match(html, /@media/);
    assert(!html.includes('{{'));
    const rooms = renderPage(site, pages[1], 'https://example.org');
    assert.match(rooms, /id="section-1"/);
    assert.match(rooms, /<p>성수기 예약<\/p>/);
    assert(!rooms.includes('<details>'));
    assert(!rooms.includes('class="action"'));
    const solo = renderPage({...site,pages:undefined}, {...pages[0],ctaHref:'tel:01000000000'}, 'https://example.org');
    assert.match(solo,/href="tel:01000000000"/);
    assert(!solo.includes('aria-label="페이지"'));
  });
}
