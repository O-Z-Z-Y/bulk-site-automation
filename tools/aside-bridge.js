#!/usr/bin/env node
/**
 * Aside 브리지 (호스트에서 실행) — 컨테이너의 서버가 호스트의 Aside 로그인 브라우저를 사용할 수 있게 한다.
 *
 *  - 호스트: node tools/aside-bridge.js  (기본 127.0.0.1:8790, 컨테이너에서 host.docker.internal:8790 으로 접근)
 *  - 컨테이너: src/naverconsole.js 의 ASIDE_BRIDGE_URL=http://host.docker.internal:8790 로 호출
 *
 *  API:
 *   GET  /health            → { ok, aside: <버전/경로> }
 *   POST /exec { prompt, timeoutSec?, title? } → { ok, answer, raw }  (aside exec --json 으로 실행)
 *
 *  보안: 127.0.0.1 바인드 + 선택 토큰(ASIDE_BRIDGE_TOKEN → Authorization: Bearer)
 */
import http from 'node:http';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const PORT = Number(process.env.ASIDE_BRIDGE_PORT || 8790);
const TOKEN = process.env.ASIDE_BRIDGE_TOKEN || '';
const ASIDE_BIN = process.env.ASIDE_BIN || ['C:/Users/admin/AppData/Local/Aside/CLI/current/aside.exe', '/usr/local/bin/aside', '/usr/bin/aside'].find((p) => fs.existsSync(p)) || 'aside';

function runAside(prompt, { timeoutSec = 240, title = '네이버 서치어드바이저 자동 등록' } = {}) {
  const args = ['exec', '--json', '--effort', 'low', '--permission', 'full-access', '--timeout', `${timeoutSec}s`, '--title', title, prompt];
  const r = spawnSync(ASIDE_BIN, args, { encoding: 'utf8', timeout: (timeoutSec + 30) * 1000, windowsHide: true, maxBuffer: 10 * 1024 * 1024 });
  const out = `${r.stdout || ''}\n${r.stderr || ''}`.trim();
  if (r.error) return { ok: false, error: String(r.error.message || r.error), raw: out };
  let json = null;
  try { const i = out.indexOf('{'); if (i >= 0) json = JSON.parse(out.slice(i)); } catch { /* ignore */ }
  const answer = json?.answer ?? (json ? '' : out);
  return { ok: r.status === 0, status: r.status, answer: String(answer ?? ''), json, raw: out.slice(0, 2000) };
}

function json(res, code, data) {
  const b = JSON.stringify(data);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(b) });
  res.end(b);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/health') {
      return json(res, 200, { ok: true, aside: ASIDE_BIN, hasAside: fs.existsSync(ASIDE_BIN) || ASIDE_BIN === 'aside' });
    }
    if (TOKEN && req.headers.authorization !== `Bearer ${TOKEN}`) return json(res, 401, { error: 'unauthorized' });
    if (req.method === 'POST' && req.url === '/exec') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      if (!body.prompt) return json(res, 400, { error: 'prompt 필요' });
      const r = runAside(body.prompt, { timeoutSec: Math.min(600, Number(body.timeoutSec || 240)), title: body.title || undefined });
      console.log(`[aside-bridge] exec ok=${r.ok} answer=${String(r.answer || '').slice(0, 80).replace(/\n/g, ' ')}`);
      return json(res, 200, r);
    }
    return json(res, 404, { error: 'not found' });
  } catch (e) {
    logError(e);
    return json(res, 500, { error: String(e.message || e) });
  }
});

function logError(e) { console.error('[aside-bridge]', e.message || e); }

server.listen(PORT, '127.0.0.1', () => {
  console.log(`[aside-bridge] listening on http://127.0.0.1:${PORT} (aside: ${ASIDE_BIN})`);
  console.log('  컨테이너에서: ASIDE_BRIDGE_URL=http://host.docker.internal:8790');
});
