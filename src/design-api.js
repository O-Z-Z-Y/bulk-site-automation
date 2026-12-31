import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { editions, sampleSite, businessPreview } from './guide-samples.js';
import { controls } from './topics.js';
import { parse, serialize } from 'parse5';
import { cfg } from './env.js';
import { getSite, saveSite } from './sites.js';
import { listTemplates } from './templates.js';
import { renderPage } from './builder.js';
import { designPath, importDesigns, listDesigns, ZIP_LIMIT } from './design-library.js';

const guideCovers = new Map(editions.map(({key,name,color},index) => {
  const file = new URL('../templates/guides/' + key + '.svg',import.meta.url);
  return [name,{order:index+1,background:color,src:'data:image/svg+xml;base64,' + fs.readFileSync(file).toString('base64')}];
}));

function catalog() {
  const templates = listTemplates().map(t => ({...t,guide:guideCovers.get(t.label)}));
  const references = listDesigns().filter(d => d.kind === 'reference').map(d => {
    const name = d.label.replace(/ · (PC|Mobile)$/, '');
    const square = name.endsWith(' · 정사각');
    const guide = guideCovers.get(name.replace(/ · 정사각$/, ''));
    return {...d,order:guide && guide.order + (square ? 0 : editions.length)};
  });
  return {templates,references};
}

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

export function inertPreview(html, interactive = false) {
  const doc = parse(html);
  function clean(node) {
    if (!node.childNodes) return;
    node.childNodes = node.childNodes.filter(child => {
      if (['script','base','link','iframe','object','embed','form','meta','template'].includes(child.tagName)) return false;
      const href = child.attrs?.find(a=>a.name === 'href')?.value;
      if (interactive && child.tagName === 'a' && /^#[a-zA-Z][a-zA-Z0-9_-]*$/.test(href)) {
        child.attrs.push({name:'data-preview-jump',value:href.slice(1)},{name:'tabindex',value:'0'},{name:'role',value:'link'});
      }
      if (child.attrs) child.attrs = child.attrs.filter(a => !/^on|^(href|srcset|action|ping|target|srcdoc)$/i.test(a.name));
      clean(child);
      return true;
    });
  }
  clean(doc);
  // The sandbox has no same-origin access. Only this server's controls receive a fresh nonce.
  const nonce = randomBytes(20).toString('base64');
  const script = interactive ? '<script nonce="'+nonce+'">'+controls+`
  function jump(event) {
    if (event.type === 'keydown' && event.key !== 'Enter') return;
    const link = event.target.closest('a[data-preview-jump]');
    if (!link) return;
    event.preventDefault();
    document.getElementById(link.dataset.previewJump)?.scrollIntoView({block:'start'});
  }
  document.addEventListener('click',jump);
  document.addEventListener('keydown',jump);
  </script>` : '';
  const policy = (interactive ? "script-src 'nonce-"+nonce+"'; " : '') + "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
  return serialize(doc).replace('</body>',()=>script+'</body>').replace(/<head\b[^>]*>/i, '<head><meta http-equiv="Content-Security-Policy" content="' + policy + '"><meta name="viewport" content="width=device-width,initial-scale=1">');
}

function preview(params) {
  const name = params.get('name') || '';
  if (name.startsWith('ref-')) return inertPreview(fs.readFileSync(designPath(name),'utf8'));
  const template = listTemplates().find(t => t.name === name);
  if (!template) throw new Error('템플릿을 선택하세요.');
  const site = findSite(params.get('slug'));
  const brand = params.get('brand')?.trim().slice(0,80);
  const keyword = params.get('keyword')?.trim().slice(0,80);
  const edition = editions.find(d => d.name === template.label);
  const billing = keyword ? /결제|청구|콘텐츠이용료|정보이용료|구독/.test(keyword) : Boolean(edition);
  const model = site || (billing ? sampleSite(edition,brand,keyword) : businessPreview(brand,keyword));
  const page = model.pages?.find(p => p.slug === '/') || model.pages?.[0] || {slug:'/',sections:model.sections};
  return inertPreview(renderPage({...model,template:name},page,'',{preview:true}),true);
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
    if (!action && req.method === 'GET') return json(res,200,catalog());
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
