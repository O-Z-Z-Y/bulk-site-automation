/**
 * 닷홈 웹호스팅 배포 (FTP / SFTP)
 *  - 닷홈은 별도 Git 배포가 없으므로 FTP/SFTP 업로드 방식 사용.
 *  - Node 24 기본 제공 NodeStream FTP API를 위해 basic-ftp 패키지를 사용.
 *  - SFTP 는 선택(ssh2-sftp-client) — 미설치 시 명확한 오류.
 *
 * 환경변수:
 *   DOTHOME_FTP_HOST (ftp.dothome.co.kr)
 *   DOTHOME_FTP_PORT (21)
 *   DOTHOME_FTP_USER / DOTHOME_FTP_PASSWORD
 *   DOTHOME_FTP_ROOT (/www 등 원격 루트)
 *   DOTHOME_SFTP=true & DOTHOME_SFTP_PORT(22) & DOTHOME_SFTP_PRIVATE_KEY_PATH
 */
import fs from 'node:fs';
import path from 'node:path';
import { cfg, requireEnv } from '../env.js';
import { log } from '../logger.js';

function walk(dir, base = dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, base));
    else out.push({ full, rel: path.relative(base, full).split(path.sep).join('/') });
  }
  return out;
}

function atob64(s) {
  return Buffer.from(String(s), 'utf8').toString('base64');
}

/** Cloudflare Pages/Netlify 전용 파일은 닷홈 업로드 대상에서 제외 */
const SKIP_FILES = new Set(['_headers', '_redirects']);

async function uploadFtp(files, { host, port, user, password, remoteRoot, secure = false }) {
  let Client;
  try {
    ({ Client } = await import('basic-ftp'));
  } catch {
    throw new Error('basic-ftp 미설치: `npm install basic-ftp` 후 다시 시도하세요.');
  }
  const client = new Client(15000);
  try {
    await client.access({
      host,
      port: Number(port),
      user,
      password,
      secure,
      secureOptions: { rejectUnauthorized: false },
    });
    for (const f of files) {
      const remoteDir = path.posix.dirname(path.posix.join(remoteRoot, f.rel));
      await client.ensureDir(remoteDir);
      await client.uploadFrom(f.full, path.posix.basename(f.rel));
    }
  } finally {
    client.close();
  }
}

async function uploadSftp(files, { host, port, user, password, remoteRoot, privateKeyPath, passphrase }) {
  let SftpClient;
  try {
    const mod = await import('ssh2-sftp-client');
    SftpClient = mod.default || mod;
  } catch {
    throw new Error('ssh2-sftp-client 미설치: `npm install ssh2-sftp-client` 후 다시 시도하세요.');
  }
  const sftp = new SftpClient();
  const opts = {
    host,
    port: Number(port || 22),
    username: user,
    password,
  };
  if (privateKeyPath) {
    opts.privateKey = fs.readFileSync(privateKeyPath);
    if (passphrase) opts.passphrase = passphrase;
  }
  try {
    await sftp.connect(opts);
    for (const f of files) {
      const remotePath = path.posix.join(remoteRoot, f.rel);
      const remoteDir = path.posix.dirname(remotePath);
      try {
        await sftp.mkdir(remoteDir, true);
      } catch {
        /* 이미 존재 */
      }
      await sftp.fastPut(f.full, remotePath);
    }
  } finally {
    await sftp.end();
  }
}

export async function deployDothome({ slug, distDir, remoteRoot, credentials }) {
  const creds = credentials || {};
  const c = (k, d = '') => (creds[k] !== undefined && creds[k] !== '' ? creds[k] : cfg(k, d));
  if (!fs.existsSync(distDir)) throw new Error(`빌드 결과 없음: ${distDir}`);

  const useSftp = String(c('DOTHOME_SFTP', 'false')).toLowerCase() === 'true';
  const host = c('DOTHOME_FTP_HOST', 'ftp.dothome.co.kr');
  const user = c('DOTHOME_FTP_USER');
  const password = c('DOTHOME_FTP_PASSWORD');
  const root = remoteRoot || c('DOTHOME_FTP_ROOT', '/www');

  if (!user || !password) {
    const err = new Error('DOTHOME_FTP_USER / DOTHOME_FTP_PASSWORD 가 필요합니다.');
    err.code = 'MISSING_ENV';
    throw err;
  }

  const files = walk(distDir).filter((f) => !SKIP_FILES.has(path.basename(f.rel)));
  log.info('닷홈 업로드 시작', { slug, host, mode: useSftp ? 'sftp' : 'ftp', files: files.length, root });

  if (useSftp) {
    await uploadSftp(files, {
      host,
      port: c('DOTHOME_SFTP_PORT', '22'),
      user,
      password,
      remoteRoot: root,
      privateKeyPath: c('DOTHOME_SFTP_PRIVATE_KEY_PATH'),
      passphrase: c('DOTHOME_SFTP_PASSPHRASE'),
    });
  } else {
    await uploadFtp(files, {
      host,
      port: c('DOTHOME_FTP_PORT', '21'),
      user,
      password,
      remoteRoot: root,
      secure: String(c('DOTHOME_FTP_SECURE', 'false')).toLowerCase() === 'true',
    });
  }

  const domain = c('DOTHOME_DOMAIN', user ? `${user}.dothome.co.kr` : '');
  return {
    provider: 'dothome',
    mode: useSftp ? 'sftp' : 'ftp',
    host,
    remoteRoot: root,
    files: files.length,
    url: domain ? `https://${domain}` : null,
  };
}
