import assert from 'node:assert/strict';
import test from 'node:test';
import { attemptInfo, trackDeployment } from '../src/deployers/history.js';
test('record the end of the provider operation separately from unconfirmed or failed releases',async () => {
  const history = [];
  const record = (slug,attempt) => {assert.equal(slug,'example'); history.push(attemptInfo(attempt));};
  const input = {provider:'netlify',slug:'example'};
  const ok = await trackDeployment(input,async()=>({provider:'netlify',state:'ready'}),record);
  await trackDeployment(input,async()=>({provider:'netlify',state:'processing'}),record);
  await assert.rejects(trackDeployment(input,async()=>{throw Error('simulated');},record),/simulated/);
  assert.deepEqual(history.map(d=>d.status),['done','unknown','failed']);
  assert.equal(history[0].at,ok.timing.at);
  assert.ok(history.every(d=>Date.parse(d.at)>=Date.parse(d.startedAt) && d.durationMs>=0));
  assert.ok(!JSON.stringify(history).includes('simulated'));
});
