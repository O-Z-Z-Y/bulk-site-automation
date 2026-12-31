// Original square illustrations. No fonts, external URLs, or user markup enter the SVG.
const art = {
  phone: ['휴대폰 청구서와 결제 확인 표시', `
    <g transform="rotate(-12 185 196)">
      <rect x="95" y="57" width="172" height="287" rx="33" fill="url(#ink)"/>
      <rect x="95" y="49" width="172" height="287" rx="33" fill="url(#tone)"/>
      <rect x="106" y="60" width="150" height="265" rx="24" fill="url(#paper)"/>
      <path d="M163 73h36" class="dark" stroke-width="9"/>
      <rect x="119" y="94" width="124" height="67" rx="12" fill="url(#tone)"/>
      <g stroke="white" stroke-width="6"><path d="M131 145l23-19 17 10 35-29"/><path d="M191 107h15v15"/></g>
      <path d="M139 177h58m-58 22h86m-86 22h64m-64 22h40" class="dark" stroke-width="6"/>
      <path d="M121 177h4m-4 22h4m-4 22h4m-4 22h4" class="color" stroke-width="7"/>
      <path d="M155 312h52" class="dark" stroke-width="5"/>
    </g>
    <g transform="translate(274 262) rotate(10)"><circle cy="6" r="65" fill="url(#ink)"/><circle r="65" fill="url(#pop)"/>
      <path d="M-48-18Q-37-49-4-50" stroke="white" opacity=".52" stroke-width="6"/>
      <path d="M-29 1l19 20 40-43" stroke="white" stroke-width="17"/></g>`],
  search: ['확대경으로 살펴보는 상세 영수증', `
    <g transform="rotate(9 185 183)">
      <rect x="77" y="78" width="198" height="222" rx="12" fill="url(#tone)"/>
      <path d="M95 55l21 14 22-14 22 14 22-14 22 14 22-14 22 14 22-14v247l-22-14-22 14-22-14-22 14-22-14-22 14-22-14-21 14z" fill="url(#paper)"/>
      <path d="M121 98h74" class="color" stroke-width="15"/><path d="M121 128h112m-112 22h96m-96 22h118m-118 23h71" class="dark" stroke-width="7"/>
      <path d="M122 255h90" class="dark" stroke-dasharray="5 8" stroke-width="5"/>
    </g>
    <g transform="translate(226 214) rotate(-5)">
      <path d="M50 54l58 69" class="dark" stroke-width="39"/>
      <path d="M62 66l44 53" class="color" stroke-width="25"/>
      <circle r="83" fill="url(#tone)"/><circle r="65" fill="url(#paper)"/>
      <path d="M-36-16h70m-70 28H9" class="dark" stroke-width="11"/>
      <circle cx="32" cy="13" r="9" fill="url(#pop)"/>
      <path d="M-45-38q24-26 54-20" stroke="white" stroke-width="7"/>
    </g>`],
  calendar: ['월별 달력에 표시한 날짜와 시계', `
    <g transform="rotate(-7 200 185)">
      <rect x="54" y="94" width="262" height="209" rx="29" fill="url(#ink)"/>
      <rect x="54" y="82" width="262" height="209" rx="29" fill="url(#paper)"/>
      <path d="M54 145v-35q0-28 28-28h206q28 0 28 28v35Z" fill="url(#tone)"/>
      <path d="M109 64v42m151-42v42" class="dark" stroke-width="21"/>
      <path d="M106 66v26m151-26v26" stroke="#fff" opacity=".55" stroke-width="6"/>
      <path d="M89 179h9m40 0h9m40 0h9m40 0h9M89 218h9m89 0h9M89 255h9m40 0h9" class="dark" opacity=".68" stroke-width="14"/>
      <circle cx="142" cy="217" r="19" fill="url(#pop)"/>
    </g>
    <g transform="translate(271 265) rotate(11)">
      <circle cy="6" r="73" fill="url(#ink)"/><circle r="73" fill="url(#pop)"/><circle r="57" fill="url(#paper)"/>
      <path d="M0-36V0l29 13" class="dark" stroke-width="10"/><circle r="8" fill="url(#tone)"/>
    </g>`],
  repeat: ['결제 카드 주위를 도는 두 개의 갱신 화살표', `
    <g transform="rotate(12 196 203)">
      <rect x="103" y="105" width="222" height="142" rx="20" fill="url(#ink)"/>
      <path d="M106 146h215" stroke="#fff" stroke-opacity=".65" stroke-width="18"/>
    </g>
    <g transform="rotate(-12 181 217)">
      <rect x="72" y="153" width="224" height="143" rx="21" fill="url(#ink)"/>
      <rect x="72" y="146" width="224" height="143" rx="21" fill="url(#tone)"/>
      <rect x="96" y="173" width="44" height="33" rx="8" fill="url(#gold)"/>
      <path d="M96 189h44m-22-15v30" stroke="#8b5b29" stroke-width="2"/>
      <path d="M101 239h21m16 0h21m16 0h21m-95 22h51" stroke="white" stroke-width="8"/>
      <circle cx="243" cy="245" r="20" fill="url(#pop)"/><circle cx="263" cy="245" r="20" fill="white" opacity=".77"/>
    </g>
    <g class="color" stroke-width="15">
      <path d="M62 136Q112 33 232 59m-37-29 39 29-42 20M340 255Q288 370 170 338m37 31-39-31 44-19"/>
    </g>`],
  gauge: ['사용한 범위를 가리키는 한도 계기판', `
    <circle cx="200" cy="204" r="142" fill="url(#ink)"/>
    <circle cx="200" cy="194" r="142" fill="url(#paper)"/>
    <path d="M99 227A106 106 0 0 1 209 88" class="color" stroke-width="32"/>
    <path d="M240 96a106 106 0 0 1 62 131" stroke="url(#pop)" stroke-width="32"/>
    <path d="M134 201h5m9-54 4 4m45-21v5m63 65h5" class="dark" stroke-width="6"/>
    <path d="M180 207l104-89-69 117Z" fill="url(#ink)"/>
    <circle cx="200" cy="213" r="26" fill="url(#tone)"/>
    <circle cx="200" cy="213" r="9" fill="#fff"/><path d="M159 277h82" class="dark" stroke-width="10"/>
    <path d="M282 258l19 21 40-50" stroke="url(#pop)" stroke-width="21"/>`],
  return: ['되돌림 화살표가 표시된 주문 상자', `
    <path d="M66 159l135-67 134 67-134 69z" fill="url(#paper)"/>
    <path d="M66 159v127l135 68V228Z" fill="url(#tone)"/>
    <path d="M201 228v126l134-68V159Z" fill="url(#ink)"/>
    <path d="M122 132l134 69v47l31-15v-48l-134-69z" fill="url(#gold)"/>
    <path d="M90 230l45 23v34l-45-23Z" fill="white"/>
    <path d="M298 105Q258 49 158 64L93 77m34-39L90 77l51 26" class="color" stroke-width="20"/>
    <circle cx="295" cy="290" r="51" fill="url(#pop)"/><path d="M271 288l17 18 30-35" stroke="white" stroke-width="12"/>`],
  support: ['상담용 헤드셋과 메시지 말풍선', `
    <g transform="rotate(-8 205 213)">
      <path d="M91 217v-29a109 109 0 0 1 218 0v37" class="dark" stroke-width="26"/>
      <path d="M95 140a110 110 0 0 1 209 0" class="color" stroke-width="33"/>
      <path d="M100 111q17-34 60-47" stroke="white" opacity=".6" stroke-width="6"/>
      <rect x="55" y="180" width="76" height="119" rx="32" fill="url(#tone)"/>
      <rect x="269" y="180" width="76" height="119" rx="32" fill="url(#tone)"/>
      <rect x="104" y="173" width="31" height="133" rx="15" fill="url(#ink)"/>
      <rect x="265" y="173" width="31" height="133" rx="15" fill="url(#ink)"/>
      <path d="M306 273q0 66-95 61" class="dark" stroke-width="10"/>
      <rect x="176" y="316" width="66" height="30" rx="15" fill="url(#pop)"/>
    </g>
    <path d="M163 145h81q33 0 33 33v35q0 34-33 34h-28l-38 27 6-27h-21q-33 0-33-34v-35q0-33 33-33" fill="url(#paper)"/>
    <path d="M168 197h1m33 0h1m33 0h1" class="color" stroke-width="17"/>`],
  list: ['확인 표시를 그린 체크리스트와 연필', `
    <g transform="rotate(-9 180 193)">
      <rect x="74" y="63" width="217" height="280" rx="20" fill="url(#tone)"/>
      <rect x="92" y="84" width="181" height="238" rx="9" fill="url(#paper)"/>
      <path d="M119 134l11 11 19-23m-30 70 11 11 19-23m-30 70 11 11 19-23" stroke="url(#pop)" stroke-width="11"/>
      <path d="M171 137h68m-68 57h55m-55 57h42" class="dark" stroke-width="10"/>
      <rect x="131" y="50" width="102" height="45" rx="14" fill="url(#ink)"/>
      <path d="M157 71h50" stroke="white" stroke-width="6"/>
    </g>
    <g transform="rotate(26 285 228)">
      <path d="M263 134q0-20 21-20t21 20v172l-21 44-21-44Z" fill="url(#gold)"/>
      <path d="M263 151h42v22h-42zm0 155h42l-21 44z" fill="url(#paper)"/>
      <path d="M276 334h16l-8 16z" fill="url(#ink)"/>
    </g>`],
  faq: ['물음표와 답변이 담긴 대화창', `
    <g transform="rotate(9 246 254)">
      <path d="M140 203q0-38 38-38h135q38 0 38 38v79q0 38-38 38h-8l8 37-61-37h-74q-38 0-38-38Z" fill="url(#pop)"/>
      <path d="M231 268h1m31 0h1m31 0h1" stroke="white" stroke-width="15"/>
    </g>
    <g transform="rotate(-9 163 157)">
      <path d="M45 123q0-58 58-58h121q58 0 58 58v66q0 58-58 58h-67l-59 39 9-39q-62 0-62-58Z" fill="url(#tone)"/>
      <path d="M125 132q0-34 38-34q35 0 35 29q0 20-23 30l-12 7v9" stroke="white" stroke-width="20"/>
      <circle cx="163" cy="208" r="12" fill="white" stroke="none"/>
    </g>`],

  message: ['받는 사람에게 보내는 편지와 알림 표시', `
    <g transform="rotate(-9 197 220)">
      <rect x="54" y="119" width="286" height="197" rx="22" fill="url(#tone)"/>
      <path d="M67 128l130 107 130-107" fill="url(#paper)"/>
      <path d="M75 293l83-70m157 70-83-70" stroke="white" stroke-width="10"/>
    </g>
    <circle cx="293" cy="112" r="60" fill="url(#pop)"/>
    <path d="M293 80v34m0 25v1" stroke="white" stroke-width="16"/>`],
  home: ['차양과 화분이 있는 가게 입구', `
    <path d="M73 151h254v179H73z" fill="url(#paper)"/>
    <path d="M97 193h79v137H97zm105 0h100v94H202z" fill="url(#ink)"/>
    <path d="M225 245l31-30m-9 47 32-32" stroke="white" stroke-width="7"/>
    <path d="M50 140l36-66h228l36 66Z" fill="url(#tone)"/>
    <path d="M109 140l20-66h45l-6 66h64l-6-66h45l20 66Z" fill="url(#paper)"/>
    <path d="M50 140h300q0 56-60 21-30 34-60 0-30 34-60 0-30 34-60 0-60 35-60-21" fill="url(#tone)"/>
    <circle cx="155" cy="266" r="7" fill="#fff"/>
    <path d="M310 291q-73-53-51-58t51 35q34-79 51-60t-51 83" fill="url(#pop)"/>
    <path d="M269 285h80l-12 55h-56Z" fill="url(#gold)"/>`],
  map: ['지도와 방문 위치 표시', `
    <path d="M52 140l94-36 111 36 91-36v198l-91 35-111-35-94 35z" fill="url(#paper)"/>
    <path d="M146 104l111 36v197l-111-35Z" fill="url(#tone)" opacity=".5"/>
    <path d="M65 286l67-72 104 69 100-88M65 200l76 48 25 67" stroke="white" stroke-width="18"/>
    <path d="M225 278Q134 176 134 134a91 91 0 0 1 182 0q0 42-91 144z" fill="url(#pop)"/>
    <circle cx="225" cy="132" r="37" fill="url(#paper)"/>`],
  compare: ['두 가지 선택지를 비교하는 저울', `
    <path d="M200 76v235m-70 12h140" class="dark" stroke-width="26"/>
    <path d="M91 131l218-52" class="color" stroke-width="20"/>
    <path d="M91 131L42 249h98Zm218-52-49 117h98Z" stroke-width="6" class="dark"/>
    <circle cx="200" cy="106" r="22" fill="url(#gold)"/>
    <path d="M28 245h127a64 64 0 0 1-127 0" fill="url(#tone)"/>
    <path d="M245 192h127a64 64 0 0 1-127 0" fill="url(#pop)"/>`],
  cost: ['계산기 옆에 쌓아 둔 동전', `
    <g transform="rotate(-12 175 200)">
      <rect x="75" y="55" width="199" height="281" rx="29" fill="url(#ink)"/>
      <rect x="75" y="47" width="199" height="281" rx="29" fill="url(#tone)"/>
      <rect x="97" y="75" width="155" height="62" rx="12" fill="url(#paper)"/>
      <path d="M117 176h1m43 0h1m43 0h1m31 0h1m-121 45h1m43 0h1m43 0h1m-89 45h45" stroke="white" stroke-width="28"/>
    </g>
    <circle cx="277" cy="265" r="77" fill="url(#gold)"/><circle cx="277" cy="265" r="58" fill="none" stroke="#fff3ba" stroke-width="6"/>
    <path d="M242 239l18 52 17-42 17 42 18-52m-75 24h80" stroke="#97591b" stroke-width="7"/>`],
  plan: ['순서대로 이어지는 단계별 표식', `
    <path d="M82 293h200a48 48 0 0 0 0-96H125a48 48 0 0 1 0-96h176" class="dark" stroke-width="45"/>
    <path d="M82 293h200a48 48 0 0 0 0-96H125a48 48 0 0 1 0-96h176" stroke="white" stroke-dasharray="12 17" stroke-width="6"/>
    <circle cx="86" cy="293" r="45" fill="url(#tone)"/><circle cx="204" cy="197" r="35" fill="url(#gold)"/>
    <circle cx="299" cy="101" r="55" fill="url(#pop)"/><path d="M273 100l19 18 31-36" stroke="white" stroke-width="13"/>`],
  book: ['책갈피를 꽂은 펼친 안내서', `
    <path d="M44 92h312v224H233q-32 33-66 0H44Z" fill="url(#tone)"/>
    <path d="M60 74q71-27 140 22 69-49 140-22v212q-68-23-140 20-72-43-140-20z" fill="url(#paper)"/>
    <path d="M200 96v207" class="dark" stroke-width="4"/>
    <path d="M85 155q40-8 88 14m-88 25q40-8 88 14m-88 25q40-8 88 14m51-28 73-24m-73 64 65-22" class="color" stroke-width="9"/>
    <path d="M239 77l56-17v113l-29-20-27 33Z" fill="url(#pop)"/>`],
  protect: ['안전 확인을 나타내는 방패와 자물쇠', `
    <path d="M200 37q77 52 140 58v83q0 117-140 185Q60 295 60 178V95q63-6 140-58" fill="url(#tone)"/>
    <path d="M200 69q54 36 113 46v63q0 96-113 155Q87 274 87 178v-63q59-10 113-46" fill="url(#ink)"/>
    <path d="M150 185v-27a50 50 0 0 1 100 0v27" stroke="white" stroke-width="19"/>
    <rect x="123" y="176" width="154" height="98" rx="20" fill="url(#gold)"/>
    <path d="M200 215v22" class="dark" stroke-width="18"/>`],
};

