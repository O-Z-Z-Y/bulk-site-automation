import fs from 'node:fs';
import path, { posix } from 'node:path';
import { createHash } from 'node:crypto';
import { Uint8ArrayReader, ZipReader } from '@zip.js/zip.js';
import { parse, serialize } from 'parse5';
import { ROOT } from './env.js';
import { escapeHtml } from './files.js';

const LIBRARY = path.join(ROOT, 'state', 'design-library');
const MB = 1024 * 1024;
export const ZIP_LIMIT = 20 * MB;
const mime = { '.webp':'image/webp', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.png':'image/png',
  '.gif':'image/gif', '.avif':'image/avif', '.woff':'font/woff', '.woff2':'font/woff2', '.svg':'image/svg+xml' };
const ext = name => posix.extname(name).toLowerCase();
const image = name => mime[ext(name)]?.startsWith('image/');
const text = data => new TextDecoder('utf-8', { fatal: true }).decode(data);
const fail = message => { throw new Error(message); };
const packId = /^(zip|ref)-[a-f0-9]{20}$/;
const itemId = /^(zip|ref)-[a-f0-9]{20}-\d{1,3}$/;

async function unpack(bytes) {
  if (!bytes.length || bytes.length > ZIP_LIMIT) fail('20MB 이하의 ZIP을 선택하세요.');
  const reader = new ZipReader(new Uint8ArrayReader(bytes), {
    useWebWorkers:false, checkAmbiguity:true, checkSignature:true,
    normalizeFilename: name => name,
    decodeText(bytes, encoding) {
      if (encoding !== 'cp437') return;
      try { return text(bytes); } catch { return new TextDecoder('euc-kr').decode(bytes); }
    },
  });
  const files = new Map(), seen = new Set();
  let total = 0, count = 0;
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count > 250) fail('ZIP당 최대 250개 항목까지 지원합니다.');
      const name = entry.filename.normalize('NFC').replaceAll('\\','/').replace(/^(\.\/)+/, '');
      if (entry.encrypted || entry.symlink || (entry.externalFileAttributes >>> 16 & 0xf000) === 0xa000) fail('암호 또는 심볼릭 링크가 있는 ZIP은 지원하지 않습니다.');
      if (!name || name.length > 300 || /(^\/|[:\x00-\x1f]|(^|\/)\.\.(\/|$))/.test(name)) fail('잘못된 ZIP 경로입니다.');
      if (entry.directory || /(^|\/)(__MACOSX|\.DS_Store|Thumbs\.db|desktop\.ini)(\/|$)/i.test(name)) continue;
      if (seen.has(name.toLowerCase())) fail('압축 파일 안에 중복된 이름이 있습니다.');
      seen.add(name.toLowerCase());
      const size = entry.uncompressedSize;
      if (!Number.isSafeInteger(size) || size < 0 || size > 10 * MB || (total += size) > 50 * MB) fail('파일당 10MB, 압축 해제 후 합계 50MB까지 지원합니다.');
      if (!mime[ext(name)] && !/\.(html?|css|txt|md)$/i.test(name)) fail('지원하지 않는 파일입니다. ' + name);
      let written = 0;
      const chunks = [];
      await entry.getData(new WritableStream({ write(chunk) {
        if ((written += chunk.byteLength) > size) fail('ZIP의 파일 크기가 일치하지 않습니다.');
        chunks.push(Buffer.from(chunk));
      }}));
      if (written !== size) fail('압축이 손상되었습니다.');
      files.set(name, Buffer.concat(chunks));
    }
    return files;
  } finally {
    await reader.close();
  }
}

