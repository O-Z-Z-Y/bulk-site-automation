import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { listDesigns, designPath, importDesigns, ZIP_LIMIT } from '../src/design-library.js';
import { inertPreview } from '../src/design-api.js';
import { renderTemplate } from '../src/template.js';

async function archive(entries) {
  const out = new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false});
  for (const [name,body] of entries) await out.add(name,new TextReader(body));
  return out.close();
}

function temporary(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'design-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
const slot = '<div>{{#sections}}<h2>{{heading}}</h2>{{{html}}}{{/sections}}</div>';
test('ZIP imports Korean paths, shared styles and image files as portable templates',async t=>{
  const dir = temporary(t);
  const pack = await archive([
    ['폴더/가게/index.html','<link rel="stylesheet" href="../css/a.css"><h1>{{brand}}</h1>'+slot],
    ['폴더/css/a.css','body{background-image:url(../cover.png)}'],
    ['폴더/cover.png','fixture'],
    ['폴더/회사.html','<img src="cover.png">'+slot],
  ]);
  const {items} = await importDesigns(pack,'template',dir);
  assert.deepEqual(items.map(i=>i.label),['가게','회사']);
  const second = await importDesigns(pack,'template',dir);
  assert.equal(second.duplicate,true);
  assert.deepEqual(listDesigns(dir),items);
  const source = fs.readFileSync(designPath(items[0].name,dir),'utf8');
  const output = renderTemplate(source, {brand:'A & B',sections:[{heading:'인사',html:'<p>안녕하세요</p>'}]});
  assert.match(output,/A &amp; B/);
  assert.match(output,/인사<\/h2><p>안녕하세요<\/p>/);
  assert.match(output,/url\("data:image\/png;base64,/);
  assert.match(output,/rel="canonical"/);
  assert.doesNotMatch(output,/\{\{|ga4Id|googletagmanager/);
});
test('Overlapping ZIPs reuse matching entries while retaining modified editions',async t=>{
  const dir = temporary(t);
  const a = ['A/index.html','<link rel="stylesheet" href="style.css">'+slot];
  const style = ['A/style.css','body{color:red}'];
  const b = ['B/index.html',slot];
  const first = await importDesigns(await archive([a,style]),'template',dir);
  const pack = await archive([a,style,b]);
  const expanded = await importDesigns(pack,'template',dir);
  assert.equal(expanded.added,1);
  assert.deepEqual(expanded.items[0],first.items[0]);
  assert.deepEqual((await importDesigns(pack,'template',dir)).items,expanded.items);
  assert.equal((await importDesigns(await archive([b]),'template',dir)).added,0);
  assert.equal(listDesigns(dir).length,2);
  const modified = await importDesigns(await archive([a,[style[0],'body{color:blue}']]),'template',dir);
  assert.equal(modified.added,1);
  assert.notEqual(modified.items[0].name,first.items[0].name);
  assert.match(fs.readFileSync(designPath(first.items[0].name,dir),'utf8'),/color:red/);
  assert.equal(listDesigns(dir).length,3);
});

test('Bad paths, active content, template expansion, broken files and oversize archives leave no partial imports',async t=>{
  const dir = temporary(t);
  const bad = [['../evil.html',slot],['bad.js','alert(1)'],['none.html','<p>no slot</p>'],['active.html',slot+'<script>bad()</script>'],
    ['event.html', slot+'<div onclick="bad()">ok</div>'],['missing.html',slot+'<img src="none.png">'],
    ['repeat.html','{{#faq}}'+slot+'{{/faq}}'],['external.html',slot+'<link rel="stylesheet" href="https://example.org/">'],
    ['duplicate.HTML',slot]];
  for (const entry of bad) {
    const data = await archive([['duplicate.html',slot],entry]);
    await assert.rejects(importDesigns(data,'template',dir),undefined,entry[0]);
  }
  await assert.rejects(importDesigns(Buffer.alloc(ZIP_LIMIT+1),'reference',dir));
  await assert.rejects(importDesigns(Buffer.from('corrupted'),'template',dir));
  assert.deepEqual(fs.readdirSync(dir),[]);
  assert.throws(()=>designPath('../bad',dir));
});
test('reference previews are local, sandboxed, and never registered as templates',async t=>{
  const dir = temporary(t);
  const data = await archive([['note.txt','<script>alert(1)</script>'],['ref.html','<meta http-equiv="refresh" content="0;url=https://example.org"><script>bad()</script><a onclick="bad()" href="https://example.org">확인</a>']]);
  const {items} = await importDesigns(data,'reference',dir);
  for (const item of items) {
    assert.equal(item.kind,'reference');
    const preview = inertPreview(fs.readFileSync(designPath(item.name,dir),'utf8'));
    assert.match(preview,/Content-Security-Policy/);
    assert.doesNotMatch(preview,/<script|onclick|refresh|href=/i);
  }
})