const themes = {
  pocket: ['#d8eaff','#305cf3','#1fbf99','#1a377e'],
  ledger: ['#deebda','#21624e','#db9c49','#103f34'],
  momo: ['#ffe8ad','#9568eb','#ff804c','#3d2843'],
  aurora: ['#21234a','#966afc','#30d3d3','#422d9c'],
  button: ['#ffe155','#2b56ef','#fe7153','#221c30'],
  press: ['#eee3c9','#26536b','#db633d','#173244'],
  tide: ['#d9f4f1','#198ea4','#f58a5c','#094659'],
  note: ['#e8deff','#8863df','#f58494','#442c70'],
  signal: ['#e0e8ff','#163add','#ff5e40','#152148'],
  shelf: ['#ffe4c6','#16766c','#f37e3e','#613624'],
};

const rules = [
  [/자주 묻|faq/i,'faq'], [/취소|환불|반품|변경/,'return'], [/한도|속도|현황/,'gauge'],
  [/반복|구독|정기|갱신/,'repeat'], [/청구월|결제일|기간|일정|예약|시각|시간|날짜/,'calendar'],
  [/문의|연락/,'message'], [/상담|고객센터/,'support'], [/체크|목록|점검|준비|서류/,'list'],
  [/내역|영수증|조회|찾기|검색|사례/,'search'], [/차이|기준|선택|비교|구분/,'compare'],
  [/한눈에|개요|안내서|원리|이해/,'book'], [/비용|가격|요금|견적|금액/,'cost'],
  [/보안|예방|주의|보호|안전/,'protect'], [/위치|찾아오|교통|오시는|지역/,'map'],
  [/과정|절차|순서|단계|진행/,'plan'], [/휴대폰|결제|모바일|앱|통신사|청구/,'phone'],
  [/소개|업체|매장|공간|객실/,'home'],
];

