import fs from 'node:fs';
import { parse, serialize } from 'parse5';
import { cfg } from './env.js';
import { getSite, saveSite } from './sites.js';
import { listTemplates } from './templates.js';
import { renderPage } from './builder.js';
import { designPath, importDesigns, listDesigns, ZIP_LIMIT } from './design-library.js';

async function readZip(req) {
  if (!req.headers['content-type']?.startsWith('application/zip')) throw new Error('ZIP 파일을 선택하세요.');
  if (Number(req.headers['content-length']) > ZIP_LIMIT) throw new Error('ZIP은 20MB까지 지원합니다.');
  const parts = [];
  let size = 0;
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    if ((size += chunk.length) > ZIP_LIMIT) throw new Error('ZIP은 20MB까지 지원합니다.');
    parts.push(chunk);
  }
  return Buffer.concat(parts);
}

function findSite(slug) {
  if (!slug) return null;
  if (!/^[a-z0-9가-힣._-]+$/i.test(slug) || /^\.+$/.test(slug)) throw new Error('사이트 ID를 확인하세요.');
  const site = getSite(slug);
  if (!site) throw new Error('사이트를 찾을 수 없습니다.');
  return site;
}

export function inertPreview(html) {
  const doc = parse(html);
  function clean(node) {
    if (!node.childNodes) return;
    node.childNodes = node.childNodes.filter(child => {
      if (['script','base','link','iframe','object','embed','form','meta','template'].includes(child.tagName)) return false;
      if (child.attrs) child.attrs = child.attrs.filter(a => !/^on|^(href|srcset|action|ping|target|srcdoc)$/i.test(a.name));
      clean(child);
      return true;
    });
  }
  clean(doc);
  const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
  return serialize(doc).replace(/<head\b[^>]*>/i, '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '"><meta name="viewport" content="width=device-width,initial-scale=1">');
}

function preview(params) {
  const name = params.get('name') || '';
  if (name.startsWith('ref-')) return inertPreview(fs.readFileSync(designPath(name),'utf8'));
  if (!listTemplates().some(t => t.name === name)) throw new Error('템플릿을 선택하세요.');
  const site = findSite(params.get('slug'));
  const brand = params.get('brand')?.trim().slice(0,80) || '스튜디오 온';
  const keyword = params.get('keyword')?.trim().slice(0,80) || '공간 디자인';
  const sample = {slug:'/', title:brand + ' | ' + keyword, description:'매일 사용하는 공간을 새롭게 바라봅니다. 첫 상담부터 완성까지, 생활에 맞춘 디자인을 함께 만들어 갑니다.',
    cta:'상담 안내', ctaHref:'#section-2', sections:[
      {heading:'우리의 작업 방식',body:'먼저 일상에서 불편한 점과 바꾸고 싶은 모습을 듣습니다. 꼭 필요한 변화를 찾고 공간에 어울리는 소재와 색을 제안합니다.'},
      {heading:'첫 상담 준비하기',body:'생각해 둔 일정과 공간 사진을 준비해 주세요. 구체적인 계획은 상담에서 함께 정리합니다.'},
    ],faq:[{q:'처음부터 도면이 필요한가요?',a:'기본적인 공간 사진만 있어도 시작할 수 있습니다.'}]};
  const model = site || {slug:'sample',businessName:brand,title:brand,pages:[sample],meta:{primaryKeyword:keyword}};
  const page = model.pages?.find(p => p.slug === '/') || model.pages?.[0] || {slug:'/',sections:model.sections};
  return inertPreview(renderPage({...model,template:name},page,'',{preview:true}));
}

let importing = false;
export async function designRequest(req, res, url, json, authorized) {
  const { origin, host } = req.headers;
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
  const api = url.pathname.startsWith('/api/');
  if ((api && !authorized(req)) || (!local && (!api || !cfg('API_TOKEN'))) || req.headers['x-bulksite-design'] !== '1' ||
      (origin && ![`http://${host}`, `https://${host}`].includes(origin))) {
    return json(res,403,{error:'로컬 대시보드에서 열거나 API 토큰을 설정하세요.'});
  }
  res.setHeader('Cache-Control','no-store');
  const action = url.pathname.split('/')[3];
  const params = url.searchParams;
  try {
    if (!action && req.method === 'GET') return json(res,200,{templates:listTemplates(),references:listDesigns().filter(d=>d.kind==='reference')});
    if (action === 'preview' && req.method === 'GET') return json(res,200,{html:preview(params)});
    if (action === 'attach' && req.method === 'POST') {
      const site = findSite(params.get('slug'));
      const name = params.get('name');
      if (!site || !name?.startsWith('ref-')) throw new Error('사이트와 레퍼런스를 선택하세요.');
      designPath(name);
      saveSite({...site,designReference:name});
      return json(res,200,{ok:true});
    }
    if (action === 'import' && req.method === 'POST') {
      if (importing) return json(res,409,{error:'다른 ZIP을 처리하고 있습니다. 잠시 후 다시 시도하세요.'});
      importing = true;
      try {
        return json(res,201,await importDesigns(await readZip(req),params.get('kind')));
      } finally {
        importing = false;
      }
    }
    return json(res,404,{error:'지원하지 않는 요청입니다.'});
  } catch (e) {
    return json(res,400,{error:e.code?.startsWith('E') ? '파일을 읽을 수 없습니다. UTF-8과 ZIP 형식을 확인하세요.' : String(e.message).slice(0,240)});
  }
}
