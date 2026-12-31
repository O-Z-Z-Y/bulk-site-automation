import { deploymentStatus } from './status.js';
import { getSite, saveSite } from '../sites.js';

// Provider timing excludes the planning, queue, summary and verification steps.
export async function trackDeployment({ slug, provider }, run, persist = saveAttempt) {
  const startedAt = new Date().toISOString();
  const start = performance.now();
  let result, error;
  try {
    result = await run();
    return result;
  } catch (e) {
    error = String(e.message || e);
    throw e;
  } finally {
    const status = error ? 'failed' : deploymentStatus(result);
    const at = new Date().toISOString();
    const timing = { provider, startedAt, at, durationMs: Math.round(performance.now() - start), status };
    if (result) Object.assign(result, { timing });
    persist(slug, { ...timing, result, error });
  }
}

export function attemptInfo(deploy) {
  const { provider, startedAt, at, durationMs, result, error } = deploy;
  return { provider, startedAt, at, durationMs, status: error ? 'failed' : deploymentStatus(result) };
}

function saveAttempt(slug, deploy) {
  const site = getSite(slug);
  if (!site) return;
  const history = site.deployHistory || (site.deploy?.at ? [attemptInfo(site.deploy)] : []);
  saveSite({ ...site, deploy, deployHistory: [...history, attemptInfo(deploy)] });
}

// A slow explanation must never replace a more recent deployment.
export function saveDeploymentSummary(slug, result, summary) {
  const site = getSite(slug);
  if (site && site.deploy?.startedAt === result.timing.startedAt && site.deploy?.at === result.timing.at) {
    saveSite({ ...site, deploy: { ...site.deploy, summary } });
  }
}