function resolveFile(files, source, url) {
  const ref = decodeURIComponent(url.split(/[?#]/)[0]).normalize('NFC');
  if (/^[a-z]+:|^[/\\]{2}/i.test(ref)) fail('외부 파일 대신 ZIP 안의 파일을 연결하세요. ' + source);
  const name = posix.normalize(ref.startsWith('/') ? ref.slice(1) : posix.join(posix.dirname(source), ref));
  if (!files.has(name)) fail('ZIP에 연결된 파일이 없습니다. ' + name);
  return name;
}

function validateSlots(html) {
  const stack = [];
  const slots = /\{\{(\{?)([#^/]?)([\w.]+)\}\}(\}?)/g;
  for (const match of html.matchAll(slots)) {
    const [,raw,op,key,close] = match;
    if (raw.length !== close.length) fail('템플릿 괄호를 확인하세요.');
    if (raw && (key !== 'html' || op || !stack.includes('sections'))) fail('본문 이외의 원본 HTML 변수는 허용되지 않습니다.');
    if (op === '/') {
      if (stack.pop() !== key) fail('변수 닫기 순서를 확인하세요. ' + key);
    } else if (op) {
      if (stack.includes(key) || stack.length >= 5 || (['sections','navigation','faq'].includes(key) && stack.some(k => ['sections','navigation','faq'].includes(k)))) fail('반복 항목을 중첩할 수 없습니다.');
      stack.push(key);
    }
  }
  if (stack.length || html.replace(slots,'').includes('{{')) fail('템플릿 변수 형식을 확인하세요.');
}

const allowed = new Set(('html head body title style main header nav footer section aside article div span a p b strong i em small mark time br hr img figure figcaption h1 h2 h3 h4 h5 h6 ul ol li dl dt dd table thead tbody tfoot tr th td caption blockquote q details summary address pre code sup sub s u abbr wbr').split(' '));
const passiveAttr = /^(class|id|role|aria-[\w-]+|data-[\w-]+|lang|alt|title|width|height|loading|decoding|open|dir|colspan|rowspan|tabindex|scope|hidden)$/;
const docHead = '<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">';

// Build a passive, portable document. No archive path is used as a filesystem destination.
function compile(files, source, kind, budget) {
  const template = kind === 'template';
  const original = text(files.get(source));
  if (original.length > MB) fail('HTML은 한 파일당 1MB까지 지원합니다.');
  const doc = parse(original);
  function spend(n) {
    if ((budget.bytes += n) > 72 * MB) fail('이미지와 스타일을 포함한 미리보기가 너무 큽니다.');
  }
  function asset(from, url, imgOnly = false) {
    if (/^data:image\/(?:png|jpeg|webp|avif|gif);base64,[\w+/=]+$/i.test(url)) return url;
    const name = resolveFile(files, from, url);
    if (!mime[ext(name)] || (imgOnly && !image(name))) fail('이미지나 웹폰트만 연결할 수 있습니다.');
    const data = files.get(name);
    spend(data.length * 1.34);
    return 'data:' + mime[ext(name)] + ';base64,' + data.toString('base64');
  }
  function css(input, from) {
    spend(input.length);
    if (/<\/style|@import|@namespace|expression\s*\(|image-set\s*\(|\\|\/\*[\s\S]*?\*\/\s*\(/i.test(input)) fail('CSS에는 ZIP 내부의 상대 경로만 사용하세요. ' + from);
    return input.replace(/url\(\s*(['"]?)([^'"()]+?)\1\s*\)/gi, (_,quote,url) => 'url("' + asset(from,url) + '")');
  }
  function walk(parent, depth = 0) {
    if (depth > 80) fail('HTML 중첩이 너무 깊습니다.');
    parent.childNodes = parent.childNodes.filter(node => {
      if (node.nodeName === '#text') return true;
      const tag = node.tagName;
      if (!tag) return false;
      const attrs = Object.fromEntries(node.attrs.map(a=>[a.name,a.value]));
      if (tag === 'link' && attrs.rel === 'stylesheet' && attrs.href) {
        const file = resolveFile(files,source,attrs.href);
        if (ext(file) !== '.css') fail('스타일시트는 CSS 파일이어야 합니다.');
        node.nodeName = node.tagName = 'style';
        node.attrs = [];
        node.childNodes = [{nodeName:'#text', value:css(text(files.get(file)),file), parentNode:node}];
        return true;
      }
      if (template && (['iframe','script','object','embed','form'].includes(tag) || node.attrs.some(a => /^on/.test(a.name)))) fail('스크립트·폼·외부 프레임을 제거한 정적 템플릿을 사용하세요.');
      if (!allowed.has(tag)) return false;
      if (tag === 'head') node.attrs = [];
      if (tag === 'style') {
        for (const child of node.childNodes) child.value = css(child.value,source);
      }
      node.attrs = node.attrs.filter(a => {
        if (a.name === 'style') a.value = css(a.value,source);
        else if (tag === 'img' && a.name === 'src') a.value = asset(source,a.value,true);
        else if (tag === 'a' && a.name === 'href') {
          if (!template || !/^(?:#|\/(?!\/)|https?:\/\/|tel:|mailto:|\{\{(?:home|actionHref|ctaHref|href)\}\}$)/i.test(a.value)) return false;
        } else if (!passiveAttr.test(a.name)) return false;
        if (/\{\{[#{^/]/.test(a.value)) fail('태그 속성 안에 반복문이나 원본 HTML을 넣을 수 없습니다.');
        return true;
      });
      walk(node,depth+1);
      return true;
    });
  }
  walk(doc);
  let html = '<!doctype html>' + serialize(doc).replace('<head>', '<head>' + docHead);
  if (!template) return { html, mode:'html' };
  if (!html.includes('{{#sections}}') || !html.includes('{{{html}}}')) {
    fail(source + '에 {{#sections}}…{{{html}}}…{{/sections}}가 필요합니다. 완성된 HTML은 레퍼런스로 올릴 수 있습니다.');
  }
  validateSlots(html);
  html = html.replace(/<title\b[^>]*>[\s\S]*?<\/title>/gi,'').replace('</head>',
    '<title>{{title}}</title><meta name="description" content="{{description}}"><link rel="canonical" href="{{canonical}}">' +
    '<meta property="og:title" content="{{title}}"><meta property="og:description" content="{{description}}"><meta property="og:url" content="{{canonical}}">' +
    '{{#naverVerification}}<meta name="naver-site-verification" content="{{naverVerification}}">{{/naverVerification}}' +
    '{{#jsonLd}}<script type="application/ld+json">{{{jsonLd}}}</script>{{/jsonLd}}' +
    '{{#ga4Id}}<script async src="https://www.googletagmanager.com/gtag/js?id={{ga4Id}}"></script><script>window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag("js",new Date());gtag("config","{{ga4Id}}");</script>{{/ga4Id}}</head>');
  return {html, mode:'template'};
}

export function listDesigns(dir = LIBRARY) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(id => packId.test(id))
    // A ZIP index records the full upload, including items reused from earlier ZIPs.
    .flatMap(id => JSON.parse(fs.readFileSync(path.join(dir,id,'index.json'),'utf8'))
      .filter(item => item.name.startsWith(id + '-')))
    .sort((a,b) => b.createdAt.localeCompare(a.createdAt));
}

export function designPath(id, dir = LIBRARY) {
  if (!itemId.test(id)) fail('디자인 ID가 올바르지 않습니다.');
  const file = path.join(dir,id.slice(0,id.lastIndexOf('-')),id+'.html');
  if (!fs.existsSync(file)) fail('해당 디자인이 없습니다. 원본 ZIP을 다시 올려 주세요.');
  return file;
}

export async function importDesigns(bytes, kind, dir = LIBRARY) {
  if (!['template','reference'].includes(kind)) fail('디자인 종류를 선택하세요.');
  const prefix = kind === 'template' ? 'zip-' : 'ref-';
  if (bytes.length > ZIP_LIMIT) fail('ZIP은 20MB까지 지원합니다.');
  const id = prefix + createHash('sha256').update(bytes).digest('hex').slice(0,20);
  const destination = path.join(dir,id);
  const existing = () => ({duplicate:true, added:0, items:JSON.parse(fs.readFileSync(path.join(destination,'index.json'),'utf8'))});
  if (fs.existsSync(destination)) return existing();
  const files = await unpack(bytes);
  const entries = [...files.keys()].filter(f => /\.html?$/i.test(f) || (kind === 'reference' && (image(f) || /\.(txt|md)$/i.test(f))));
  if (!entries.length || entries.length > 80) fail(kind === 'template' ? '템플릿 HTML을 1~80개 넣어 주세요.' : '이미지, HTML, TXT, MD를 1~80개 넣어 주세요.');
  fs.mkdirSync(dir,{recursive:true});
  const tmp = fs.mkdtempSync(path.join(dir,'.import-'));
  try {
    const budget = { bytes:0 }, createdAt = new Date().toISOString();
    const known = listDesigns(dir).filter(d => d.kind === kind);
    let added = 0;
    const items = entries.map((source,i) => {
      const name = id + '-' + i;
      const data = files.get(source);
      let html, mode;
      if (image(source)) {
        mode = 'image';
        html = docHead + '<style>body{margin:0;background:#eff0f3}img{display:block;margin:auto;max-width:100%}</style><img alt="" src="data:' + mime[ext(source)] + ';base64,' + data.toString('base64') + '">';
      } else if (/\.(txt|md)$/i.test(source)) {
        mode = 'text';
        html = docHead + '<pre style="font:16px/1.8 sans-serif;white-space:pre-wrap;overflow-wrap:anywhere;padding:5%">' + escapeHtml(text(data)) + '</pre>';
      } else {
        ({html,mode} = compile(files,source,kind,budget));
      }
      // Compare the compiled output so changes in linked styles and images are preserved.
      const match = known.find(d => d.source === source && fs.readFileSync(designPath(d.name,dir),'utf8') === html);
      if (match) return match;
      added++;
      const label = (/^index\.html?$/i.test(posix.basename(source)) && posix.dirname(source) !== '.'
        ? posix.basename(posix.dirname(source)) : posix.basename(source,posix.extname(source))).slice(0,90);
      fs.writeFileSync(path.join(tmp,name+'.html'),html);
      return {name,label,kind,mode,createdAt,source};
    });
    if (!added) return {duplicate:true, added, items};
    fs.writeFileSync(path.join(tmp,'index.json'),JSON.stringify(items));
    if (fs.existsSync(destination)) return existing();
    fs.renameSync(tmp,destination);
    return {duplicate:false, added, items};
  } finally {
    if (fs.existsSync(tmp)) fs.rmSync(tmp,{recursive:true,force:true});
  }
}
