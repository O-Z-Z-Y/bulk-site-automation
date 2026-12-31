import { deployCloudflarePages } from './cloudflare-pages.js';
import { deployNetlify } from './netlify.js';
import { deployDothome } from './dothome.js';

export const PROVIDERS = ['cloudflare-pages', 'netlify', 'dothome'];

export function deploy({ provider, slug, distDir, options = {} }) {
  switch (provider) {
    case 'cloudflare-pages':
      return deployCloudflarePages({ slug, distDir, ...options });
    case 'netlify':
      return deployNetlify({ slug, distDir, ...options });
    case 'dothome':
      return deployDothome({ slug, distDir, ...options });
    default:
      throw new Error(`?????녿뒗 provider: ${provider} (吏?? ${PROVIDERS.join(', ')})`);
  }
}

