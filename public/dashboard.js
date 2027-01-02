import { setupDesigns } from './designs.js?v=3';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const time = iso => iso ? new Date(iso).toTimeString().slice(0, 8) : '–';
const dateTime = iso => iso ? new Date(iso).toLocaleString('ko-KR', {hour12: false}) : '–';
const icons = {
  bell: 'M18 9a6 6 0 0 0-12 0c0 6-3 6-3 8h18c0-2-3-2-3-8M10 21q2 2 4 0',
  dashboard: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  globe: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM2 12h20M12 2q-8 10 0 20 8-10 0-20Z',
  activity: 'M2 12h5l3-9 4 18 3-9h5',
  layers: 'M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5',
  issue: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM12 7v6m0 4v-.2',
  check: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM8 12l2.8 3 5.5-6',
  edit: 'M13 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-8M18 2l4 4-10 10-5 1 1-5Z',
  layout: 'M3 3h18v18H3zM3 9h18M10 9v12',
  search: 'M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0ZM16 16l5 5',
  image: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2ZM3 17l5-5 4 4 4-4 5 5M16 8a1 1 0 1 0-2 0 1 1 0 1 0 2 0Z',
  bookmark: 'M5 21V5q0-2 2-2h10q2 0 2 2v16l-7-5Z',
  link: 'M10 14l4-4M14 15l-4 4a4.95 4.95 0 0 1-7-7l4-4M10 9l4-4a4.95 4.95 0 0 1 7 7l-4 4',
  users: 'M15 21v-2q0-5-6.5-5T2 19v2M12.5 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM16 3a4 4 0 0 1 0 8M18 14q4 1 4 5v2',
  terminal: 'M4 6l6 6-6 6m9 0h7',
  key: 'M14 13a6 6 0 1 0-3-3L2 19v3h4v-3h3v-2h2ZM17 7h.1',
  settings: 'M10 2h4l.6 2.5 2 .9L19 4l2.4 3.6-1.9 1.9.3 2.1 2.2 1.5-1.1 4.1-2.7-.1-1.5 1.6.2 2.1L13 22l-1.2-2.1-2.3-.4-2 1.6-3.2-2.7 1-2.3-1-2L2 13.5V10l2.4-.6 1.1-2-1-2L8 3.2l1.5 1.2ZM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z',
  server: 'M3 3h18v7H3zM3 14h18v7H3zM7 6.5h.1M7 17.5h.1',
  panel: 'M4 3h16q2 0 2 2v14q0 2-2 2H4q-2 0-2-2V5q0-2 2-2ZM9 3v18',
  chevron: 'M9 6l6 6-6 6',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  upRight: 'M6 18 18 6H7m11 0v11',
  external: 'M14 3h7v7M21 3 10 14M18 14v5q0 2-2 2H5q-2 0-2-2V8q0-2 2-2h5',
  refresh: 'M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5M4 14a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
  plus: 'M12 4v16M4 12h16',
  close: 'M6 6l12 12M6 18 18 6',
  moon: 'M21 13a9 9 0 0 1-10-10 9.5 9.5 0 1 0 10 10Z',
  sun: 'M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0ZM12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5',
  rocket: 'M7 11C10 5 15 2 22 2q0 10-9 15ZM7 11H2l4-5h5m2 11v5l5-4v-5M7 16l-4 5 5-2M16 8h.1',
};
function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name] || icons.layers}"/></svg>`;
}

