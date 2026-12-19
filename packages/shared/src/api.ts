/**
 * @minist/shared — 通用 API 工具:信封构造、SSE 流解析。
 */
import type { ApiEnvelope, ApiSuccess, ApiError, ChatCompletionChunk } from './types.js';

export function ok<T>(data?: T): ApiSuccess<T> {
  return { success: true, ...(data !== undefined ? { data } : {}) };
}

export function err(error: string, code?: string): ApiError {
  return { success: false, error, ...(code ? { code } : {}) };
}

/** 断言信封成功并取出 data,否则抛错。 */
export function unwrap<T>(env: ApiEnvelope<T>): T {
  if (env.success) return env.data as T;
  throw new Error(env.error);
}

/**
 * 解析 OpenAI 兼容的 SSE 流,逐 token 回调。
 * 适配 fetch ReadableStream(前端)与手工拼接的 data: 行。
 *
 * onDone 的 end 参数区分收尾方式:
 *   'frame' = 收到带 finish_reason 的帧;'done' = 收到 [DONE];'eof' = 流自然结束但两者都没有
 *   (上游中途掐流)。调用方据此判断回复是否完整。
 */
export async function parseSseStream(
  stream: ReadableStream<Uint8Array>,
  onToken: (text: string) => void,
  onDone?: (chunk: ChatCompletionChunk | null, end: 'frame' | 'done' | 'eof') => void,
  onChunk?: (chunk: ChatCompletionChunk) => void,
): Promise<void> {
  const reader = stream.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  const feed = (raw: string): boolean => {
    const line = raw.trim();
    if (!line || !line.startsWith('data:')) return false;
    const payload = line.slice(5).trim();
    if (payload === '[DONE]') {
      onDone?.(null, 'done');
      return true;
    }
    try {
      const chunk = JSON.parse(payload) as ChatCompletionChunk;
      onChunk?.(chunk);
      const choice = chunk.choices?.[0];
      const text = choice?.delta?.content ?? chunk.delta?.content ?? '';
      if (text) onToken(text);
      if (choice?.finish_reason ?? chunk.finish_reason) onDone?.(chunk, 'frame');
    } catch {
      // 非 JSON 行(如心跳),忽略。
    }
    return false;
  };
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const raw of lines) {
      if (feed(raw)) return;
    }
  }
  // 上游未以换行收尾时,最后一帧仍留在 buffer 里,不解析就会丢掉结尾内容
  buffer += decoder.decode();
  if (buffer.trim() && feed(buffer)) return;
  onDone?.(null, 'eof');
}

/** 生成随机用户/设备 ID(无 Math.random 副作用要求的环境可用 crypto)。 */
export function generateUserId(prefix = 'u'): string {
  const rnd =
    typeof crypto !== 'undefined' && 'getRandomValues' in crypto
      ? Array.from(crypto.getRandomValues(new Uint8Array(8)))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('')
      : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rnd}`;
}
