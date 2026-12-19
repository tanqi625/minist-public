/**
 * 极简 service worker — minist 酒馆 PWA。
 *
 * 策略:
 *  - 导航请求(HTML):网络优先,失败回退到缓存的 index.html(离线可用)。
 *  - 静态资源(JS/CSS/hash 资源):缓存优先(同名带 hash,不会过期)。
 *  - API 请求(/api/*, /v1/*):不缓存,直接走网络(流式 + 实时数据)。
 *
 * 仅在生产环境注册(main.ts 控制),开发环境不注册避免干扰 HMR。
 */

const CACHE_NAME = 'minist-tavern-v2';
// 图标进预缓存:离线时安装/启动画面仍能取到图标(addAll 任一 404 会整批失败,故只列确定存在的)
const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).catch(() => {}),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      ),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // 仅处理同源 GET
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // API / 流式补全请求:不走缓存
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/v1/')) {
    return;
  }

  // 导航请求(HTML 文档):网络优先但设超时——慢链路(手机代理)先回缓存壳,后台更新,
  // 避免每次刷新都等满网络 round-trip;无缓存时才等网络。
  if (req.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const net = fetch(req)
          .then((resp) => {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put('./index.html', copy)).catch(() => {});
            // 后台预取新版本 hash 资源,下次刷新免再下载
            resp.clone().text().then((html) => {
              const urls = Array.from(html.matchAll(/(?:src|href)="([^"]*\/assets\/[^"]+)"/g)).map((m) => m[1]);
              caches.open(CACHE_NAME).then((c) => {
                for (const u of urls) {
                  c.match(u).then((hit) => {
                    if (!hit) fetch(u).then((r) => { if (r.ok) c.put(u, r); }).catch(() => {});
                  });
                }
              });
            }).catch(() => {});
            return resp;
          })
          .catch(() => null);
        const timeout = new Promise((res) => setTimeout(() => res(null), 1200));
        const winner = await Promise.race([net, timeout]);
        if (winner) return winner;
        const cached = await caches.match('./index.html');
        if (cached) return cached; // net 仍在后台跑,完成后已写缓存
        return (await net) || new Response('离线', { status: 503 });
      })(),
    );
    return;
  }

  // 静态资源(hash 文件名):缓存优先
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req)
        .then((resp) => {
          if (resp.ok && resp.type === 'basic') {
            const copy = resp.clone();
            caches.open(CACHE_NAME).then((c) => c.put(req, copy)).catch(() => {});
          }
          return resp;
        })
        .catch(() => cached || Response.error());
    }),
  );
});
