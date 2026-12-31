const $ = id => document.getElementById(id);
const keywords = () => [...new Map($('newKeywords').value.split(/[,，\n]/)
  .map(v => v.trim()).filter(Boolean).map(v => [v.toLowerCase(),v])).values()];
const option = t => new Option((t.imported ? 'ZIP · ' : '') + t.label, t.name);

export function setupDesigns({ api, loadAll, addLog, getSites }) {
  const modal = $('designModal'), form = $('newSiteForm'), create = $('newSiteModal');
  const use = $('designUse'), target = $('designSite'), drop = $('designDrop');
  let frame = $('designFrame');
  const stage = $('designStage'), message = $('designStatus'), submit = $('newSubmit');
  let catalog, selected, kind, mobile = false, ticket = 0, uploading = false, pending = false;
  const reference = () => kind === 'reference';
  const values = () => reference() ? catalog.references : catalog.templates;
  const status = (value = '', error = false) => {
    message.textContent = value;
    message.classList.toggle('error',error);
  };
  function fill(select, list, initial) {
    const prev = select.value;
    select.replaceChildren(...(initial ? [new Option(initial,'')] : []),...list.map(option));
    if (list.some(item => item.name === prev)) select.value = prev;
  }
  async function refresh() {
    catalog = await api('/designs');
    catalog.templates.sort((a,b) => Number(!!b.imported)-Number(!!a.imported));
    // Keep a series together when a later ZIP adds more editions.
    for (const list of [catalog.templates,catalog.references]) {
      const rank = item => item.guide?.order || item.order;
      const first = list.findIndex(rank);
      if (first < 0) continue;
      const guides = list.filter(rank).sort((a,b) => rank(a)-rank(b));
      list.splice(first,list.length-first,...guides,...list.slice(first).filter(item=>!rank(item)));
    }
    fill($('newTemplate'),catalog.templates);
    fill($('newReference'),catalog.references,'선택 안 함');
    fill($('bulkTemplate'),catalog.templates,'항목별 템플릿 사용');
  }
  function resize() {
    const width = mobile ? 390 : 1280;
    const ratio = Math.min(1, stage.clientWidth / width);
    if (!ratio) return;
    frame.style.width = width + 'px';
    frame.style.height = Math.ceil(stage.clientHeight / ratio) + 'px';
    frame.style.transform = 'scale(' + ratio + ')';
    frame.style.left = Math.max(0,(stage.clientWidth - width * ratio)/2) + 'px';
  }
  new ResizeObserver(resize).observe(stage);
  for (const [id, phone] of [['designDesktop',false],['designPhone',true]]) {
    $(id).onclick = () => {
      mobile = phone;
      $('designDesktop').setAttribute('aria-pressed',String(!mobile));
      $('designPhone').setAttribute('aria-pressed',String(mobile));
      resize();
    };
  }
  function labelUse() {
    use.textContent = create.open ? '선택하기' : target.value ? (reference() ? '참고 자료 연결' : '적용 후 재빌드') : '이 디자인으로 만들기';
  }
  async function show(item) {
    const current = ++ticket;
    selected = item;
    use.disabled = true;
    labelUse();
    for (const b of $('designItems').children) b.setAttribute('aria-pressed',String(b.value === item?.name));
    $('designName').textContent = item?.label || '미리보기';
    frame.hidden = true;
    $('designEmpty').hidden = false;
    $('designEmpty').textContent = item ? '불러오는 중…' : '레퍼런스 ZIP을 올려 주세요.';
    if (!item) return;
    const params = new URLSearchParams({name:item.name});
    if (target.value) params.set('slug',target.value);
    else if (create.open) {
      params.set('brand',$('newBrand').value);
      params.set('keyword',keywords()[0] || '');
    }
    try {
      const {html} = await api('/designs/preview?' + params);
      if (ticket !== current) return;
      const next = frame.cloneNode(false);
      next.hidden = false;
      // Keep an opaque origin. Template previews run only the server's CSP-authorized controls.
      next.setAttribute('sandbox', reference() ? '' : 'allow-scripts');
      next.srcdoc = html;
      frame.replaceWith(next);
      frame = next;
      $('designEmpty').hidden = true;
      resize();
      use.disabled = uploading;
    } catch (e) {
      if (ticket === current) $('designEmpty').textContent = e.message;
    }
  }
  function draw(name) {
    $('designRefs').setAttribute('aria-pressed',String(reference()));
    $('designTemplates').setAttribute('aria-pressed',String(!reference()));
    $('designHelp').textContent = reference()
      ? '이미지, HTML, TXT, MD를 로컬에서 열람하고 사이트에 연결합니다.'
      : 'HTML마다 {{#sections}}…{{{html}}}…{{/sections}}가 필요합니다. CSS와 이미지는 함께 압축하세요.';
    const items = values();
    $('designItems').replaceChildren(...items.map(item => {
      const b = document.createElement('button');
      b.value = item.name;
      b.title = item.source || item.file;
      const type = document.createElement('small');
      type.textContent = reference() ? item.mode.toUpperCase() : item.imported ? 'ZIP' : item.builtin ? '기본' : '직접';
      if (item.guide) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = item.guide.src;
        img.style.backgroundColor = item.guide.background;
        b.append(img);
      } else b.append(type);
      b.append(document.createTextNode(item.label));
      b.onclick = () => { status(); show(item); };
      return b;
    }));
    show(items.find(i => i.name === name) || items[0]);
    $('designItems').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest'});
  }
  async function open(type = 'template', slug = '', item) {
    kind = type;
    const sites = getSites();
    target.replaceChildren(new Option(create.open ? '작성 중인 사이트' : '신규 사이트 · 예시 문구',''),
      ...sites.map(s => new Option(s.businessName ? s.businessName + ' · ' + s.slug : s.slug,s.slug)));
    target.disabled = create.open;
    if (slug && sites.some(s=>s.slug === slug)) target.value = slug;
    selected = null;
    $('designItems').replaceChildren();
    frame.hidden = true;
    $('designEmpty').hidden = true;
    $('designName').textContent = '';
    $('designRefs').setAttribute('aria-pressed',String(reference()));
    $('designTemplates').setAttribute('aria-pressed',String(!reference()));
    modal.showModal();
    status('보관함을 여는 중…');
    use.disabled = true;
    try {
      await refresh();
      status();
      draw(item || (create.open ? $(reference() ? 'newReference' : 'newTemplate').value : ''));
    } catch (e) { status(e.message,true); }
  }
  $('btnDesign').onclick = () => open();
  document.querySelectorAll('[data-design-open]').forEach(b => b.onclick = () => {
    const id = b.dataset.designOpen === 'template' ? 'tplSlug' : 'refSlug';
    const slug = b.closest('dialog').querySelector('#'+id)?.value;
    b.closest('dialog').close();
    open(b.dataset.designOpen,slug);
  });
  $('designTemplates').onclick = () => { if (catalog && !uploading) { kind = 'template'; status(); draw(); } };
  $('designRefs').onclick = () => { if (catalog && !uploading) { kind = 'reference'; status(); draw(); } };
  target.onchange = () => { status(); show(selected); };
  modal.onclose = () => { ticket++; frame.removeAttribute('srcdoc'); };
  drop.onclick = () => $('designFile').click();
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('drag'); };
  drop.ondragleave = () => drop.classList.remove('drag');
  drop.ondrop = e => { e.preventDefault(); drop.ondragleave(); upload(e.dataTransfer.files[0]); };
  $('designFile').onchange = e => { upload(e.target.files[0]); e.target.value = ''; };
  async function upload(file) {
    if (!file || uploading) return;
    if (!/\.zip$/i.test(file.name) || !file.size || file.size > 20*1024*1024) return status('20MB 이하의 ZIP 파일을 선택하세요.',true);
    const type = kind;
    drop.disabled = uploading = use.disabled = true;
    status('ZIP과 연결된 파일을 확인하는 중…');
    try {
      const result = await api('/designs/import?kind='+type,{method:'POST',headers:{'Content-Type':'application/zip'},body:file});
      await refresh();
      if (modal.open && type === kind) {
        draw(result.items[0].name);
        const reused = result.items.length - result.added;
        status(result.duplicate ? '모두 보관함에 있습니다. ' + reused + '개 항목'
          : result.added + '개 추가 완료' + (reused ? ' · 기존 ' + reused + '개 유지' : ''));
      }
    } catch (e) { status(e.message,true); }
    finally { drop.disabled = uploading = false; if (!frame.hidden) use.disabled = false; }
  }
  use.onclick = async () => {
    if (!selected) return;
    const slug = target.value, name = selected.name;
    if (!slug) {
      modal.close();
      if (!create.open) await startNew();
      $(reference() ? 'newReference' : 'newTemplate').value = name;
      return;
    }
    use.disabled = true;
    try {
      if (reference()) {
        await api('/designs/attach?'+new URLSearchParams({slug,name}),{method:'POST'});
        addLog(slug+' · 레퍼런스 연결 완료','ok');
      } else {
        await api('/template-set',{method:'POST',body:JSON.stringify({slug,template:name})});
        addLog(slug+' · 디자인 변경 및 재빌드 작업 등록','ok');
      }
      modal.close();
      await loadAll();
    } catch (e) { status(e.message,true); }
    finally { use.disabled = false; }
  };
  function newHint() {
    const words = keywords();
    $('keywordHint').textContent = words.length ? '대표 키워드 · ' + words[0] + '  /  총 ' + words.length + '개' : '쉼표나 줄바꿈으로 구분하세요. 첫 키워드가 대표 검색어입니다.';
    const publish = $('newDeploy').checked;
    submit.textContent = publish ? '생성 및 배포' : '생성 및 빌드';
    $('newMessage').textContent = '홈 본문 8개와 FAQ 6개를 목표로 작성하고, 부족하면 AI에 한 번 더 요청합니다. ' + (publish ? '검증 후 외부에 공개됩니다.' : '빌드 결과는 로컬에 저장됩니다.');
    $('newMessage').classList.remove('error');
  }
  async function startNew() {
    create.showModal();
    newHint();
    $('newBrand').focus();
    submit.disabled = true;
    try { await refresh(); submit.disabled = pending; }
    catch (e) { $('newMessage').textContent = e.message; }
  }
  $('btnNewSite').onclick = startNew;
  $('btnBulk').addEventListener('click',() => refresh().catch(e => addLog(e.message,'err')));
  $('newBrowse').onclick = () => open();
  $('newCancel').onclick = () => create.close();
  $('newKeywords').oninput = $('newDeploy').onchange = newHint;
  form.onsubmit = async e => {
    e.preventDefault();
    if (pending) return;
    const slug = $('newSlug').value.trim() || 'site-' + crypto.getRandomValues(new Uint32Array(1))[0].toString(36).padStart(6,'0');
    const name = $('newBrand').value.trim();
    try {
      if (!name || !keywords().length) throw new Error('업체명과 키워드를 입력하세요.');
      if (getSites().some(s => s.slug === slug)) throw new Error('이미 등록된 사이트 ID입니다. 다른 ID를 입력하세요.');
      const brief = {name, industry:$('newIndustry').value.trim(), keywords:keywords(), template:$('newTemplate').value,
        designReference:$('newReference').value || undefined, createOnly:true};
      const payload = {sites:[{slug,provider:$('newProvider').value,brief}],skipDeploy:!$('newDeploy').checked};
      submit.disabled = pending = true;
      await api('/enqueue',{method:'POST',body:JSON.stringify(payload)});
      form.reset();
      create.close();
      addLog(name + ' · 생성 작업 등록 완료','ok');
      await loadAll();
    } catch (e) { $('newMessage').textContent = e.message; $('newMessage').classList.add('error'); }
    finally { submit.disabled = pending = false; }
  };
  return open;
}
