/**
 * 레퍼런스 수집기
 *  - URL 목록을 받아 각 페이지의 title / meta description / h1~h3 / 주요 텍스트 샘플을 수집
 *  - references 를 사이트별 sites/<slug>/references.json 에 저장
 *  - 선택적으로 LLM 요약(refsSummary)을 만든다
 *  - planner/writer 프롬프트에 references·refsSummary 가 전달되어 카피에 반영
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.js';
import { log } from './logger.js';
import { getSite, saveSite } from './sites.js';
import { chatJson } from './llm.js';

const UA = 'Mozilla/5.0 (compatible; BulkSiteRefCollector/1.0)';

function stripTags(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function firstMatch(re, s) {
  const m = String(s || '').match(re);
  return m ? stripTags(m[1]).trim() : '';
}

export function extractReference(html, url) {
  const title = firstMatch(/<title[^>]*>([\s\S]*?)<\/title>/i, html);
  const description =
    firstMatch(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)["']/i, html) ||
    firstMatch(/<meta[^>]+content=["']([^"']*)["'][^>]+name=["']description["']/i, html);
  const h1 = Array.from(html.matchAll(/<h1[^>]*>([\s\S]*?)<\/h1>/gi)).map((m) => stripTags(m[1])).filter(Boolean);
  const h2 = Array.from(html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/gi)).map((m) => stripTags(m[1])).filter(Boolean).slice(0, 12);
  const headings = Array.from(html.matchAll(/<h([1-3])[^>]*>([\s\S]*?)<\/h\1>/gi))
    .map((m) => ({ level: Number(m[1]), text: stripTags(m[2]) }))
    .filter((h) => h.text)
    .slice(0, 20);
  const text = stripTags(html).slice(0, 1500);
  return {
    url,
    title,
    description: description.slice(0, 300),
    h1: h1.slice(0, 5),
    h2,
    headings,
    snippet: text.slice(0, 400),
    fetchedAt: new Date().toISOString(),
  };
}

export async function collectOne(url) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml' },
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      return { url, httpStatus: res.status, error: `HTTP ${res.status}`, fetchedAt: new Date().toISOString(), finalUrl: res.url || url };
    }
    const html = await res.text();
    const ref = extractReference(html, url);
    return { ...ref, httpStatus: res.status, finalUrl: res.url || url };
  } catch (e) {
    const msg = String(e.message || e);
    const code = e.code || (e.cause && e.cause.code) || '';
    const dead = /ENOTFOUND|NXDOMAIN|EAI_AGAIN|ECONNREFUSED|ETIMEDOUT|CERT|SSL|ERR_TLS/i.test(code + ' ' + msg);
    return { url, error: msg, errorCode: code || (dead ? 'DEAD' : 'FETCH'), dead, fetchedAt: new Date().toISOString() };
  } finally {
    clearTimeout(t);
  }
}

/** URL 배열 수집 */
export async function collectReferences(urls = []) {
  const list = (Array.isArray(urls) ? urls : String(urls || '').split(/[\n,]/)).map((u) => String(u).trim()).filter(Boolean);
  const results = [];
  for (const u of list) {
    results.push(await collectOne(u));
  }
  log.info('레퍼런스 수집 완료', { count: results.length });
  return results;
}

/** 레퍼런스 간단 요약 (LLM 없이): 공통 헤딩 패턴/톤 힌트 */
export function summarizeReferences(refs = []) {
  const ok = refs.filter((r) => r && !r.error);
  const headings = {};
  for (const r of ok) {
    for (const h of r.headings || []) {
      const key = h.text.slice(0, 30);
      headings[key] = (headings[key] || 0) + 1;
    }
  }
  const topHeadings = Object.entries(headings)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([text, count]) => ({ text, count }));
  const titles = ok.map((r) => r.title).filter(Boolean).slice(0, 10);
  return { count: ok.length, topHeadings, titles };
}

/** 수집 결과를 사이트에 저장하고 LLM 요약 생성 */
export async function saveReferences(slug, refs, { summarize = true, summary = null } = {}) {
  const site = getSite(slug);
  if (!site) throw new Error(`사이트 없음: ${slug}`);
  let summaryOut = summary;
  if (!summaryOut && summarize && refs.some((r) => !r.error)) {
    try {
      const { data } = await chatJson({
        model: 'openai/gpt-4o-mini',
        messages: [
          { role: 'system', content: '너는 웹 카피 분석가다. 레퍼런스 페이지들의 제목/헤딩/설명을 보고 공통 구조와 카피 톤, 차별화 포인트를 요약해 JSON {"summary":"...","structure":["..."],"tone":"...","ideas":["..."]} 로만 반환한다.' },
          { role: 'user', content: JSON.stringify(refs.map((r) => ({ url: r.url, title: r.title, description: r.description, headings: r.headings, snippet: r.snippet }))) },
        ],
        temperature: 0.4,
        maxTokens: 1200,
      });
      summaryOut = data;
    } catch (e) {
      log.warn('레퍼런스 요약 실패(수집 데이터만 저장)', { error: String(e.message || e) });
    }
  }
  if (!summaryOut) summaryOut = summarizeReferences(refs);
  const file = path.join(site.dir, 'references.json');
  fs.mkdirSync(site.dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ collectedAt: new Date().toISOString(), refs, summary: summaryOut }, null, 2));
  saveSite({ ...site, references: { file, count: refs.length, summary: summaryOut, updatedAt: new Date().toISOString() } });
  return { slug, file, count: refs.length, summary: summaryOut };
}

