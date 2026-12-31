import { stripVTControlCharacters } from 'node:util';

// Wrangler can exit successfully and print a URL even when it couldn't confirm publication.
export function wranglerState(output) {
  const text = stripVTControlCharacters(String(output || ''));
  return /Deployment complete!\s+Take a peek over at https:\/\//i.test(text) ? 'ready' : 'unknown';
}

export function deploymentStatus(result) {
  if (!result) return 'idle';
  if (result.state === 'error' || ['failure', 'canceled'].includes(result.status)) return 'failed';
  if (result.provider === 'dothome') return 'done';
  if (result.provider === 'cloudflare-pages') {
    // Older records have either an API stage or the final lines of the CLI log.
    if (result.stage === 'deploy' && result.status === 'success') return 'done';
    return (result.state || wranglerState(result.log)) === 'ready' ? 'done' : 'unknown';
  }
  return result.state === 'ready' ? 'done' : 'unknown';
}
