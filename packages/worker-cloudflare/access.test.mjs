import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

test('personal API requires configured Access and same-origin requests', async t => {
  const vite = await createServer({ configFile: false, server: { middlewareMode: true, watch: null, hmr: false },
    optimizeDeps: { noDiscovery: true }, ssr: { noExternal: ['@minist/shared'] } });
  t.after(() => vite.close());
  const worker = (await vite.ssrLoadModule('/src/index.ts')).default;
  const email = { 'Cf-Access-Authenticated-User-Email': 'test@example.org' };
  const fetchPath = (path, ready, headers = {}) => worker.fetch(new Request('https://site.example' + path, { headers }), {
    ACCESS_READY: ready, SillyKV: { list: async () => ({ keys: [] }) },
  }, {});
  assert.equal((await fetchPath('/api/health', 'false')).status, 200);
  for (const path of ['/api/me', '/api/sync', '/v1/chat/completions']) {
    assert.equal((await fetchPath(path, 'false', email)).status, 403);
    assert.equal((await fetchPath(path, 'true')).status, 403);
    assert.equal((await fetchPath(path, 'true', { ...email, Origin: 'https://other.example' })).status, 403);
  }
  assert.equal((await fetchPath('/api/me', 'true', email)).status, 200);
});
