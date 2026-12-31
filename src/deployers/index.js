import { deployCloudflarePages } from './cloudflare-pages.js';
import { deployNetlify } from './netlify.js';
import { deployDothome } from './dothome.js';
import { notifyDeployment } from '../telegram.js';

export const PROVIDERS = ['cloudflare-pages', 'netlify', 'dothome'];

export async function deploy({ provider, slug, distDir, options = {} }) {
  const handlers = { 'cloudflare-pages': deployCloudflarePages, netlify: deployNetlify, dothome: deployDothome };
  if (!Object.hasOwn(handlers, provider)) throw new Error(`지원하지 않는 provider: ${provider}`);
  const result = await handlers[provider]({ slug, distDir, ...options });
  notifyDeployment(slug, result);
  return result;
}

