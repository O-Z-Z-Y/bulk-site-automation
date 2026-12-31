/**
 * 템플릿 레지스트리
 *  - templates/static-site/<name>.html 을 템플릿으로 관리
 *  - 기본 제공: local(기본 page.html), landing, clean
 *  - 커스텀: templates/static-site/*.html 파일을 추가하면 자동 인식 + 템플릿 생성 API로 LLM 이 만든 HTML 저장 가능
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.js';
import { chatJson } from './llm.js';
import { log } from './logger.js';

import { listDesigns, designPath } from './design-library.js';

export const TEMPLATE_DIR = path.join(ROOT, 'templates', 'static-site');

export const BUILTIN_TEMPLATES = {
  local: { file: 'page.html', label: '로컬 (소개형)', desc: '풍경 일러스트와 서비스 소개' },
  landing: { file: 'landing.html', label: '랜딩 (강조형)', desc: '중앙 헤드라인과 문의 버튼' },
  clean: { file: 'clean.html', label: '클린 (문서형)', desc: '목차와 본문을 나란히 배치한 안내서' },
};

export function templateDir() {
  fs.mkdirSync(TEMPLATE_DIR, { recursive: true });
  return TEMPLATE_DIR;
}

/** 템플릿 목록 (내장 + 사용자 추가 파일) */
export function listTemplates() {
  const dir = templateDir();
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.html'));
  const used = new Set(Object.values(BUILTIN_TEMPLATES).map((t) => t.file));
  const out = [];
  for (const [name, meta] of Object.entries(BUILTIN_TEMPLATES)) {
    if (files.includes(meta.file)) {
      out.push({ name, file: meta.file, label: meta.label, desc: meta.desc, builtin: true });
    }
  }
  for (const f of files) {
    if (used.has(f)) continue;
    const name = f.replace(/\.html$/, '');
    out.push({ name, file: f, label: `커스텀: ${name}`, desc: `${f} (직접/자동 생성)`, builtin: false });
  }
  for (const item of listDesigns()) {
    if (item.kind === 'template') out.push({name:item.name, file:item.source, label:item.label, desc:'ZIP · ' + item.source, builtin:false, imported:true});
  }
  return out;
}

export function resolveTemplate(name) {
  const dir = templateDir();
  if (!name) return { name: 'local', file: 'page.html', path: path.join(dir, 'page.html') };
  if (typeof name !== 'string' || /[\\/:]/.test(name)) throw new Error('템플릿 이름을 확인하세요.');
  if (/^zip-[a-f0-9]{20}-/.test(name)) return { name, file:name+'.html', path:designPath(name), imported:true };
  const builtin = Object.hasOwn(BUILTIN_TEMPLATES,name) && BUILTIN_TEMPLATES[name];
  if (builtin) {
    const p = path.join(dir, builtin.file);
    if (fs.existsSync(p)) return { name, file: builtin.file, path: p };
  }
  // 사용자 파일 이름 직접 지정 가능 (확장자 유무 무관)
  const file = name.endsWith('.html') ? name : name + '.html';
  const p = path.join(dir, file);
  if (fs.existsSync(p)) return { name: name.replace(/\.html$/, ''), file, path: p };
  return { name: 'local', file: 'page.html', path: path.join(dir, 'page.html') };
}

export function getTemplateSource(name) {
  const t = resolveTemplate(name);
  return fs.existsSync(t.path) ? fs.readFileSync(t.path, 'utf8') : null;
}

/**
 * LLM 이 만든 HTML 을 새 템플릿으로 저장
 * @param {string} name 템플릿 이름 (영문/숫자/-/_)
 * @param {string} html 별도 HTML (없으면 LLM 생성)
 */
export async function createTemplate(name, html) {
  const safeName = String(name || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeName) throw new Error('템플릿 이름이 필요합니다 (영문/숫자/-/_).');
  const dir = templateDir();
  const file = path.join(dir, `${safeName}.html`);

  let htmlContent = html;
  if (!htmlContent) {
    const { data } = await chatJson({
      model: 'openai/gpt-4o-mini',
      messages: [
        {
          role: 'system',
          content: `너는 정적 HTML 템플릿 디자이너다.
- 다음 플레이스홀더를 반드시 포함한 완전한 HTML 문서 하나를 출력한다 (JSON {"html":"..."} 형식).
- 플레이스홀더: {{title}}, {{description}}, {{canonical}}, {{#naverVerification}}<meta name="naver-site-verification" content="{{naverVerification}}" />{{/naverVerification}}, {{#ga4Id}}...gtag...{{/ga4Id}} (그대로 포함), {{#sections}}...{{heading}}...{{{html}}}...{{/sections}}, {{#faq.length}}...{{#faq}}...{{q}}...{{a}}...{{/faq}}...{{/faq.length}}, {{#jsonLd}}...{{{jsonLd}}}...{{/jsonLd}}, {{year}}, {{siteName}}, {{#cta}}...{{/cta}}
- 인라인 <style> 만 사용하고 외부 리소스는 허용하지 않는다.
- 모던하고 반응형이며 접근성 좋은 디자인으로 만든다.`,
        },
        { role: 'user', content: `템플릿 이름: ${safeName}\n목적: 사업자 홈페이지/랜딩 (한국어)` },
      ],
      temperature: 0.7,
      maxTokens: 6000,
    });
    htmlContent = data.html || data.content || '';
    if (!htmlContent) throw new Error('LLM 응답에 html 이 없습니다.');
  }

  fs.writeFileSync(file, htmlContent, 'utf8');
  log.info('템플릿 저장', { name: safeName, file });
  return { name: safeName, file: path.basename(file), path: file, chars: htmlContent.length };
}

export function deleteTemplate(name) {
  const safeName = String(name || '').replace(/[^a-zA-Z0-9_-]/g, '');
  const file = path.join(templateDir(), `${safeName}.html`);
  const builtinFiles = new Set(Object.values(BUILTIN_TEMPLATES).map((t) => t.file));
  if (builtinFiles.has(`${safeName}.html`)) throw new Error('내장 템플릿은 삭제할 수 없습니다.');
  if (!fs.existsSync(file)) throw new Error('템플릿 없음: ' + safeName);
  fs.unlinkSync(file);
  return { deleted: safeName };
}