const neutral = ['book','search','plan','compare','calendar','list','support','protect','message','home','map','cost','phone','repeat','gauge','return'];

export function topicIllustrator(template) {
  const key = template.match(/<body\b[^>]*\bclass="([\w-]+)"/i)?.[1];
  const theme = Object.hasOwn(themes,key) ? key : 'pocket';
  const used = new Set();
  return (heading,index) => {
    const name = rules.find(([re,key])=>re.test(heading) && !used.has(key))?.[1]
      || neutral.find(key=>!used.has(key));
    if (!name) return null;
    used.add(name);
    const [alt,scene] = art[name];
    return {name,alt,svg:draw(theme,scene,index)};
  };
}


export const imageSize = 800;
function draw(theme,scene,index) {
  const [base,primary,accent,ink] = themes[theme];
  const pop = ['momo','button','note','shelf'].includes(theme);
  const print = ['ledger','press'].includes(theme);
  const dark = theme === 'aurora';
  const flat = pop || print || theme === 'signal';
  const palette = [[base,primary,accent],[accent,accent,primary],['#ffcb60',primary,accent],[primary,primary,accent]];
  const [back,tone,bright] = palette[index%palette.length];
  const light = print ? '#fff7df' : '#ffffff';
  const outline = pop ? 5 : print ? 3 : 0;
  const line = dark ? '#c0caff' : ink;
  const star = 'M0-20Q1-2 17 0Q1 3 0 20Q-1 3-17 0Q-1-2 0-20';
  const highlight = color => color.replace(/[a-f0-9]{2}/gi, pair=>{
    const n = parseInt(pair,16);
    return Math.round(n+(255-n)*(flat ? 0 : .38)).toString(16).padStart(2,'0');
  });
  const gradients = Object.entries({tone,pop:bright,paper:light,ink,gold:'#ffb938'}).map(([id,color])=>`
    <linearGradient id="${id}" x2=".3" y2="1">
      <stop stop-color="${highlight(color)}"/>
      <stop offset=".4" stop-color="${color}"/><stop offset="1" stop-color="${color}"/>
    </linearGradient>`).join('');
  const motif = {
    note: '<rect width="400" height="400" fill="url(#grid)"/>',
    ledger: '<path d="M18 18h364v364H18zM24 24h352v352H24z" fill="none" stroke-width="1.2" opacity=".72"/>',
    momo: '<circle cx="200" cy="204" r="170" fill="#fff" opacity=".33"/><path d="M25 50h31M40 35v31m292 294h35m-17-17v33" stroke-width="10"/>',
    signal: '<path d="M0 400V180L180 0h220v150L150 400Z" fill="#fff" opacity=".43"/><rect width="400" height="400" fill="url(#grid)"/>',
    press: '<rect width="400" height="400" fill="url(#inkdots)"/><circle cx="199" cy="200" r="167" fill="#fffaea" stroke-width="1.8"/>',
    button: '<path d="M0 220 220 0H0zm400-40L180 400h220z" fill="url(#inkdots)"/><circle cx="200" cy="200" r="158" fill="#fff" opacity=".5"/>',
    tide: '<path d="M-20 290Q120 181 248 251T478 230v190H-20" fill="#fff" opacity=".53"/><path d="M0 363Q100 307 219 335T420 303" fill="none" stroke="#fff" stroke-width="5"/>',
    shelf: '<path d="M35 400V202a165 165 0 0 1 330 0v198" fill="#fff7d9" opacity=".64"/>',
    aurora: '<circle cx="200" cy="200" r="198" fill="url(#halo)"/><g fill="none" stroke="#bdb9ff" stroke-width="2" opacity=".45" transform="rotate(-29 200 200)"><ellipse cx="200" cy="200" rx="228" ry="109"/><ellipse cx="200" cy="200" rx="221" ry="117"/></g>',
  }[theme] || '<circle cx="200" cy="200" r="170" fill="url(#halo)"/><ellipse cx="200" cy="200" rx="218" ry="120" transform="rotate(-39 200 200)" fill="none" stroke="white" stroke-width="2" opacity=".65"/>';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${imageSize}" height="${imageSize}" viewBox="0 0 400 400">
  <defs>
    ${gradients}
    <linearGradient id="bg" x1="0" y1="0" x2=".8" y2="1"><stop stop-color="${dark?'#111328':light}"/><stop offset="1" stop-color="${base}"/></linearGradient>
    <radialGradient id="halo"><stop stop-color="${dark?tone:light}" stop-opacity=".8"/><stop offset="1" stop-color="${tone}" stop-opacity="0"/></radialGradient>
    <radialGradient id="shade"><stop stop-color="${ink}" stop-opacity=".32"/><stop offset="1" stop-color="${ink}" stop-opacity="0"/></radialGradient>
    <pattern id="inkdots" width="8" height="8" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="1.3" fill="${ink}" opacity=".33"/></pattern>
    <pattern id="grid" width="32" height="32" patternUnits="userSpaceOnUse"><path d="M0 32V0h32" fill="none" stroke="#fff" stroke-width="2"/></pattern>
    <style>.dark{stroke:${dark ? ink : line};fill:none}.color{stroke:${tone};fill:none}</style>
  </defs>
  <rect width="400" height="400" fill="url(#bg)"/>
  <rect width="400" height="400" fill="${back}" opacity="${index%4 === 0 ? .74 : dark ? .12 : pop ? .29 : print ? .14 : .19}"/>
  <g stroke="${line}" stroke-width="0" stroke-linecap="round">${motif}</g>
  <ellipse cx="200" cy="345" rx="160" ry="24" fill="url(#shade)"/>
  <g fill="${flat?'#ffcb45':'white'}" stroke="${ink}" stroke-width="${outline*.7}">
    <path d="${star}" transform="translate(${index%2?69:328} 76) scale(1.22)"/>
    <path d="${star}" transform="translate(${index%2?337:61} 319) scale(.86)"/>
    <circle cx="${index%2?42:360}" cy="117" r="6"/>
    <circle cx="${index%2?362:43}" cy="287" r="4"/>
  </g>
  <g transform="translate(200 200) rotate(${(index%3-1)*3}) scale(.91) translate(-200 -200)" fill="none" stroke="${ink}" stroke-width="${outline}" stroke-linejoin="round" stroke-linecap="round">${scene}</g>
  </svg>`;
}
