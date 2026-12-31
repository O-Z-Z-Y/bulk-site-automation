// Local, reproducible archives and offline previews. Run with node scripts/design-pack.mjs [folder].
import { ZipWriter, Uint8ArrayWriter, TextReader, Uint8ArrayReader } from '@zip.js/zip.js';
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../src/env.js';
import { renderPageSource } from '../src/builder.js';
import { designPath, importDesigns } from '../src/design-library.js';
import { orbit } from '../templates/designs/orbit.mjs';

const out = path.resolve(process.argv[2] || 'state/design-pack');
fs.mkdirSync(out,{recursive:true});
const read = f => fs.readFileSync(path.join(ROOT,'templates','designs',f),'utf8').replaceAll('\r\n','\n');
const designs = [
  {
    key:'still', name:'01 Still · 온결', category:'공간 · 숙소 · 전문 서비스', label:'Studio & Living',
    brand:'온결 스튜디오', headline:'머무는 시간을\n디자인합니다', cta:'상담 준비하기',
    description:'햇살이 닿는 자리부터 손끝에 닿는 질감까지. 온결은 당신의 생활에 맞춰 오래 머물고 싶은 공간을 만듭니다.',
    sections:[
      ['일상에서 시작하는 설계','집에서 가장 오래 머무는 곳과 자주 사용하는 물건부터 살핍니다. 생활의 동선을 그린 뒤 빛과 수납, 가구의 위치를 정합니다.'],
      ['빛과 소재의 조화','시간에 따라 달라지는 햇빛 아래에서 나무와 패브릭을 맞춰 봅니다. 처음의 인상과 함께 오래 쓸 때의 질감과 관리 방법까지 고려합니다.'],
      ['첫 상담 준비하기','공간 사진과 간단한 평면도, 원하는 일정을 준비해 주세요. 마음에 드는 공간을 한두 장 골라 오셔도 좋습니다.']
    ], faq:[['집 전체를 바꾸지 않아도 되나요?','공간 하나의 가구 배치나 조명부터 시작할 수 있습니다.'],['평면도가 없으면 어떻게 하나요?','공간의 가로와 세로 길이를 대략 적고 사진을 함께 준비해 주세요.']]
  },
  {
    key:'orbit',name:'02 Orbit · 궤도',category:'기술 · 기업 · 솔루션',label:'Digital Operations',
    brand:'오르빗 웍스', headline:'반복 업무를 줄이고\n결정에 집중하세요',cta:'도입 절차 보기',
    description:'흩어진 주문과 재고, 고객 문의를 한곳에서 연결합니다. 팀이 쓰던 도구를 그대로 활용해 매일의 작업을 자동화하세요.',
    sections:[
      ['업무 흐름 분석','반복되는 입력과 확인 작업을 찾고, 사람이 판단해야 할 지점을 구분합니다.'],
      ['도구 연결','사용 중인 도구에서 필요한 데이터만 연결하고, 팀별로 검토와 승인 권한을 정합니다.'],
      ['시범 운영','가장 자주 쓰는 한 가지 작업부터 시작합니다. 실행 내역을 확인하며 예외 상황을 점검한 뒤 범위를 넓힙니다.']
    ],faq:[['기존 도구를 계속 쓸 수 있나요?','첫 상담에서 현재 사용 중인 도구의 연결 방식과 지원 범위를 점검합니다.'],['도입 전에 무엇을 준비해야 하나요?','매일 반복되는 업무의 예시와 현재 사용하는 도구의 이름을 알려주세요.']]
  },
  {
    key:'bloom',name:'03 Bloom · 꽃담',category:'매장 · 카페 · 라이프스타일',label:'A Little Joy',
    brand:'꽃담 상점', headline:'작은 꽃다발에 담은\n오늘의 안부',cta:'주문 방법 보기',
    description:'계절마다 달라지는 꽃과 잎을 한 다발씩 엮습니다. 마음을 전하고 싶은 날, 좋아하는 색과 짧은 이야기를 들려주세요.',
    sections:[
      ['오늘의 꽃','아침마다 만나는 제철 꽃으로 색을 맞춥니다. 같은 종류라도 피어난 모양과 향이 달라 다발마다 조금씩 다른 표정이 생깁니다.'],
      ['포장과 카드','꽃이 잘 보이는 담백한 종이로 감싸고 한 줄의 인사를 더합니다. 전하고 싶은 문장이 있다면 주문할 때 알려주세요.'],
      ['주문과 픽업','받으실 날짜와 시간, 원하시는 크기와 색감을 알려주세요. 준비 가능한 꽃을 확인한 뒤 매장에서 만날 시간을 정합니다.']
    ],faq:[['꽃 종류를 지정할 수 있나요?','계절에 따라 달라질 수 있어요. 좋아하는 꽃과 색을 함께 알려주시면 준비할 수 있는 조합을 소개합니다.'],['꽃을 오래 보려면 어떻게 하나요?','깨끗한 물로 자주 갈아주고 직사광선을 피해 서늘한 곳에 두세요.']]
  }
];