const statusLabel = {done: '완료', running: '실행 중', queued: '대기', failed: '실패'};
const taskTypes = {
  pipeline: ['파이프라인', 'rocket'], build: ['빌드', 'layers'], deploy: ['배포', 'rocket'],
  monitor: ['모니터링', 'activity'], register: ['사이트 등록', 'globe'], respond: ['이슈 대응', 'issue'],
  'respond-auto': ['자동 해결', 'issue'], signup: ['계정 생성', 'users'], designqa: ['디자인 QA', 'layout'],
  keywords: ['키워드', 'search'], rankcheck: ['노출 체크', 'search'], cards: ['카드뉴스', 'image'],
  revise: ['본문 수정', 'edit'], 'template-set': ['템플릿 변경', 'layout'], references: ['레퍼런스 수집', 'link'],
  firstrefs: ['1차 수집', 'bookmark'], plan: ['기획', 'layout'], write: ['작성', 'edit'], qa: ['검수', 'check'],
};
const providerNames = {'cloudflare-pages': 'Cloudflare Pages', netlify: 'Netlify', dothome: '닷홈'};
const taskName = t => taskTypes[t.type]?.[0] || t.type;
const taskSite = t => t.payload?.slug || t.payload?.brief?.name || t.result?.slug || t.payload?.provider || '–';
const deployStatus = s => s.deployStatus || (s.deployError ? 'failed' : s.deployAt ? 'unknown' : 'idle');
function badge(status, label = statusLabel[status]) {
  return `<span class="st ${esc(status)}">${esc(label || status)}</span>`;
}
function siteLink(url, label) {
  return /^https?:\/\//i.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" aria-label="${esc(url)} 새 탭에서 열기" title="${esc(url)}">${label || icon('external')}</a>` : '';
}
function duration(t) {
  if (!t.startedAt || (!t.finishedAt && t.status !== 'running')) return null;
  return (t.finishedAt ? Date.parse(t.finishedAt) : Date.now()) - Date.parse(t.startedAt);
}
function formatMs(ms) {
  return ms == null || !Number.isFinite(ms) ? '–' : ms < 1000 ? Math.round(ms) + 'ms' : (ms / 1000).toFixed(1) + '초';
}
function taskResult(t) {
  const r = t.result || {};
  if (t.status === 'failed') return esc(t.error || '오류 정보 없음');
  if (t.status === 'queued') return '실행 대기 중';
  if (t.status === 'running') return '처리 중';
  const url = r.deploy?.url || r.url || r.result?.url;
  if (url) return siteLink(url, esc(url)) || esc(url);
  if (t.type === 'monitor') return `${esc(r.ok)} / ${esc(r.checked)} 정상`;
  if (t.type === 'register') return r.naver?.registered ? '네이버 등록' : '네이버 미등록';
  if (r.built?.pages) return esc(r.built.pages) + '페이지 빌드 완료';
  return esc(r.slug || '완료');
}
function taskRow(t, index) {
  const type = taskName(t);
  const site = taskSite(t);
  return `<tr class="task">
    <td><button class="task-toggle" aria-expanded="false" aria-controls="details-${index}" aria-label="${esc(type)} ${esc(site)} 상세">
      ${icon(taskTypes[t.type]?.[1])}<span>${esc(type)}</span></button></td>
    <td title="${esc(site)}">${esc(site)}</td><td>${badge(t.status)}</td>
    <td title="${dateTime(t.startedAt)}">${time(t.startedAt)}</td>
    <td>${formatMs(duration(t))}</td><td>${icon('chevron')}</td>
  </tr>
  <tr class="detail" id="details-${index}" hidden><td colspan="6">
    <div>${esc(t.type)} · ${esc(site)} · ${esc(t.id)}</div>
    <div>등록 ${dateTime(t.createdAt)}　시작 ${dateTime(t.startedAt)}　소요 시간 ${formatMs(duration(t))}</div>
    <div class="${t.status === 'failed' ? 'error' : ''}">${taskResult(t)}</div>
  </td></tr>`;
}
function providerIcon(provider) {
  if (provider === 'netlify') return '<svg viewBox="0 0 32 32" aria-hidden="true" fill="#06b5af"><path d="M14 1h3v8h-3zM14 23h3v8h-3zM1 14h7v3H1zm21 0h9v3h-9zM5 6l2-2 6 6-2 2zm0 19 6-6 2 2-6 6zM10 15l3-3h5l3 3v2l-3 3h-5l-3-3z"/></svg>';
  if (provider === 'cloudflare-pages') return '<svg viewBox="0 0 32 32" aria-hidden="true"><path fill="#f68a1e" d="M1 22a6 6 0 0 1 6-6q-1-4 3-4a8 8 0 0 1 15 3l-3 7z"/><path fill="#ffb331" d="m23 22 2-7a7 7 0 0 1 6 7Z"/><path d="M12 19h11" stroke="white" stroke-linecap="round"/></svg>';
  return icon('globe');
}
const koreaTime = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
function deployTime(at) { return Number.isFinite(Date.parse(at)) ? koreaTime.format(new Date(at)) : '기록 없음'; }
const deployLabels = {done:'배포 완료',failed:'배포 실패',unknown:'완료 미확인',idle:'미배포'};
function deploymentHistory(s, status) {
  if (!s.deployAt) return '';
  const entries = s.deployHistory || [];
  const label = status === 'unknown' ? '배포 응답 · 완료 미확인' : deployLabels[status];
  const summary = label + ' ' + deployTime(s.deployAt) + ' KST' + (s.deployDurationMs == null ? '' : ' · 소요 ' + formatMs(s.deployDurationMs));
  if (!entries.length) return '<p class="deployment-time">' + summary + '</p>';
  return '<details class="deployment-time"><summary>' + summary + ' · 이력 ' + entries.length + '건</summary>' +
    entries.map(d => '<div>' + badge(d.status,deployLabels[d.status]) + '<span>' + esc(providerNames[d.provider] || d.provider) + ' · ' +
      (d.startedAt ? deployTime(d.startedAt) + ' → ' : '') + deployTime(d.at) + ' KST · ' + formatMs(d.durationMs) + '</span></div>').join('') + '</details>';
}
function siteRow(s, monitor, expanded) {
  const status = deployStatus(s);
  const reg = s.registration?.naver;
  const name = providerNames[s.provider] || s.provider || '호스팅 미지정';
  return `<article class="site-item">
    <div class="site-line">
      <span class="provider">${providerIcon(s.provider)}</span>
      <div class="site-name"><strong title="${esc(s.slug)}">${esc(s.slug)}</strong><small>${esc(name)}${!expanded && s.deployAt ? " · " + deployTime(s.deployAt).slice(5,16) + " KST" : ""}</small></div>
      ${badge(status,deployLabels[status])}
      <span class="site-link">${siteLink(s.url)}</span>
    </div>
    ${expanded ? `<div class="site-info">
      <strong>${esc(s.businessName || s.title)}</strong> ${siteLink(s.url, esc(s.url))}
      <div class="chips">
        <span class="chip ${monitor ? (monitor.ok ? 'ok' : 'bad') : ''}">모니터링 ${monitor ? (monitor.ok ? '정상' : '이상') : '기록 없음'}</span>
        ${reg ? `<span class="chip">네이버 ${reg.registered ? '등록' : '미등록'}</span>` : ''}
        ${(s.keywords || []).map(k => `<span class="chip"># ${esc(k)}</span>`).join("")}
        <span class="chip">템플릿 ${esc(s.templateLabel || s.template || 'local')}</span>
        ${s.contentCounts ? `<span class="chip">홈 본문 ${esc(s.contentCounts.sections)}개 · FAQ ${esc(s.contentCounts.faq)}개</span>` : ""}
        ${s.revisions ? `<span class="chip">수정 ${esc(s.revisions)}회</span>` : ''}
        ${s.referencesCount ? `<span class="chip">레퍼런스 ${esc(s.referencesCount)}개</span>` : ''}
      </div>
      ${deploymentHistory(s,status)}
      ${s.deployError ? `<div class="error">${esc(s.deployError)}</div>` : ''}
      <div class="site-actions">
        <button type="button" data-design="template" data-slug="${esc(s.slug)}">디자인 변경</button>
        ${s.designReference ? `<button type="button" data-design="reference" data-slug="${esc(s.slug)}">연결된 레퍼런스</button>` : ""}
        <button type="button" data-act="verify" data-slug="${esc(s.slug)}" title="배포 전 미리보기 검증 (디자인 QA)">배포 전 검증</button>
        <button type="button" data-act="inspect" data-slug="${esc(s.slug)}" title="배포 후 검수 (디자인 QA + 모니터링)" ${s.url ? '' : 'disabled'}>배포 후 검수</button>
      </div>
    </div>` : ''}
  </article>`;
}

