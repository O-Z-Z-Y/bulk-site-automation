import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from './env.js';

const logDir = path.join(ROOT, 'logs');
fs.mkdirSync(logDir, { recursive: true });
const logFile = path.join(logDir, `automation-${new Date().toISOString().slice(0, 10)}.log`);

function write(level, msg, meta) {
  const line = `[${new Date().toISOString()}] ${level} ${msg}${meta ? ' ' + JSON.stringify(meta) : ''}`;
  if (level === 'ERROR') console.error(line);
  else if (level === 'WARN') console.warn(line);
  else console.log(line);
  try {
    fs.appendFileSync(logFile, line + '\n');
  } catch {
    /* 로그 실패는 무시 */
  }
}

export const log = {
  info: (msg, meta) => write('INFO', msg, meta),
  warn: (msg, meta) => write('WARN', msg, meta),
  error: (msg, meta) => write('ERROR', msg, meta),
  debug: (msg, meta) => {
    if (process.env.DEBUG) write('DEBUG', msg, meta);
  },
};
