import test from 'node:test';
import assert from 'node:assert/strict';
import { deploymentStatus, wranglerState } from '../src/deployers/status.js';

const cf = { provider: 'cloudflare-pages', deployUrl: 'https://abc.demo.pages.dev' };
const confirmed = '✨ Deployment complete! Take a peek over at ' + cf.deployUrl;
const unconfirmed = "✨ Deployment complete! However, we couldn't ascertain the final status of your deployment.\n" +
  '⚡️ Visit your deployment at ' + cf.deployUrl;

test('Wrangler URLs alone do not confirm publication', () => {
  assert.equal(wranglerState(confirmed), 'ready');
  assert.equal(wranglerState(unconfirmed), 'unknown');
  assert.equal(deploymentStatus(cf), 'unknown');
  assert.equal(deploymentStatus({ ...cf, log: unconfirmed }), 'unknown');
  assert.equal(deploymentStatus({ ...cf, log: confirmed }), 'done');
  assert.equal(deploymentStatus({ ...cf, state: 'unknown', log: confirmed }), 'unknown');
  assert.equal(deploymentStatus({ ...cf, stage: 'deploy', status: 'success' }), 'done');
  assert.equal(deploymentStatus({ ...cf, status: 'failure' }), 'failed');
});

test('Netlify readiness, FTP completion and missing records are distinct', () => {
  const netlify = { provider: 'netlify', url: 'https://demo.netlify.app' };
  assert.equal(deploymentStatus({ ...netlify, state: 'processing' }), 'unknown');
  assert.equal(deploymentStatus({ ...netlify, state: 'ready' }), 'done');
  assert.equal(deploymentStatus({ ...netlify, state: 'error' }), 'failed');
  assert.equal(deploymentStatus({ provider: 'dothome', url: null }), 'done');
  assert.equal(deploymentStatus(null), 'idle');
});