function drawChart(tasks) {
  const chart = $('chart');
  const width = chart.clientWidth;
  if (!width) return;
  const series = tasks.filter(t => t.status === 'done' && duration(t) != null && duration(t) >= 0)
    .slice(0, Number($('durationLimit').value)).reverse();
  if (!series.length) {
    chart.onpointermove = chart.onpointerleave = chart.onkeydown = chart.onfocus = chart.onblur = null;
    chart.removeAttribute('tabindex');
    $('durationSummary').textContent = '';
    chart.innerHTML = '<div class="empty">완료된 작업이 있으면 소요 시간이 표시됩니다.</div>';
    return;
  }
  const values = series.map(duration);
  const average = values.reduce((a, b) => a + b, 0) / series.length;
  $('durationSummary').innerHTML = `평균 <strong>${formatMs(average)}</strong><span>완료 작업 ${series.length}건 기준</span>`;
  const max = Math.max(4, ...values);
  const stepSize = Math.pow(10, Math.floor(Math.log10(max / 4)));
  const step = Math.ceil(max / 4 / stepSize) * stepSize;
  const left = 42, right = width - 26, top = 12, bottom = 145;
  const points = values.map((ms, i) => ({
    x: series.length === 1 ? (left + right) / 2 : left + (right - left) * i / (series.length - 1),
    y: bottom - (bottom - top) * ms / (step * 4),
  }));
  const ticks = Array.from({length: 5}, (_, i) => {
    const y = bottom - i * (bottom - top) / 4;
    const ms = step * i;
    return `<text x="0" y="${y + 4}">${ms === 0 ? 0 : ms >= 1000 ? ms / 1000 + '초' : ms + 'ms'}</text>
      <path d="M${left} ${y}H${right}" stroke="var(--line)" stroke-dasharray="4 4"/>`;
  });
  const maxIntervals = Math.max(1, Math.floor((right - left) / 70));
  const stride = Math.max(1, Math.ceil((points.length - 1) / maxIntervals));
  for (let n = points.length - 1; n >= 0; n -= stride) {
    const t = new Date(series[n].startedAt);
    const label = time(t);
    ticks.push(`<text x="${points[n].x}" y="170" text-anchor="middle">${label}</text>`);
  }
  let path = `M${points[0].x} ${points[0].y}`;
  points.slice(1).forEach(({x, y}, i) => {
    const prev = points[i], d = (x - prev.x) * .42;
    path += ` C${prev.x + d} ${prev.y} ${x - d} ${y} ${x} ${y}`;
  });
  const last = points.at(-1);
  chart.innerHTML = `<svg width="100%" height="180" aria-label="최근 완료 작업별 소요 시간, 방향키로 탐색">
    <defs><linearGradient id="wash" x1="0" x2="0" y1="0" y2="1">
      <stop stop-color="var(--plot)" stop-opacity=".28"/><stop offset="1" stop-color="var(--plot)" stop-opacity=".02"/>
    </linearGradient></defs>
    ${ticks.join('')}
    <path fill="url(#wash)" d="${path}V${bottom}H${points[0].x}Z"/>
    <path fill="none" stroke="var(--plot)" stroke-width="2.7" d="${path}"/>
    <line id="marker" y1="${top}" y2="${bottom}" stroke="var(--plot)" stroke-dasharray="3 3" opacity="0"/>
    <circle id="point" cx="${last.x}" cy="${last.y}" fill="var(--plot)" stroke="var(--panel)" stroke-width="2" r="5"/>
  </svg><div class="tip" hidden></div>`;
  const tip = chart.querySelector('.tip');
  let selected = series.length - 1;
  function show(i) {
    selected = Math.max(0, Math.min(series.length - 1, i));
    const {x, y} = points[selected], task = series[selected];
    $('marker').setAttribute('x1', x);
    $('marker').setAttribute('x2', x);
    $('marker').setAttribute('opacity', '1');
    $('point').setAttribute('cx', x);
    $('point').setAttribute('cy', y);
    tip.hidden = false;
    tip.innerHTML = `${esc(taskName(task))} · ${formatMs(values[selected])}<br>${dateTime(task.startedAt)}`;
    tip.style.left = Math.min(width - tip.offsetWidth, Math.max(0, x - tip.offsetWidth / 2)) + 'px';
    tip.style.top = (y > 72 ? y - 66 : y + 12) + 'px';
  }
  chart.tabIndex = 0;
  chart.onpointermove = e => show(Math.round((e.clientX - chart.getBoundingClientRect().left - left) / (right - left) * (points.length - 1)));
  chart.onfocus = () => show(selected);
  chart.onkeydown = e => {
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      show(selected + (e.key === 'ArrowRight' ? 1 : -1));
    }
    if (e.key === 'Escape') chart.blur();
  };
  chart.onblur = chart.onpointerleave = () => {
    tip.hidden = true;
    $('marker').setAttribute('opacity', '0');
    $('point').setAttribute('cx', last.x);
    $('point').setAttribute('cy', last.y);
  };
}

