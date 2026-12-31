import test from 'node:test';
import assert from 'node:assert/strict';
import { renderPage, renderPageSource } from '../src/builder.js';
import { sampleSite } from '../src/guide-samples.js';
import { inertPreview } from '../src/design-api.js';
import { completeHome, contentCounts } from '../src/agents/home-content.js';
import { withTopics } from '../src/topics.js';

test('the built-in templates and previous ZIP layout get topic links under the hero',()=>{
  const site = sampleSite();
  for(const template of ['clean','landing','local']) {
    const html = renderPage({...site,template},site.pages[0],'',{preview:true});
    assert.match(html,/<\/div>\s*<section class="topic-rail"/);
    assert.equal(html.match(/class="topic-card"/g).length,9);
    for(let n=1;n<=8;n++) assert.match(html,new RegExp('href="#section-'+n+'" class="topic-card"'));
    assert.ok(html.includes('href="#faq" class="topic-card"'));
    assert.equal(html.match(/<details>/g).length,6);
    assert.doesNotMatch(html,/\{\{/);
  }
  const old = '<html><head></head><body><div class="hero">intro</div><div class="wrap" id="content">{{#sections}}<section id="{{id}}">{{heading}}</section>{{/sections}}</div></body></html>';
  assert.match(renderPageSource(site,site.pages[0],'',old),/intro<\/div><section class="topic-rail"/);
  assert.equal(withTopics(old,[],[]).rail,'');
  assert.equal(withTopics(old,[{heading:'하나'}],[]).rail,'');
});

test('card markup escapes untrusted headings and summary, previews only allow the built-in script',()=>{
  const site = sampleSite();
  site.pages[0].sections[0].heading = '<img onerror="bad()">';
  site.pages[0].sections[0].summary = '&lt;svg onload=bad()&gt;';
  const html = renderPage(site,site.pages[0],'');
  assert.match(html,/&lt;img onerror=/);
  assert.doesNotMatch(html,/<img onerror=|<svg onload=/);
  const preview = inertPreview(html.replace('</body>','<script>doSomething()</script></body>'),true);
  const token = preview.match(/script-src 'nonce-([^']+)'/)[1];
  assert.equal(preview.match(/<script /g).length,1);
  assert.ok(preview.includes('<script nonce="'+token+'">'));
  assert.match(preview,/data-preview-jump="section-1"/);
  assert.doesNotMatch(preview,/doSomething|googletagmanager| href=/);
  assert.doesNotMatch(inertPreview(html),/<script/);
});

test('preserve writer content and fill distinct planned material before requesting any additional copy',async ()=>{
  const site = sampleSite();
  const home = {slug:'/',sections:site.pages[0].sections.slice(0,3),faq:site.pages[0].faq.slice(0,4)};
  home.sections[0] = {...home.sections[0],body:'새로운 작성본'};
  const pages = [{slug:'/other',sections:[]},home];
  const res = await completeHome(pages,site,()=>assert.fail('unnecessary request'));
  assert.deepEqual(res,{});
  assert.deepEqual(contentCounts({pages}),{sections:8,faq:6});
  assert.equal(home.sections[0].body,'새로운 작성본');
  assert.equal(pages[0].sections.length,0);
});
test('insufficient supplementary responses do not create filler or repeat existing text',async()=>{
  const home = {slug:'/',sections:[{heading:'시작',body:'안내문'}],faq:[]};
  const result = await completeHome([home],{},async input=>{
    assert.deepEqual(input.missing,{sections:7,faq:6});
    return {data:{sections:[{heading:'시작!',body:'새 문장'},{heading:'제목',body:'<p>안내문</p>'}]}};
  });
  assert.equal(result.warning.severity,'warn');
  assert.equal(home.sections.length,1);
  assert.equal(home.faq.length,0);
});
