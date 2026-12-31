import { plainText } from '../topics.js';

export const HOME_TARGET = {sections:8,faq:6};

const key = value => plainText(value).normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu,'');
const array = value => Array.isArray(value) ? value : [];
export const homePage = pages => array(pages).find(p=>p.slug==='/') || array(pages)[0];

function missingRows(rows, extra, label, body, total) {
  const list = [...array(rows)];
  const titles = new Set(), texts = new Set();
  let count = 0;
  function record(row) {
    const title = key(row?.[label]), text = key(row?.[body]);
    if (!title || !text || titles.has(title) || texts.has(text)) return false;
    titles.add(title);
    texts.add(text);
    count++;
    return true;
  }
  for (const row of list) record(row);
  for (const row of array(extra)) {
    if (count >= total) break;
    if (record(row)) list.push(row);
  }
  return {list,count};
}

export function contentCounts(site) {
  const page = homePage(site.pages) || site;
  return {sections:array(page.sections).length,faq:array(page.faq || site.faq).length};
}

// Prefer finished copy. Never replace it with a shorter plan or repeat a paragraph to meet the target.
export async function completeHome(pages, plan, supplement) {
  const home = homePage(pages);
  if (!home) return {};
  const planned = array(plan.pages).find(p => p.slug === home.slug);
  function fill(extra) {
    const sections = missingRows(home.sections,extra?.sections,'heading','body',HOME_TARGET.sections);
    const faq = missingRows(home.faq,extra?.faq,'q','a',HOME_TARGET.faq);
    home.sections = sections.list;
    home.faq = faq.list;
    return {sections:Math.max(0,HOME_TARGET.sections-sections.count),faq:Math.max(0,HOME_TARGET.faq-faq.count)};
  }
  let missing = fill(planned);
  if (!missing.sections && !missing.faq) return {};
  let usage;
  try {
    const result = await supplement({
      missing, businessName:plan.businessName, title:home.title, description:home.description || plan.description,
      primaryKeyword:plan.seo?.primaryKeyword, headings:home.sections.map(s=>s.heading), questions:home.faq.map(f=>f.q),
    });
    usage = result.usage;
    missing = fill(result.data);
  } catch {
    // A missing optional addition should not discard a completed draft.
  }
  const warning = missing.sections || missing.faq ? {
    severity:'warn',page:home.slug,
    message:`홈 구성 확인 필요 · 서로 다른 본문 ${HOME_TARGET.sections-missing.sections}/${HOME_TARGET.sections}개, FAQ ${HOME_TARGET.faq-missing.faq}/${HOME_TARGET.faq}개`,
  } : null;
  return {usage,warning};
}