function updateSummary(data) {
  const stats = data.queue.stats;
  const total = Object.keys(statusLabel).reduce((sum, key) => sum + (stats[key] || 0), 0);
  const finished = stats.done + stats.failed;
  const issues = data.issues || {};
  const open = (issues.open || 0) + (issues.in_progress || 0);
  const results = Object.values(data.monitor?.results || {});
  $('kSites').textContent = data.sites.length;
  $('sitesSummary').textContent = '배포 완료 ' + data.sites.filter(s => deployStatus(s) === 'done').length + '개';
  $('kRate').textContent = finished ? +(stats.done / finished * 100).toFixed(1) + '%' : '–';
  $('rateSummary').textContent = `${finished}건 중 ${stats.done}건 완료`;
  $('kMonitor').textContent = results.filter(r => !r.ok).length;
  $('monitorSummary').textContent = `${results.length}개 사이트 점검`;
  $('kIssues').textContent = $('issueCount').textContent = open;
  $('issueCount').hidden = !open;
  $('issueSummary').textContent = `처리 중 ${issues.in_progress || 0}건`;
  $('taskCount').textContent = total;
  let start = 0;
  const stops = [];
  for (const key of Object.keys(statusLabel)) {
    const count = stats[key] || 0;
    $('k' + key[0].toUpperCase() + key.slice(1)).textContent = count;
    if (!count) continue;
    const end = start + count / total * 360;
    const gap = count === total ? 0 : Math.min(2, (end - start) / 4);
    stops.push(`var(--${key}) ${start}deg ${end - gap}deg, var(--panel) ${end - gap}deg ${end}deg`);
    start = end;
  }
  $('ring').style.setProperty('--fill', total ? `conic-gradient(${stops.join(',')})` : 'var(--line)');
}

