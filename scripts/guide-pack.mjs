// Build the local ZIPs by exercising the same importer and renderer as the dashboard.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { ZipWriter, TextReader, Uint8ArrayWriter, Uint8ArrayReader } from '@zip.js/zip.js';
import { chromium } from 'playwright';
import { ROOT } from '../src/env.js';
import { editions, sampleSite } from '../src/guide-samples.js';
import { renderPageSource, topicJpeg } from '../src/builder.js';
import { importDesigns, designPath } from '../src/design-library.js';

const output = path.resolve(process.argv[2] || 'state/guide-pack');
fs.mkdirSync(output,{recursive:true});
const read = file => fs.readFileSync(path.join(ROOT,'templates','guides',file),'utf8').replaceAll('\r\n','\n');
async function archive(entries,name) {
  const zip = new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false,extendedTimestamp:false,lastModDate:new Date('2026-01-01T00:00:00Z')});
  for (const [key,data] of entries) await zip.add(key,typeof data === 'string' ? new TextReader(data) : new Uint8ArrayReader(data));
  const bytes = await zip.close();
  fs.writeFileSync(path.join(output,name+'.zip'),bytes);
  return bytes;
}
const all = [], refs = [], previews = [], originals = [];
for (const d of editions) {
  const files = [
    [d.name+'/index.html',read('index.html').replace('EDITION',d.key)],
    [d.name+'/guide.css',read('common.css')+'\n'+read(d.key+'.css')],
    [d.name+'/cover.svg',read(d.key+'.svg')]
  ];
  await archive(files,d.key);
  all.push(...files);
}
const zip = await archive(all,'Guide_Templates');
const tmp = fs.mkdtempSync(path.join(output,'.build-'));
const browser = await chromium.launch({headless:true,channel:process.env.CHROME_CHANNEL || 'chrome',args:['--disable-background-networking']});
try {
  const {items} = await importDesigns(zip,'template',tmp);
  const page = await browser.newPage({locale:'ko-KR',reducedMotion:'reduce',hasTouch:true});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror',err=>errors.push(err.message));
  await page.route('**/*',r=>{errors.push(r.request().url().slice(0,50));return r.abort();});
  for (const [i,{key,name}] of editions.entries()) {
    const site = sampleSite(editions[i]);
    const tpl = fs.readFileSync(designPath(items[i].name,tmp),'utf8');
    const images = new Map();
    const html = renderPageSource(site,site.pages[0],'',tpl,{preview:true,images}).replace('class="logo" href="/"','class="logo" href="#top"');
    assert(!html.includes('{{'));
    assert.equal(images.size,9);
    for (const [j,svg] of [...images.values()].entries()) {
      const label = site.pages[0].sections[j]?.caption || '자주 묻는 질문';
      originals.push([name+'/'+String(j+1).padStart(2,'0')+' '+label+'.jpg',await topicJpeg(svg)]);
    }
    fs.writeFileSync(path.join(output,key+'.html'),html);
    previews.push({key,name,html:Buffer.from(html).toString('base64')});
    for (const [width,height,kind] of [[1440,965,'PC'],[390,844,'Mobile'],[320,680],[540,890],[768,990],[1024,900]]) {
      await page.setViewportSize({width,height});
      await page.setContent(html);
      await page.evaluate(async()=>{
        await Promise.all([...document.images].map(img=>img.decode()));
        await document.fonts.ready;
        scrollTo(0,0);
      });
      await page.waitForSelector('.topic-next:enabled',{timeout:2200});
      const info = await page.evaluate(()=>({
        width:document.documentElement.scrollWidth,
        linked:[...document.querySelectorAll('a[href^="#"]')].every(a=>document.getElementById(a.hash.slice(1))),
        before:document.querySelector('.topic-rail').previousElementSibling.className,
        stories:document.querySelectorAll('.story').length,
        cards:document.querySelectorAll('.topic-card').length,
        squares:[...document.querySelectorAll('.topic-card figure > img')].filter(img=>{
          const rect = img.getBoundingClientRect(), label = img.nextElementSibling;
          return img.alt && img.naturalWidth === 800 && img.naturalHeight === 800 &&
            rect.width > 90 && Math.abs(rect.width-rect.height) < 1 &&
            label.tagName === 'FIGCAPTION' && label.textContent.trim() && label.getBoundingClientRect().top >= rect.bottom;
        }).length,
        questions:document.querySelectorAll('summary').length,
      }));
      assert.deepEqual(info,{width,linked:true,before:'hero',stories:8,cards:9,squares:9,questions:6},key+' '+width);
      if (kind) {
        if (kind === 'PC') previews.at(-1).cover = (await page.screenshot({type:'jpeg',quality:78})).toString('base64');
        const jpg = await page.screenshot({type:'jpeg',quality:90,fullPage:true});
        refs.push([name+' · 정사각 · '+kind+'.jpg',jpg]);
        await page.screenshot({path:path.join(output,key+'-'+kind+'.png')});
      }
      await page.locator('.topic-next').click();
      await page.waitForFunction(()=>document.querySelector('.topic-list').scrollLeft > 50);
      await page.locator('.topic-prev').click();
      await page.waitForFunction(()=>document.querySelector('.topic-list').scrollLeft < 2);
      await page.locator('.topic-card').first().focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.evaluate(()=>document.activeElement.hash),'#section-2');
      await page.locator('.topic-card').nth(1).click();
      assert.equal(await page.evaluate(()=>location.hash),'#section-2');
      await page.locator('summary').first().click();
      assert.equal(await page.locator('.answer').first().isVisible(),true);
      await page.evaluate(()=>history.replaceState(null,'',location.href.split('#')[0]));
    }
    console.log(key,'OK · 6 sizes');
  }
  assert.deepEqual(errors,[]);
  await archive(originals,'Guide_Images');
  const screenshots = await archive(refs,'Guide_References');
  assert.equal((await importDesigns(screenshots,'reference',tmp)).items.length,editions.length * 2);
  const collection = read('gallery.html').replace('/*PAGES*/',JSON.stringify(previews));
  fs.writeFileSync(path.join(output,'index.html'),collection);
  await page.setContent(collection);
  const frame = page.frameLocator('iframe');
  for (let i=0;i<editions.length;i++) {
    await page.locator('.tile button').nth(i).click();
    await frame.locator('body.'+editions[i].key).waitFor({timeout:3000});
    await frame.locator('.topic-card').first().click();
    await page.frames()[1].waitForFunction(()=>location.hash==='#section-1',null,{timeout:3000});
    assert.equal(await frame.locator('.story').count(),8);
    await page.locator('#phone').click();
    assert.equal(await frame.locator('body').evaluate(()=>innerWidth),390);
    await page.locator('#back').click();
  }
  assert.deepEqual(errors,[]);
  console.log('Gallery OK ·',editions.length,'templates');
} finally {
  await browser.close();
  fs.rmSync(tmp,{recursive:true,force:true});
}
