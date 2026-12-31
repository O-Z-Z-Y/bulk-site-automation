import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

test('Telegram pairing and event delivery use only the selected private chat', async t => {
  // Run copies with their own .env, logs and issue store. No real network or runtime settings.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bsa-telegram-'));
  t.after(() => {
    if (path.dirname(root) === path.resolve(os.tmpdir()) && path.basename(root).startsWith('bsa-telegram-')) {
      fs.rmSync(root, {recursive:true, force:true});
    }
  });
  fs.mkdirSync(path.join(root, 'src'));
  fs.mkdirSync(path.join(root, 'src', 'deployers'));
  fs.copyFileSync(new URL('../src/deployers/status.js', import.meta.url), path.join(root,'src','deployers','status.js'));
  fs.writeFileSync(path.join(root, 'package.json'), '{"type":"module"}');
  for (const name of ['env', 'logger', 'telegram', 'issues', 'settings']) {
    fs.copyFileSync(new URL('../src/' + name + '.js', import.meta.url), path.join(root,'src',name + '.js'));
  }
  const keys = ['BOT_TOKEN','CHAT_ID','ENABLED','NOTIFY_ISSUES','NOTIFY_DEPLOYS'].map(s => 'TELEGRAM_' + s);
  for (const key of keys) {
    const value = process.env[key];
    delete process.env[key];
    t.after(() => { if (value == null) delete process.env[key]; else process.env[key] = value; });
  }
  const calls = [];
  let code;
  let fail = false;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const method = url.split('/').at(-1);
    const body = JSON.parse(opts.body);
    calls.push({method, body});
    if (fail) throw new Error('secret-token-not-for-logs');
    const result = {
      getMe: {is_bot:true, username:'local_bot'},
      getUpdates: [
        {message:{from:{id:77},chat:{id:77,type:'private'},text:'/start wrong'}},
        {message:{from:{id:20},chat:{id:20,type:'group'},text:'/start '+code}},
        {message:{from:{id:42},chat:{id:42,type:'private'},text:'/start '+code}},
      ],
      sendMessage: {message_id:1},
    }[method];
    return Response.json({ok:true,result});
  });
  const local = name => import(pathToFileURL(path.join(root, 'src', name + '.js')));
  const {configureTelegram: config, notifyDeployment, telegramStatus} = await local('telegram');
  const {createIssue,resolveIssue,reopenIssue} = await local('issues');
  const {getSettings} = await local('settings');
  const deploy = {provider:'netlify', state:'ready', url:'https://user:pass@example.org/private?q=token'};
  await notifyDeployment('site', deploy);
  assert.equal(calls.length,0);
  const token = '1234:test-only';
  const linked = await config({action:'link', token});
  code = linked.code;
  await assert.rejects(config({action:'pair',code:'wrong'}));
  assert.equal((await config({action:'pair',code})).chatId,'42');
  await assert.rejects(config({action:'pair',code}));
  assert.equal(telegramStatus().enabled,false);
  assert.equal(JSON.stringify([telegramStatus(),getSettings()]).includes(token),false);
  await config({action:'save', enabled:true, issues:true, deploys:true});
  const issue = {slug:'site', source:'monitor', title:'internal title', detail:'private detail'};
  const first = createIssue(issue);
  assert.equal(createIssue(issue).occurrences,2);
  resolveIssue(first.id);
  reopenIssue(first.id);
  await notifyDeployment('site', deploy);
  await notifyDeployment('site', {...deploy,state:'processing'});
  const cf = {provider:'cloudflare-pages', url:'https://demo.pages.dev', deployUrl:'https://123.demo.pages.dev'};
  await notifyDeployment('site', {...cf, state:'unknown'});
  await notifyDeployment('site', {...cf, state:'ready'});
  const sent = calls.filter(c => c.method==='sendMessage').map(c => c.body);
  assert.equal(sent.length,6);
  assert.ok(sent.every(c => c.chat_id==='42'));
  assert.match(sent[0].text,/새 이슈/);
  assert.match(sent[1].text,/재발생/);
  assert.match(sent[2].text,/발행 완료/);
  assert.match(sent[3].text,/완료 미확인/);
  assert.match(sent[4].text,/완료 미확인/);
  assert.match(sent[5].text,/발행 완료/);
  assert.doesNotMatch(JSON.stringify(sent), /internal title|private|pass|token/);
  await config({action:'save', enabled:true, issues:true, deploys:false});
  await notifyDeployment('site', deploy);
  assert.equal(calls.filter(c=>c.method==='sendMessage').length,sent.length);
  fail = true;
  await assert.rejects(config({action:'test'}), /네트워크/);
  await config({action:'disconnect'});
  assert.equal(telegramStatus().hasToken,false);
  assert.equal(fs.readFileSync(path.join(root,'.env'),'utf8').includes(token),false);
});