function renderMonitoring(data, view) {
  const filter = $('monitorFilter').value;
  const entries = Object.entries(data.monitor?.results || {});
  const rows = view === 'dashboard' ? entries.slice(0, 5) : entries.filter(([, r]) => !filter || r.ok === (filter === 'ok'));
  const check = ok => ok == null ? '–' : ok ? '<span class="ok">✓</span>' : '<span class="error">✕</span>';
  $('monSub').textContent = data.monitor?.lastRun ? '마지막 점검 ' + time(data.monitor.lastRun) : '';
  $('monBody').innerHTML = rows.map(([slug, r]) => {
    const c = r.checks || {}, g = r.ga4;
    return `<tr>
      <td>${esc(slug)}</td><td>${badge(r.ok ? 'done' : 'failed', r.ok ? '정상' : '이상')}</td>
      <td data-label="HTTP">${esc(c.httpStatus ?? '–')}</td><td data-label="응답 시간">${formatMs(c.responseMs)}</td>
      <td data-label="제목">${check(c.titleOk)}</td><td data-label="사이트맵">${check(c.sitemapOk)}</td><td data-label="robots">${check(c.robotsOk)}</td>
      <td data-label="GA4">${g ? esc([g.pageViews, g.sessions, g.users].join('/')) : '–'}</td>
      <td class="wrap">${esc((r.issues || []).join(' · ')) || '–'}</td>
    </tr>`;
  }).join('') || `<tr><td class="empty" colspan="9">${entries.length ? '선택한 상태의 사이트가 없습니다.' : '모니터링을 실행하면 점검 결과가 표시됩니다.'}</td></tr>`;
}

function setupBulk({api, addLog, loadAll}) {
  const input = $('bulkInput'), send = $('bulkSend'), status = $('bulkSummary');
  const skip = $('skipDeploy');
  let busy = false;
  function validate() {
    send.disabled = true;
    status.classList.remove('error');
    $('bulkExample').disabled = !!input.value.trim();
    if (!input.value.trim()) {
      status.textContent = '등록할 사이트 정보를 입력하세요.';
      return;
    }
    try {
      const data = JSON.parse(input.value);
      const sites = Array.isArray(data) ? data : data?.sites;
      if (!Array.isArray(sites) || !sites.length || sites.some(s => !s || typeof s !== 'object' || Array.isArray(s))) {
        throw new Error('사이트 정보를 하나 이상 담은 배열을 입력하세요.');
      }
      const skipDeploy = skip.checked || data.skipDeploy === true;
      status.textContent = `${sites.length}개 사이트를 ${skipDeploy ? '빌드합니다. 배포는 생략합니다.' : '빌드하고 배포합니다.'}`;
      send.disabled = busy;
      const template = $('bulkTemplate').value;
      const items = template ? sites.map(s => ({...s,brief:{...(s.brief || s),template}})) : sites;
      return {sites:items, provider:data.provider, skipDeploy};
    } catch (e) {
      status.textContent = e instanceof SyntaxError ? 'JSON 형식이 올바르지 않습니다. 따옴표와 쉼표를 확인하세요.' : e.message;
      status.classList.add('error');
    }
  }
  $('btnBulk').onclick = () => { $('bulkModal').showModal(); input.focus(); validate(); };
  $('bulkCancel').onclick = () => $('bulkModal').close();
  $('bulkExample').onclick = () => {
    input.value = JSON.stringify(JSON.parse(input.placeholder), null, 2);
    skip.checked = true;
    validate();
    input.focus();
  };
  input.oninput = skip.onchange = validate;
  send.onclick = async () => {
    const payload = validate();
    if (!payload || busy) return;
    busy = send.disabled = input.disabled = skip.disabled = true;
    try {
      const r = await api('/enqueue', {method: 'POST', body: JSON.stringify(payload)});
      addLog(`대량 등록 완료 · ${r.count}건`, 'ok');
      input.value = '';
      $('bulkModal').close();
      $('bulkTemplate').value = '';
      await loadAll();
    } catch (e) {
      status.textContent = '등록 실패 · ' + e.message;
      status.classList.add('error');
    } finally {
      busy = send.disabled = input.disabled = skip.disabled = false;
    }
  };
  // ---------- AI 등록 (시안 A) ----------
  const aiInput = $('aiBulkInput'), aiRun = $('aiBulkRun'), aiStatus = $('aiBulkStatus'), aiCompany = $('aiBulkCompany'), aiCount = $('aiBulkCount');
  async function loadCompaniesForAI() {
    try {
      const r = await api('/companies');
      const list = r.companies || [];
      if (aiCompany) aiCompany.innerHTML = '<option value="">업체 선택(선택)</option>' + list.filter(c => c.active !== false).map(c => `<option value="${esc(c.id)}">${esc(c.name)} · ${esc(c.phone)}</option>`).join('');
    } catch { /* ignore */ }
  }
  if (aiRun) aiRun.onclick = async () => {
    const instruction = (aiInput?.value || '').trim();
    if (!instruction) { aiStatus.textContent = '지시를 입력하세요.'; aiStatus.classList.add('error'); aiInput.focus(); return; }
    aiRun.disabled = true; aiStatus.classList.remove('error'); aiStatus.textContent = 'AI가 계획을 만드는 중…';
    try {
      const plan = await api('/ai-bulk', { method: 'POST', body: JSON.stringify({ instruction, companyId: aiCompany?.value || undefined, count: Number(aiCount?.value || 3) }) });
      input.value = JSON.stringify({ sites: plan.sites, provider: plan.provider || undefined, skipDeploy: skip.checked }, null, 2);
      aiStatus.textContent = `${plan.summary || ''} · ${plan.count}건 (${(plan.warnings || []).join('; ') || '경고 없음'})`;
      validate();
      addLog(`AI 등록 계획: ${plan.count}건`, 'ok');
    } catch (e) { aiStatus.textContent = 'AI 계획 실패: ' + e.message; aiStatus.classList.add('error'); }
    finally { aiRun.disabled = false; }
  };
  $('btnBulk').addEventListener('click', () => { loadCompaniesForAI(); });
}


