/**
 * 流式聊天通用工具 — 把 fetch + parseSseStream 包装为可中断的 AsyncGenerator。
 *
 * 三个适配器(local / cloudflare / tencent)共享此逻辑,避免重复实现。
 * 设计:用 Promise 队列桥接 push-based 的 parseSseStream 回调到 pull-based 的 generator。
 */
import { replyCollector, type ReplyCall } from '../utils/meow';
import { parseSseStream } from '@minist/shared';
import type { ChatStreamHandle, StreamMeta } from './types';

export interface FetchStreamArgs {
  oracleTool?: boolean;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** 是否流式(非流式时一次性返回完整文本)。 */
  stream?: boolean;
}

/**
 * 发起 fetch,返回可中断的 token generator。
 * stream=true 时逐 token yield;stream=false 时一次性 yield 完整文本。
 */
export function fetchStream(args: FetchStreamArgs): ChatStreamHandle {
  const controller = new AbortController();
  let aborted = false;
  const meta: StreamMeta = {
    finishReason: null,
    completionTokens: null,
    reasoningTokens: null,
    sawDone: false,
  };

  const stream = (async function* () {
    const resp = await fetch(args.url, {
      method: args.method ?? 'POST',
      headers: args.headers ?? {},
      body: args.body,
      signal: controller.signal,
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => '');
      throw new Error(`请求失败 ${resp.status}: ${txt.slice(0, 200)}`);
    }
    const collector = args.oracleTool ? replyCollector() : null;
    // 非流式:把整段响应文本一次性 yield
    if (args.stream === false) {
      const env = await resp.json().catch(() => ({}));
      const obj = (env && typeof env === 'object' ? env : {}) as {
        choices?: Array<{ message?: { content?: string; tool_calls?: ReplyCall[] }; finish_reason?: string | null }>;
        usage?: { completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } };
      };
      const content = obj.choices?.[0]?.message?.content ?? (typeof env === 'string' ? env : '');
      meta.finishReason = obj.choices?.[0]?.finish_reason ?? (content ? 'stop' : null);
      meta.completionTokens = obj.usage?.completion_tokens ?? null;
      meta.reasoningTokens = obj.usage?.completion_tokens_details?.reasoning_tokens ?? null;
      meta.sawDone = true;
      collector?.push(obj.choices?.[0]?.message?.tool_calls);
      if (collector) yield collector.finish(content);
      else if (content) yield content;
      return;
    }
    if (!resp.body) throw new Error('后端未返回流(SSE)');

    // push → pull 桥接
    const queue: string[] = [];
    let fallback = '';
    let finished = false;
    let pendingErr: Error | null = null;
    let resolver: (() => void) | null = null;
    const wake = (): void => {
      resolver?.();
      resolver = null;
    };

    void parseSseStream(
      resp.body as ReadableStream<Uint8Array>,
      (tok) => {
        if (collector) { fallback += tok; return; }
        queue.push(tok);
        wake();
      },
      (chunk, end) => {
        if (end === 'done') meta.sawDone = true;
        if (chunk) {
          const fr = chunk.choices?.[0]?.finish_reason ?? chunk.finish_reason;
          if (fr) meta.finishReason = fr;
          if (chunk.usage) {
            meta.completionTokens = chunk.usage.completion_tokens ?? null;
            meta.reasoningTokens = chunk.usage.completion_tokens_details?.reasoning_tokens ?? null;
          }
        }
        if (collector && !finished) {
          try { queue.push(collector.finish(fallback)); }
          catch (e) { pendingErr = e as Error; }
        }
        finished = true;
        wake();
      },
      collector ? chunk => collector.push(chunk.choices?.[0]?.delta?.tool_calls) : undefined,
    ).catch((e) => {
      pendingErr = e instanceof Error ? e : new Error(String(e));
      finished = true;
      wake();
    });

    while (true) {
      if (queue.length > 0) {
        yield queue.shift()!;
      } else if (pendingErr) {
        throw pendingErr;
      } else if (finished) {
        return;
      } else {
        await new Promise<void>((resolve) => {
          resolver = resolve;
        });
      }
      if (controller.signal.aborted) return;
    }
  })();

  return {
    stream,
    abort: () => {
      aborted = true;
      controller.abort();
    },
    aborted: () => aborted,
    meta: () => ({ ...meta }),
  };
}