export function loadReferences(slug) {
  const site = getSite(slug);
  if (!site) return null;
  const file = path.join(site.dir, 'references.json');
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * 1차 템플릿 레퍼런스 팩 (references/sources-1차.json) 운영
 *  - 한 번에 전부 긁지 않고 sample 개수만 수집(기본 40개), 병렬 제한
 *  - 결과: references/sources-1차.results.json  (수집 결과) 
 *          references/sources-1차.summary.json  (구조 요약: 공통 헤딩/제목/톤)
 */
export function resolveFirstRefsPath(file = 'sources-1차.json') {
  return path.join(ROOT, 'references', file);
}

export function listFirstRefs({ limit = 0 } = {}) {
  const f = resolveFirstRefsPath();
  if (!fs.existsSync(f)) return [];
  const data = JSON.parse(fs.readFileSync(f, 'utf8'));
  const urls = Array.isArray(data) ? data : data.urls || [];
  return limit ? urls.slice(0, limit) : urls;
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (i < list.length) {
      const idx = i++;
      try {
        out[idx] = await fn(list[idx], idx);
      } catch (e) {
        out[idx] = { url: list[idx], error: String(e.message || e) };
      }
    }
  });
  await Promise.all(workers);
  return out;
}

/**
 * 1차 레퍼런스 샘플 수집 + 요약 저장
 * @param {{sample?: number, offset?: number, concurrency?: number}} opts
 */
export async function collectFirstRefs({ sample = 40, offset = 0, concurrency = 6 } = {}) {
  const all = listFirstRefs();
  const outFile = resolveFirstRefsPath('sources-1차.results.json');
  const sumFile = resolveFirstRefsPath('sources-1차.summary.json');
  // 기존 결과에 누적 (재실행 시 이미 성공한 URL 은 건너뜀)
  let prev = [];
  try { prev = JSON.parse(fs.readFileSync(outFile, 'utf8')); } catch { prev = []; }
  const prevMap = new Map(prev.map((r) => [r.url, r]));
  const candidate = all.slice(offset);
  const todo = candidate.filter((u) => {
    const p = prevMap.get(u);
    if (!p) return true;
    if (p.dead) return false; // 죽은 도메인은 재시도 안 함
    if (!p.error) return false; // 이미 성공
    return true; // 404/403 등은 다시 시도 가능
  }).slice(0, sample);

  const results = todo.length ? await mapLimit(todo, concurrency, (u) => collectOne(u)) : [];
  const ok = results.filter((r) => !r.error);
  const merged = new Map(prevMap);
  for (const r of results) merged.set(r.url, r);

  const allResults = [...merged.values()];
  const allOk = allResults.filter((r) => !r.error);
  const deadCount = allResults.filter((r) => r.dead).length;
  const httpFail = allResults.filter((r) => r.error && !r.dead).length;
  const titles = allOk.map((r) => r.title).filter(Boolean);
  const headings = {};
  for (const r of allOk) for (const h of r.headings || []) headings[h.text.slice(0, 40)] = (headings[h.text.slice(0, 40)] || 0) + 1;
  const topHeadings = Object.entries(headings).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([text, count]) => ({ text, count }));

  const pack = {
    collectedAt: new Date().toISOString(),
    totalInList: all.length,
    sampled: allResults.length,
    ok: allOk.length,
    failed: deadCount + httpFail,
    dead: deadCount,
    httpFail,
    sampleTitles: titles.slice(0, 15),
    topHeadings,
    summary: summarizeReferences(allOk),
  };
  fs.writeFileSync(outFile, JSON.stringify(allResults, null, 2), 'utf8');
  fs.writeFileSync(sumFile, JSON.stringify(pack, null, 2), 'utf8');
  log.info('1차 레퍼런스 수집', { total: all.length, tried: results.length, ok: ok.length, dead: deadCount, httpFail });
  return pack;
}

/** 프롬프트에 주입할 1차 레퍼런스 요약 텍스트 (짧게) */
export function firstRefsSummaryText() {
  const sumFile = resolveFirstRefsPath('sources-1차.summary.json');
  if (!fs.existsSync(sumFile)) return '';
  try {
    const p = JSON.parse(fs.readFileSync(sumFile, 'utf8'));
    const lines = [];
    lines.push(`- 1차 레퍼런스 ${p.totalInList}개 중 ${p.sampled}개 샘플 수집(성공 ${p.ok})`);
    if (p.sampleTitles?.length) lines.push(`- 대표 제목: ${p.sampleTitles.join(' / ')}`);
    if (p.topHeadings?.length) lines.push(`- 자주 쓰인 헤딩/구조: ${p.topHeadings.slice(0, 12).map((h) => `${h.text}(${h.count})`).join(', ')}`);
    return lines.join('\n');
  } catch {
    return '';
  }
}

/** 1차 레퍼런스 수집 상태 요약 (UI/API 표시용) */
export function firstRefsStatus() {
  const sumFile = resolveFirstRefsPath('sources-1차.summary.json');
  if (!fs.existsSync(sumFile)) return { exists: false };
  try {
    const p = JSON.parse(fs.readFileSync(sumFile, 'utf8'));
    return { exists: true, ...p };
  } catch {
    return { exists: false };
  }
}