export function setupDashboard(services) {
  const titles = {dashboard: '배포 대시보드', sites: '사이트 관리', queue: '작업 큐', monitor: '모니터링', logs: '이벤트 로그', accounts: '계정 현황'};
  const mobile = matchMedia('(max-width: 940px)');
  const pages = {task: 0, site: 0};
  const openTasks = new Set();
  let view, data, toastTimer, openDesign;
  const openHistory = new Set();
  function notify(text, kind) {
    const toast = $('toast');
    document.body.append(toast);
    const modal = document.querySelector('dialog[open]');
    if (modal) modal.append(toast);
    toast.textContent = text;
    toast.className = kind || '';
    toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.hidden = true, 3800);
  }
  function paginate(list, key) {
    const pager = $(key + 'Pager');
    const n = 15;
    const total = Math.ceil(list.length / n);
    pager.hidden = total <= 1 || view === 'dashboard';
    if (view === 'dashboard') return list.slice(0, 5);
    pages[key] = Math.max(0, Math.min(total - 1, pages[key]));
    const page = pages[key];
    if (!pager.hidden) {
      pager.innerHTML = `<button ${page === 0 ? 'disabled' : ''}>이전</button>${page + 1} / ${total}<button ${page + 1 === total ? 'disabled' : ''}>다음</button>`;
      pager.onclick = e => {
        if (e.target.tagName !== 'BUTTON') return;
        pages[key] += e.target === pager.firstElementChild ? -1 : 1;
        renderLists();
        $(key + 'Search').focus();
      };
    }
    return list.slice(page * n, (page + 1) * n);
  }
  function filterList(key, items, status, keywords) {
    if (view === 'dashboard') return items;
    const query = $(key + 'Search').value.trim().toLowerCase();
    const filter = $(key + 'Filter').value;
    return items.filter(item => (!filter || status(item) === filter) && keywords(item).join(' ').toLowerCase().includes(query));
  }
  function toggleTask(row, expanded) {
    row.querySelector('button').setAttribute('aria-expanded', expanded);
    row.nextElementSibling.hidden = !expanded;
  }
  function renderLists() {
    if (!data) return;
    if (view === 'dashboard' || view === 'queue') {
      const tasks = filterList('task', data.queue.tasks, t => t.status, t => [taskName(t), t.type, taskSite(t), t.error]);
      $('queueTitle').textContent = view === 'dashboard' ? '최근 작업' : '작업 목록';
      const capped = data.queue.tasks.length < Number($('taskCount').textContent);
      $('queueSub').textContent = view === 'dashboard' ? '' : `${tasks.length}건${capped ? ' · 최근 100건 기준' : ''}`;
      const visible = paginate(tasks, 'task');
      const focused = document.activeElement.closest('.task')?.dataset.id;
      $('queueBody').innerHTML = visible.map(taskRow).join('') || '<tr><td colspan="6" class="empty">표시할 작업이 없습니다.</td></tr>';
      $('queueBody').querySelectorAll('.task').forEach((row, i) => {
        const id = visible[i].id;
        row.dataset.id = id;
        if (openTasks.has(id)) toggleTask(row, true);
        if (focused === id) row.querySelector('button').focus({preventScroll: true});
        row.onclick = () => {
          if (openTasks.has(id)) openTasks.delete(id);
          else openTasks.add(id);
          toggleTask(row, openTasks.has(id));
        };
      });
    }
    if (view === 'dashboard' || view === 'sites') {
      const sites = filterList('site', data.sites, deployStatus, s => [s.slug, s.title, s.businessName, ...(s.keywords || []), s.provider, providerNames[s.provider], s.url]);
      $('sitesSub').textContent = view === 'dashboard' ? '' : sites.length + '개';
      $('sitesBody').innerHTML = paginate(sites, 'site').map(s => siteRow(s, data.monitor?.results?.[s.slug], view === 'sites')).join('')
        || '<div class="empty">표시할 사이트가 없습니다.</div>';
      for (const button of $('sitesBody').querySelectorAll('[data-design]')) {
        const {slug,design} = button.dataset;
        const site = sites.find(s => s.slug === slug);
        button.onclick = () => openDesign(design,slug,design === 'reference' ? site.designReference : site.template);
        const details = button.closest('.site-item').querySelector('details');
        if (!details) continue;
        details.open = openHistory.has(slug);
        details.ontoggle = () => { if (details.isConnected) details.open ? openHistory.add(slug) : openHistory.delete(slug); };
      }
      // 사이트별 배포 전 검증 / 배포 후 검수 버튼
      $('sitesBody').querySelectorAll('button[data-act="verify"], button[data-act="inspect"]').forEach(btn => {
        btn.onclick = async (e) => {
          e.stopPropagation();
          const slug = btn.dataset.slug;
          const act = btn.dataset.act;
          btn.disabled = true;
          const label = btn.textContent;
          btn.textContent = act === 'verify' ? '검증 중…' : '검수 중…';
          try {
            const path = act === 'verify' ? '/verify' : '/inspect';
            const res = await services.api(path, { method: 'POST', body: JSON.stringify({ slug, createIssues: true, wait: true }) });
            const r = res?.result || {};
            if (act === 'verify') services.addLog(`배포 전 검증 ${slug}: ${r.ok ? '통과' : '실패'} (${r.score ?? '?'}점) ${r.previewUrl || ''}`, r.ok ? 'ok' : 'err');
            else services.addLog(`배포 후 검수 ${slug}: ${r.ok ? '정상' : '이상'} (디자인 ${r.score ?? '?'}점 / 모니터 ${r.monitor?.ok ?? '?'}/${r.monitor?.checked ?? '?'})`, r.ok ? 'ok' : 'err');
            await services.loadAll?.();
          } catch (err) {
            services.addLog(`${act === 'verify' ? '검증' : '검수'} 실패 ${slug}: ${err.message}`, 'err');
          } finally {
            btn.disabled = false;
            btn.textContent = label;
          }
        };
      });
    }
    if (view === 'dashboard' || view === 'monitor') renderMonitoring(data, view);
  }
  function render(next) {
    $('lastUpdate').textContent = time(next.time) + ' 업데이트';
    $('loadError').hidden = true;
    const same = data && ['queue', 'sites', 'monitor', 'issues'].every(k => JSON.stringify(data[k]) === JSON.stringify(next[k]));
    data = next;
    if (!same) {
      updateSummary(data);
      if (view === 'dashboard') drawChart(data.queue.tasks);
    }
    if (!same || data.queue.stats.running) renderLists();
  }
  function menu(show, focus = false) {
    const overlay = mobile.matches && show;
    document.body.classList.toggle('menu-open', overlay);
    document.body.classList.toggle('compact', !mobile.matches && !show);
    $('shade').hidden = !overlay;
    $('sidebar').inert = !show;
    $('workspace').inert = overlay;
    $('menu').setAttribute('aria-expanded', show);
    if (focus && mobile.matches) $(show ? 'closeMenu' : 'menu').focus();
  }
  function reloadView() {
    if (view === 'accounts') return services.loadAccounts();
  }
  function navigate(initial = false) {
    const [key, filter] = location.hash.slice(1).split('/');
    if (key === 'main') return;
    if (key === 'telegram') {
      history.replaceState(null, '', '#dashboard');
      $('btnTelegram').click();
    }
    view = Object.hasOwn(titles, key) ? key : 'dashboard';
    $('main').dataset.view = view;
    $('current').textContent = view === 'dashboard' ? '대시보드' : titles[view];
    $('title').textContent = titles[view];
    document.title = titles[view] + ' · BulkSite';
    document.querySelectorAll('[data-views]').forEach(el => el.hidden = !el.dataset.views.split(' ').includes(view));
    document.querySelectorAll('nav a').forEach(link => {
      if (link.hash === '#' + view) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });
    if (mobile.matches) menu(false);
    for (const key of ['task', 'site']) {
      pages[key] = 0;
      $(key + 'Search').value = '';
    }
    $('taskFilter').value = view === 'queue' && Object.hasOwn(statusLabel, filter) ? filter : '';
    $('monitorFilter').value = view === 'monitor' && filter === 'bad' ? 'bad' : '';
    $('siteFilter').value = '';
    renderLists();
    reloadView();
    if (!initial) $('title').focus({preventScroll: true});
    window.scrollTo(0, 0);
  }
  function theme() {
    const dark = document.documentElement.dataset.theme === 'dark';
    $('theme').innerHTML = icon(dark ? 'sun' : 'moon');
    $('theme').title = dark ? '라이트 모드' : '다크 모드';
    $('theme').setAttribute('aria-label', $('theme').title);
  }
  function start() {
    document.querySelectorAll('[data-icon]').forEach(el => el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon)));
    document.querySelectorAll('dialog').forEach(dialog => {
      dialog.querySelector('.dismiss').onclick = () => dialog.close();
      dialog.addEventListener('click', e => { if (e.target === dialog) dialog.close(); });
    });
    $('theme').onclick = () => {
      const root = document.documentElement;
      root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
      localStorage.setItem('bsa_theme', root.dataset.theme);
      theme();
    };
    theme();
    $('openIssues').onclick = () => $('btnIssues').click();
    $('quickSettings').onclick = () => $('btnSettings').click();
    $('accClose').onclick = () => location.hash = 'dashboard';
    $('menu').onclick = () => menu($('sidebar').inert, true);
    $('closeMenu').onclick = $('shade').onclick = () => menu(false, true);
    $('sidebar').addEventListener('click', e => {
      const link = e.target.closest('a');
      if (link?.hash === location.hash) navigate();
      if (mobile.matches && e.target.closest('a,button')) menu(false, true);
    }, true);
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && document.body.classList.contains('menu-open')) menu(false, true);
    });
    mobile.onchange = () => menu(!mobile.matches);
    menu(!mobile.matches);
    for (const key of ['task', 'site']) {
      $(key + 'Search').oninput = $(key + 'Filter').onchange = () => { pages[key] = 0; renderLists(); };
    }
    $('monitorFilter').onchange = renderLists;
    $('durationLimit').onchange = () => { if (data) drawChart(data.queue.tasks); };
    new ResizeObserver(() => { if (data) drawChart(data.queue.tasks); }).observe($('chart'));
    window.addEventListener('hashchange', () => navigate());
    setupBulk(services);
    openDesign = setupDesigns({...services, getSites:() => data?.sites || []});
    setupTelegram(services.api);
    navigate(true);
  }
  return {render, notify, start, reloadView, getSites: () => data?.sites || []};
}


