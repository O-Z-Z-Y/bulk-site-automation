/**
 * 의존성 없는 초경량 Mustache 유사 렌더러
 *  - {{var}} : HTML escape
 *  - {{{var}}} : raw
 *  - {{#list}}...{{/list}} : 배열 반복 / 값이 truthy면 1회
 *  - {{^list}}...{{/list}} : 비어있을 때
 *  - {{#faq.length}} 처럼 경로 지원
 */
function lookup(ctx, keyPath) {
  const parts = String(keyPath).trim().split('.');
  let cur = ctx;
  for (const p of parts) {
    if (cur == null) return undefined;
    cur = cur[p];
  }
  return cur;
}

function escapeHtml(v) {
  return String(v ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderTemplate(tpl, ctx) {
  const render = (template, context) => {
    let out = '';
    let i = 0;
    while (i < template.length) {
      const start = template.indexOf('{{', i);
      if (start === -1) {
        out += template.slice(i);
        break;
      }
      out += template.slice(i, start);

      // raw {{{ }}}
      if (template.startsWith('{{{', start)) {
        const end = template.indexOf('}}}', start);
        if (end === -1) {
          out += template.slice(start);
          break;
        }
        const key = template.slice(start + 3, end).trim();
        out += String(lookup(context, key) ?? '');
        i = end + 3;
        continue;
      }

      const end = template.indexOf('}}', start);
      if (end === -1) {
        out += template.slice(start);
        break;
      }
      const token = template.slice(start + 2, end).trim();

      // 섹션 시작 {{#...}}
      if (token.startsWith('#')) {
        const name = token.slice(1).trim();
        const closeTag = `{{/${name}}}`;
        const closeIdx = template.indexOf(closeTag, end + 2);
        if (closeIdx === -1) {
          out += template.slice(start, end + 2);
          i = end + 2;
          continue;
        }
        const inner = template.slice(end + 2, closeIdx);
        const val = lookup(context, name);
        if (Array.isArray(val)) {
          for (const item of val) {
            out += render(inner, typeof item === 'object' && item ? { ...context, ...item } : { ...context, '.': item, this: item });
          }
        } else if (val) {
          out += render(inner, typeof val === 'object' ? { ...context, ...val } : context);
        }
        i = closeIdx + closeTag.length;
        continue;
      }

      // 반전 섹션 {{^...}}
      if (token.startsWith('^')) {
        const name = token.slice(1).trim();
        const closeTag = `{{/${name}}}`;
        const closeIdx = template.indexOf(closeTag, end + 2);
        if (closeIdx === -1) {
          out += template.slice(start, end + 2);
          i = end + 2;
          continue;
        }
        const inner = template.slice(end + 2, closeIdx);
        const val = lookup(context, name);
        const isEmpty = val == null || val === false || val === 0 || val === '' || (Array.isArray(val) && val.length === 0);
        if (isEmpty) out += render(inner, context);
        i = closeIdx + closeTag.length;
        continue;
      }

      // 일반 변수
      const val = lookup(context, token);
      out += escapeHtml(val ?? '');
      i = end + 2;
    }
    return out;
  };
  return render(tpl, ctx);
}
