import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import test from 'node:test';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';

test('a local ZIP, brand, keywords and site ID survive conflicting model suggestions',async t=>{
  const dir = fs.mkdtempSync(path.resolve('.test-design-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  for (const name of ['src','templates']) fs.cpSync(path.resolve(name),path.join(dir,name),{recursive:true});
  const load = file=>import(pathToFileURL(path.join(dir,'src',file)));
  process.env.OPENROUTER_BASE_URL = 'https://mock.invalid';
  process.env.OPENROUTER_API_KEY = 'fixture';
  process.env.TELEGRAM_ENABLED = 'false';
  const calls = [];
  t.mock.method(globalThis,'fetch',async (url,options)=>{
    assert.equal(url,'https://mock.invalid/chat/completions');
    const input = JSON.parse(JSON.parse(options.body).messages[1].content);
    calls.push(input);
    const result = input.missing ? {
      sections:Array.from({length:input.missing.sections},(_,i)=>({heading:'추가 안내 '+i,body:'추가 본문 '+i})),
      faq:Array.from({length:input.missing.faq},(_,i)=>({q:'질문 '+i,a:'답변 '+i})),
    } : input.brief ? {slug:'another',template:'clean',title:'기획안',seo:{primaryKeyword:'임의의 단어'}} :
      input.plan ? {pages:[{slug:'/',title:'작업실',sections:[{heading:'소개',body:'테스트 본문'}]}]} : {issues:[]};
    return Response.json({choices:[{message:{content:JSON.stringify(result)}}]});
  });
  const {importDesigns} = await load('design-library.js');
  async function put(kind,name,body) {
    const writer = new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false});
    await writer.add(name,new TextReader(body));
    return (await importDesigns(await writer.close(),kind)).items[0].name;
  }
  const template = await put('template','비공개.html','<h1>{{brand}}</h1><p>{{primaryKeyword}}</p>{{#sections}}{{{html}}}{{/sections}}');
  const designReference = await put('reference','개인자료.txt','로컬 자료');
  const {runPipeline} = await load('agents/team.js');
  const brief = {name:'온결 & 주방',keywords:'주방 가구, 주방 가구\n가구 디자인',createOnly:true,template,designReference};
  const request = {slug:'chosen-site',brief,skipDeploy:true};
  await runPipeline(request);
  const {getSite} = await load('sites.js');
  const site = getSite(request.slug);
  assert.equal(site.template,template);
  assert.equal(site.businessName,brief.name);
  assert.equal(site.designReference,designReference);
  assert.equal(site.deploy,undefined);
  assert.deepEqual(site.keywords.map(k=>k.keyword),['주방 가구','가구 디자인']);
  assert.equal(site.meta.primaryKeyword,'주방 가구');
  assert.equal(calls[1].plan.businessName,brief.name);
  assert.equal(calls[1].plan.seo.primaryKeyword,'주방 가구');
  assert.doesNotMatch(JSON.stringify(calls),/개인자료|로컬 자료|비공개|ref-[a-f0-9]{20}|zip-[a-f0-9]{20}/);
  const html = fs.readFileSync(path.join(site.dir,'dist','index.html'),'utf8');
  assert.match(html,/<h1>온결 &amp; 주방<\/h1><p>주방 가구<\/p><p>테스트 본문<\/p>/);
  await assert.rejects(runPipeline(request),/이미 등록/);
  assert.equal(calls.length,4);
  assert.deepEqual(calls[2].missing,{sections:7,faq:6});
  assert.equal(site.pages[0].sections.length,8);
  assert.equal(site.pages[0].faq.length,6);
  assert.equal(site.faq.length,6);
  assert.match(html,/추가 본문 6/);
  const {trackDeployment} = await load('deployers/history.js');
  for (const state of ['ready','processing','error']) {
    await trackDeployment({slug:site.slug,provider:'netlify'},async()=>({provider:'netlify',state}));
  }
  assert.deepEqual(getSite(site.slug).deployHistory.map(t=>t.status),['done','unknown','failed']);
});