async function zip(entries, file) {
  const writer = new ZipWriter(new Uint8ArrayWriter(),{useWebWorkers:false,lastModDate:new Date('2026-01-01T00:00:00Z'),extendedTimestamp:false});
  for (const [name,body] of entries) await writer.add(name, typeof body === 'string' ? new TextReader(body) : new Uint8ArrayReader(body));
  const data = await writer.close();
  fs.writeFileSync(path.join(out,file),data);
  return data;
}

const entries = [], refs = [];
for (const d of designs) {
  const files = [[d.name+'/index.html',read('index.html').replace('DESIGN_LABEL',d.label)],
    [d.name+'/style.css',read('common.css')+'\n'+read(d.key+'.css')],
    [d.name+'/cover.svg',d.key === 'orbit' ? orbit() : read(d.key+'.svg')]];
  entries.push(...files);
  await zip(files,d.key+'.zip');
}
const data = await zip(entries,'BulkSite_Templates.zip');
const scratch = fs.mkdtempSync(path.join(out,'.preview-'));
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome',headless:true,args:['--disable-background-networking']});
try {
  const {items} = await importDesigns(data,'template',scratch);
  const page = await browser.newPage({locale:'ko-KR'});
  await page.route('**/*', r => r.abort());
  for (const [i,d] of designs.entries()) {
    const sample = {
      slug:'/',title:d.brand,headline:d.headline,description:d.description,cta:d.cta,ctaHref:'#section-3',
      sections:d.sections.map(([heading,body])=>({heading,body})),
      faq:d.faq.map(([q,a])=>({q,a}))
    };
    const site = {title:d.brand,businessName:d.brand,pages:[sample]};
    const html = renderPageSource(site,sample,'',fs.readFileSync(designPath(items[i].name,scratch),'utf8'),{preview:true})
      .replace('class="brand" href="/"','class="brand" href="#top"')
      .replace('<nav></nav>','<nav><a href="#top">소개</a><a href="#content">서비스</a><a href="#faq">자주 묻는 질문</a></nav>');
    fs.writeFileSync(path.join(out,d.key+'.html'),html);
    for (const [width,height,label] of [[1440,930,'PC'],[390,844,'Mobile'],[320,700],[768,1000],[1024,740]]) {
      await page.setViewportSize({width,height});
      await page.setContent(html,{waitUntil:'load'});
      const ok = await page.evaluate(async () => {
        await Promise.all([...document.images].map(img=>img.decode()));
        return document.documentElement.scrollWidth <= innerWidth && !!document.querySelector('h1') &&
          !!document.querySelector(document.querySelector('.action').hash) && document.querySelectorAll('.story').length === 3;
      });
      if (!ok) throw Error(d.key+' '+width+'px');
      if (!label) continue;
      const jpg = await page.screenshot({type:'jpeg',quality:90,fullPage:true});
      refs.push([d.name+' · '+label+'.jpg',jpg]);
      if (label === 'PC') d.cover = (await page.screenshot({type:'jpeg',quality:89})).toString('base64');
    }
  }
  const references = await zip(refs,'BulkSite_References.zip');
  const imported = await importDesigns(references,'reference',scratch);
  if (imported.items.length !== 6) throw Error('Reference import failed');
  fs.writeFileSync(path.join(out,'index.html'),`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BulkSite · 디자인 컬렉션</title>
    <style>*{box-sizing:border-box}body{margin:0 auto;width:min(92%,1540px);background:#f6f5f1;color:#212621;font:16px/1.75 system-ui,sans-serif;letter-spacing:-.04em;word-break:keep-all}header{display:flex;align-items:end;justify-content:space-between;gap:20px;flex-wrap:wrap;margin:6vh 0 4vh}small{font:600 12px Arial;letter-spacing:.12em;color:#9e4523}h1,h2,p{margin:0}h1{font-size:clamp(32px,3vw,48px);letter-spacing:-.065em}h2{font-size:23px;margin:20px 0 4px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,355px),1fr));gap:22px}article{background:white;padding:12px 12px 22px;border-radius:18px;border:1px solid #dbdcd5;min-width:0}article div{padding:0 12px}p{color:#5d655e;font-size:15px}img{width:100%;border-radius:9px;display:block}a{display:inline-block;color:inherit;text-decoration:none}a:hover{text-decoration:underline}div a,nav a{margin:18px 8px 0 0;padding:10px 16px;border-radius:8px;font-size:14px;border:1px solid #cfd2cc;font-weight:650}div a:first-of-type,nav a:first-of-type{background:#24352d;color:white;border-color:#24352d}section{margin:38px 0 80px;border-top:1px solid #cfd2cc}li{margin:5px 0}ol{padding-left:22px}code{background:#e9e8e2;padding:2px 4px}</style></head><body>
    <header><div><small>BULKSITE &nbsp; / &nbsp; DESIGN COLLECTION 01</small><h1>홈페이지 디자인 컬렉션</h1><p>디자인을 열어 브라우저 너비를 조절하면 모바일 화면도 볼 수 있습니다.</p></div><nav><a href="BulkSite_Templates.zip" download>템플릿 3종 ZIP ↓</a><a href="BulkSite_References.zip" download>참고 이미지 6장 ZIP ↓</a></nav></header>
    <main>${designs.map(d=>`<article><a href="${d.key}.html"><img alt="${d.name} 예시" src="data:image/jpeg;base64,${d.cover}"></a><div><h2>${d.name}</h2><p>${d.category}</p><a href="${d.key}.html">미리보기 ↗</a><a href="${d.key}.zip" download>개별 ZIP ↓</a></div></article>`).join('')}</main>
    <section><h2>적용 방법</h2><ol><li>대시보드의 <b>디자인 보관함</b>에서 템플릿 또는 레퍼런스를 선택하고 해당 ZIP을 올립니다.</li><li><b>사이트 만들기</b>에서 업체명과 키워드를 입력합니다. 첫 키워드가 대표 검색어입니다.</li><li>템플릿을 고르고 PC와 모바일 화면을 확인합니다. 기존 사이트는 선택 후 재빌드할 수 있습니다.</li><li>기본 설정은 빌드까지만 진행합니다. 배포 후에는 사이트 목록에서 한국 시간과 소요 시간을 확인하세요.</li></ol>
    <p>예시 업체와 문구는 가상입니다. ZIP 속 index.html, style.css, cover.svg를 수정해 새 버전으로 등록할 수 있습니다. 본문 반복 구문 <code>{{#sections}}…{{{html}}}…{{/sections}}</code>은 유지하세요. 레퍼런스는 로컬 열람용입니다.</p></section></body></html>`);
  console.log('OK · 3 templates × 5 widths, 6 references · ' + out);
} finally {
  await browser.close();
  fs.rmSync(scratch,{recursive:true,force:true});
}
