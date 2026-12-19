import worker from './index';
import type { Env } from './env';

// Pages also serves immutable deployment URLs. Only the protected site may use personal APIs.
export default {
  fetch(request: Request, env: Env & { SITE_HOST?: string }, ctx: ExecutionContext) {
    const url = new URL(request.url);
    if (url.hostname !== env.SITE_HOST && url.pathname !== '/api/health' &&
        (url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1/'))) {
      return Response.json({ success: false, error: 'Use the protected production hostname' }, { status: 403 });
    }
    return worker.fetch(request, env, ctx);
  },
};

