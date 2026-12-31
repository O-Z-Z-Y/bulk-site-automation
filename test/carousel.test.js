import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { sampleSite, editions } from '../src/guide-samples.js';
import { renderPage, renderPageSource } from '../src/builder.js';

function lists(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(([,data])=>JSON.parse(data)).filter(obj=>obj['@type']==='ItemList');
}

test('ten guide editions render distinct square images and captions in document order',()=>{
  const originals = new Set();
  for (const edition of editions) {
    const site = sampleSite(edition);
    const template = fs.readFileSync('templates/guides/index.html','utf8').replace('EDITION',edition.key);
    const images = new Map();
    const html = renderPageSource(site,site.pages[0],'https://example.org',template,{images});
    assert.equal(images.size,9);
    for (const name of images.keys()) originals.add(name);
    const [list] = lists(html);
    assert.equal(list.itemListElement.length,9);
    assert.doesNotMatch(html,/class="topic-(icon|note|top)"/);
    for (const [i,entry] of list.itemListElement.entries()) {
      const target = i===8 ? 'faq' : 'section-'+(i+1);
      const name = site.pages[0].sections[i]?.caption || '자주 묻는 질문';
      assert.deepEqual(entry,{'@type':'ListItem',position:i+1,name,
        image:'https://example.org/'+[...images.keys()][i],url:'https://example.org/#'+target});
      assert.ok(html.includes('<figcaption>'+name+'</figcaption>'));
    }
  }
  assert.equal(originals.size,90);
});

test('actual page build writes the 800px JPEG originals referenced by HTML and JSON-LD', async t=>{
  const dir = fs.mkdtempSync(path.resolve('.test-square-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for (const name of ['src','templates']) fs.cpSync(name,path.join(dir,name),{recursive:true});
  const {saveSite} = await import(pathToFileURL(path.join(dir,'src/sites.js')));
  const {buildSite} = await import(pathToFileURL(path.join(dir,'src/builder.js')));
  const site = sampleSite();
  site.customDomain = 'example.org';
  site.pages.push({...site.pages[0],slug:'/read'});
  saveSite(site);
  const {distDir} = await buildSite(site.slug);
  const jpgs = fs.readdirSync(path.join(distDir,'assets/topics'));
  assert.equal(jpgs.length,9);
  const html = fs.readFileSync(path.join(distDir,'read/index.html'),'utf8');
  const data = lists(html);
  assert.equal(data.length,1);
  const figures = [...html.matchAll(/<figure>\s*<img src="([^"]+)" alt="([^"]+)" width="800" height="800">\s*<figcaption>([^<]+)<\/figcaption>/g)];
  assert.equal(figures.length,9);
  assert.equal(new Set(figures.map(m=>m[1])).size,9);
  for (const [i,[,src,alt,caption]] of figures.entries()) {
    assert.match(src,/^\/assets\/topics\/[a-z]+-[0-9a-f]{16}\.jpg$/);
    assert.ok(alt.trim());
    const {format,width,height} = await sharp(path.join(distDir,src)).metadata();
    assert.deepEqual([format,width,height],['jpeg',800,800]);
    const entry = data[0].itemListElement[i];
    assert.equal(entry.image,'https://example.org'+src);
    assert.equal(entry.name,caption);
    assert.ok(entry.url.startsWith('https://example.org/read#'));
  }
});

test('standalone previews, unassigned hosts, and disabled metadata do not emit invalid URLs',()=>{
  const site = sampleSite(), page = site.pages[0];
  page.sections[0].caption = '&lt;/script&gt;&lt;img onerror=1&gt;';
  const standalone = renderPage(site,page,'',{preview:true});
  assert.match(standalone,/<figure>\s*<img src="data:image\/svg\+xml;base64,/);
  assert.deepEqual(lists(standalone),[]);
  const local = renderPage(site,page,'');
  assert.equal(local.match(/itemtype="https:\/\/schema.org\/ItemList"/g).length,1);
  assert.equal(local.match(/itemprop="image" src="\/assets\/topics\//g).length,9);
  const live = renderPage(site,page,'https://example.org');
  assert.doesNotMatch(live,/<\/script><img onerror/);
  assert.equal(lists(live)[0].itemListElement[0].name,'</script><img onerror=1>');
  site.meta.jsonLd = false;
  for (const host of ['','https://example.org']) {
    const html = renderPage(site,page,host);
    assert.doesNotMatch(html,/schema.org\/ItemList|application\/ld\+json/);
    assert.match(html,/src="\/assets\/topics\//);
  }
});

test('repeated captions and long lists never advertise duplicate images or hidden entries',()=>{
  const site = sampleSite();
  site.meta.schemaType = 'ItemList';
  site.pages[0].sections = Array.from({length:42},(_,i)=>({heading:'항목 '+Math.floor(i/2),body:'내용'}));
  const html = renderPage(site,site.pages[0],'https://example.org');
  assert.equal(lists(html).length,1);
  const entries = lists(html)[0].itemListElement;
  assert.equal(new Set(entries.map(x=>x.name)).size,entries.length);
  assert.equal(new Set(entries.map(x=>x.image)).size,entries.length);
  assert.equal(entries.length,html.match(/class="topic-card"/g).length);
  assert.ok(html.includes('id="section-42"'));
  assert.equal(entries.at(-1).url,'https://example.org/#faq');
});
