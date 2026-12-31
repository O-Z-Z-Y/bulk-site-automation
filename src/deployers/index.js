import { deployCloudflarePages } from './cloudflare-pages.js';
import { deployNetlify } from './netlify.js';
import { deployDothome } from './dothome.js';
import { deployCredentials } from '../accounts.js';

import { trackDeployment } from './history.js';
import { notifyDeployment } from '../telegram.js';

export const PROVIDERS = ['cloudflare-pages', 'netlify', 'dothome'];

/**
 * 배포 실행 — 계정 지정(accountId 또는 사이트의 accountId)이 있으면 그 계정의 credentials 로 배포.
 * 계정이 없으면 환경변수(.env) 기본값을 사용.
 */
export async function deploy({ provider, slug, distDir, options = {} }) {
  const result = await trackDeployment({provider, slug}, () => execute(provider, slug, distDir, options));
  notifyDeployment(slug, result);
  return result;
}

async function execute(provider, slug, distDir, options) {
  // 사이트에 배정된 계정 → 옵션 계정 → 프로바이더 기본 계정 순으로 해석
  const creds = deployCredentials(provider, { accountId: options.accountId, slug });
  const merged = { ...options, credentials: creds || options.credentials || null };
  switch (provider) {
    case 'cloudflare-pages':
      return deployCloudflarePages({ slug, distDir, ...merged });
    case 'netlify':
      return deployNetlify({ slug, distDir, ...merged });
    case 'dothome':
      return deployDothome({ slug, distDir, ...merged });
    default:
      throw new Error(`알 수 없는 provider: ${provider} (지원: ${PROVIDERS.join(', ')})`);
  }
}
