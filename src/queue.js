/**
 * 초경량 인메모리 + 파일 영속 큐/동시성 제한기.
 * - 우선순위 낮은 숫자가 먼저
 * - MAX_CONCURRENCY 로 동시 실행 제한
 * - 작업 상태를 state/queue.json 에 기록
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { ROOT } from './env.js';
import { log } from './logger.js';

const STATE_FILE = path.join(ROOT, 'state', 'queue.json');

export class TaskQueue {
  constructor({ concurrency = 4 } = {}) {
    this.concurrency = concurrency;
    this.running = 0;
    this.tasks = new Map();
    this.ready = [];
    this.listeners = new Set();
    this._load();
  }

  _load() {
    try {
      if (fs.existsSync(STATE_FILE)) {
        for (const t of JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))) {
          if (t.status === 'running') t.status = 'queued';
          this.tasks.set(t.id, t);
          if (t.status === 'queued') this.ready.push(t.id);
        }
      }
    } catch (e) {
      log.warn('queue load failed', { error: String(e) });
    }
  }

  _save() {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify([...this.tasks.values()], null, 2));
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit() {
    const snapshot = this.list();
    for (const fn of this.listeners) {
      try {
        fn(snapshot);
      } catch {
        /* ignore */
      }
    }
  }

  enqueue({ type, payload, priority = 5, maxRetries = 1 }) {
    const id = crypto.randomUUID();
    const task = {
      id,
      type,
      payload,
      priority,
      maxRetries,
      retries: 0,
      status: 'queued',
      createdAt: new Date().toISOString(),
      startedAt: null,
      finishedAt: null,
      result: null,
      error: null,
    };
    this.tasks.set(id, task);
    this.ready.push(id);
    this._save();
    this._emit();
    this._pump();
    return task;
  }

  list() {
    return [...this.tasks.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  get(id) {
    return this.tasks.get(id);
  }

  /** worker(task) => Promise<any> : 타입별 핸들러를 외부에서 주입 */
  setHandler(handler) {
    this.handler = handler;
    this._pump();
  }

  _next() {
    if (!this.ready.length) return null;
    // 우선순위 정렬 (낮을수록 먼저)
    this.ready.sort((a, b) => {
      const ta = this.tasks.get(a);
      const tb = this.tasks.get(b);
      return (ta?.priority ?? 5) - (tb?.priority ?? 5);
    });
    const id = this.ready.shift();
    return this.tasks.get(id);
  }

  _pump() {
    if (!this.handler) return;
    while (this.running < this.concurrency) {
      const task = this._next();
      if (!task) break;
      this._run(task);
    }
  }

  async _run(task) {
    this.running++;
    task.status = 'running';
    task.startedAt = new Date().toISOString();
    this._save();
    this._emit();
    try {
      const result = await this.handler(task);
      task.result = result ?? null;
      task.status = 'done';
    } catch (e) {
      task.retries++;
      if (task.retries <= task.maxRetries) {
        task.status = 'queued';
        task.error = String(e?.stack || e);
        log.warn(`task retry ${task.id}`, { type: task.type, attempt: task.retries, error: String(e) });
        this.ready.push(task.id);
      } else {
        task.status = 'failed';
        task.error = String(e?.stack || e);
        log.error(`task failed ${task.id}`, { type: task.type, error: String(e) });
      }
    } finally {
      this.running--;
      task.finishedAt = task.status === 'done' ? new Date().toISOString() : task.finishedAt;
      this._save();
      this._emit();
      this._pump();
    }
  }

  stats() {
    const s = { queued: 0, running: 0, done: 0, failed: 0 };
    for (const t of this.tasks.values()) s[t.status] = (s[t.status] || 0) + 1;
    return s;
  }
}
