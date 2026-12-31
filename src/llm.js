import { cfg } from './env.js';
import { log } from './logger.js';

const BASE_URL = cfg('OPENROUTER_BASE_URL', 'https://openrouter.ai/api/v1');
const RETRYABLE = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * OpenRouter Chat Completions 호출 (재시도 + JSON 모드 지원)
 * @param {object} opts
 * @param {string} opts.model
 * @param {Array<{role:string,content:string}>} opts.messages
 * @param {boolean} [opts.json]
 * @param {number} [opts.temperature]
 * @param {number} [opts.maxTokens]
 * @param {number} [opts.retries]
 */
export let chat = async function chat({
  model = cfg('MODEL_PLANNER', 'openai/gpt-4o-mini'),
  messages,
  json = false,
  temperature = 0.4,
  maxTokens = 4096,
  retries = 3,
  timeoutMs = 120000,
  responseFormat,
}) {
  const apiKey = cfg('OPENROUTER_API_KEY');
  if (!apiKey || apiKey.startsWith('sk-or-v1-xxx')) {
    const err = new Error('OPENROUTER_API_KEY 가 설정되지 않았습니다. .env 를 확인하세요.');
    err.code = 'MISSING_ENV';
    throw err;
  }

  const body = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
  };
  if (json) {
    body.response_format = responseFormat || { type: 'json_object' };
  }

  const headers = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
    // OpenRouter 권장(선택)
    'HTTP-Referer': cfg('OPENROUTER_SITE_URL', 'http://localhost:8787'),
    'X-Title': cfg('OPENROUTER_APP_NAME', 'bulk-site-automation'),
  };

  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${BASE_URL}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      clearTimeout(timer);

      const text = await res.text();
      if (!res.ok) {
        const err = new Error(`OpenRouter ${res.status}: ${text.slice(0, 800)}`);
        err.status = res.status;
        throw err;
      }
      const data = JSON.parse(text);
      const content = data?.choices?.[0]?.message?.content ?? '';
      return {
        content: typeof content === 'string' ? content : JSON.stringify(content),
        raw: data,
        usage: data?.usage,
        model: data?.model || model,
      };
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
      const retryable = e.name === 'AbortError' || !e.status || RETRYABLE.has(e.status);
      log.warn(`LLM call failed (attempt ${attempt}/${retries})`, {
        model,
        status: e.status,
        error: String(e.message || e).slice(0, 300),
      });
      if (attempt < retries && retryable) {
        await sleep(Math.min(1500 * 2 ** (attempt - 1), 12000) + Math.random() * 500);
        continue;
      }
      break;
    }
  }
  throw lastErr;
};

/** 테스트/오프라인 검증용: chat 구현 교체 */
export function setChatImpl(fn) {
  chat = fn || chat;
}

/** JSON 응답을 파싱 (코드펜스/여분 텍스트 방어) */
export function parseJsonLoose(text) {
  if (!text) throw new Error('빈 응답');
  let s = String(text).trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch {
    const first = s.search(/[\[{]/);
    if (first !== -1) {
      for (let end = s.length; end > first; end--) {
        const ch = s[end - 1];
        if (ch !== '}' && ch !== ']') continue;
        try {
          return JSON.parse(s.slice(first, end));
        } catch {
          /* try shorter */
        }
      }
    }
    throw new Error('JSON 파싱 실패: ' + s.slice(0, 300));
  }
}

export async function chatJson(opts) {
  const res = await chat({ ...opts, json: true });
  try {
    return { ...res, data: parseJsonLoose(res.content) };
  } catch (e) {
    // 잘린 JSON(토큰 한도 초과) 대응: max_tokens 를 늘려 1회 재시도
    if (/JSON 파싱 실패|빈 응답/.test(String(e.message || ''))) {
      const finish = res.raw?.choices?.[0]?.finish_reason;
      log.warn('JSON 파싱 실패 → maxTokens 증가 후 재시도', { finish, maxTokens: opts.maxTokens, error: String(e.message || '').slice(0, 120) });
      const bigger = Math.min(Math.max((opts.maxTokens || 4096) * 2, 8192), 16384);
      const res2 = await chat({ ...opts, json: true, maxTokens: bigger });
      return { ...res2, data: parseJsonLoose(res2.content) };
    }
    throw e;
  }
}

/** OpenRouter 모델 목록 조회 */
export async function listModels() {
  const apiKey = cfg('OPENROUTER_API_KEY');
  const res = await fetch(`${BASE_URL}/models`, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
  });
  if (!res.ok) throw new Error(`OpenRouter /models ${res.status}`);
  const data = await res.json();
  return data.data || [];
}

/** 사용량/키 상태 확인 */
export async function getKeyInfo() {
  const apiKey = cfg('OPENROUTER_API_KEY');
  const res = await fetch(`${BASE_URL}/key`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });
  if (!res.ok) throw new Error(`OpenRouter /key ${res.status}`);
  return res.json();
}