function setupTelegram(api) {
  const modal = $('telegramModal');
  const fields = $('tgFields');
  const feedback = $('tgMessage');
  let code, revision = 0;
  function clearLink() {
    code = null;
    $('tgStart').removeAttribute('href');
    $('tgPairing').hidden = true;
  }
  function clearSecrets() {
    clearLink();
    $('tgToken').value = $('tgId').value = '';
    $('tgManual').open = false;
  }
  function display(config) {
    clearSecrets();
    $('tgState').textContent = config.enabled ? '알림 켜짐' : config.paired ? '알림 꺼짐' : '미연결';
    $('tgState').className = config.enabled ? 'chip ok' : 'chip';
    $('tgEnabled').checked = config.enabled;
    $('tgIssues').checked = config.issues;
    $('tgDeploys').checked = config.deploys;
    $('tgTest').disabled = !config.paired;
    $('tgDisconnect').hidden = !config.hasToken;
    $('tgToken').placeholder = config.hasToken ? '저장된 토큰 사용 중' : 'BotFather에서 발급한 토큰';
    $('tgId').placeholder = config.paired ? '저장된 개인 채팅 사용 중' : '개인 채팅 ID (숫자)';
  }
  async function request(action, values = {}) {
    const id = ++revision;
    fields.disabled = true;
    feedback.className = 'hint';
    feedback.textContent = '확인 중…';
    try {
      const result = await api('/telegram', action ? {method: 'POST', body: JSON.stringify({action, ...values})} : {});
      if (id !== revision) return;
      if (action === 'link') {
        code = result.code;
        $('tgStart').href = result.link;
        $('tgPairing').hidden = false;
        $('tgStart').focus();
      } else if (action !== 'test') display(result);
      feedback.textContent = ({
        save: '설정을 저장했습니다.', test: '테스트 메시지를 전송했습니다.', disconnect: '연결을 해제했습니다.',
        pair: `개인 채팅 ID ${result.chatId} 연결 완료. 자동 알림을 켜고 저장하세요.`,
      })[action] || '';
    } catch (e) {
      if (id !== revision) return;
      if (e.message === 'API_TOKEN') {
        fields.hidden = true;
        $('tgAuth').hidden = false;
        feedback.textContent = '';
      } else {
        feedback.className = 'error';
        feedback.textContent = e.message;
      }
    } finally {
      if (id === revision) fields.disabled = false;
    }
  }
  $('btnTelegram').onclick = () => {
    fields.hidden = false;
    $('tgAuth').hidden = true;
    $('tgState').textContent = '';
    modal.showModal();
    request();
  };
  modal.onclose = () => { revision++; clearSecrets(); feedback.textContent = ''; };
  $('tgAuthButton').onclick = () => {
    modal.close();
    $('btnToken').click();
    $('tokenModal').addEventListener('close', () => {
      if (localStorage.getItem('bsa_token')) $('btnTelegram').click();
    }, {once:true});
  };
  $('tgToken').oninput = clearLink;
  $('tgLink').onclick = () => request('link', {token: $('tgToken').value.trim()});
  $('tgPair').onclick = () => request('pair', {code});
  $('tgTest').onclick = () => request('test');
  $('tgDisconnect').onclick = () => { if (confirm('저장된 봇 토큰과 개인 채팅 ID를 지우고 알림을 끌까요?')) request('disconnect'); };
  $('tgSave').onclick = () => request('save', {
    token: $('tgToken').value.trim(), chatId: $('tgId').value.trim(), enabled: $('tgEnabled').checked,
    issues: $('tgIssues').checked, deploys: $('tgDeploys').checked,
  });
}
