/**
 * 香港公共交通到站 — 轻量 Service Worker（零依赖、兼容 GitHub Pages 子路径）。
 *
 * 缓存策略：
 * - 应用壳（导航请求）：stale-while-revalidate（优先离线可用，后台更新 index.html）
 * - 同源静态资源（JS/CSS/图标/manifest）：cache-first（Vite 产物带 hash；更新由导航刷新引用）
 * - 静态索引 public/data/*.json：stale-while-revalidate（地铁隧道/弱网仍可打开站点表）
 * - 实时 ETA 域名（data.etabus.gov.hk / rt.data.gov.hk / data.etagmb.gov.hk）：严格 Network Only，
 *   绝不写入任何缓存，避免把过期到站时间冒充实时数据。
 */
const CACHE_PREFIX = 'hk-transit-eta-';
const CACHE_NAME = `${CACHE_PREFIX}shell-v2`;
const ETA_HOSTS = new Set(['data.etabus.gov.hk', 'rt.data.gov.hk', 'data.etagmb.gov.hk']);

const SCOPE_URL = new URL('./', self.location.href).href;
const PRECACHE_URLS = [
  SCOPE_URL,
  new URL('manifest.webmanifest', SCOPE_URL).href,
  new URL('icons/icon.svg', SCOPE_URL).href,
  new URL('icons/icon-192.png', SCOPE_URL).href,
  new URL('icons/icon-512.png', SCOPE_URL).href,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function handleNavigate(event, request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(SCOPE_URL);
  const network = fetch(request).then(async (response) => {
    if (response && response.ok) await cache.put(SCOPE_URL, response.clone());
    return response;
  });
  if (cached) {
    event.waitUntil(network.catch(() => undefined));
    return cached;
  }
  try {
    return await network;
  } catch {
    return new Response('Offline', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

async function staleWhileRevalidate(event, request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  const network = fetch(request).then(async (response) => {
    if (response && response.ok) await cache.put(request, response.clone());
    return response;
  });
  if (cached) {
    event.waitUntil(network.catch(() => undefined));
    return cached;
  }
  try {
    return await network;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response && response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // 实时 ETA 永远 Network Only（跨域请求默认不拦截；此处显式兜底，便于审计）
  if (ETA_HOSTS.has(url.hostname)) return;
  // 其他跨域请求同样不缓存
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(handleNavigate(event, request));
    return;
  }

  // 静态索引 JSON：stale-while-revalidate
  if (url.pathname.includes('/data/') && url.pathname.endsWith('.json')) {
    event.respondWith(staleWhileRevalidate(event, request));
    return;
  }

  // 应用壳静态资源：cache-first
  event.respondWith(cacheFirst(request));
});

const DEFAULT_NOTIFICATION = {
  title: '香港公共交通到站提醒',
  body: '你关注的班次即将到站',
  tag: 'hk-transit-eta-reminder',
  url: './#/favorites',
};

function parsePushPayload(event) {
  let raw;
  try {
    raw = event.data ? event.data.json() : null;
  } catch {
    raw = null;
  }
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_NOTIFICATION, lang: '' };
  const pickText = (value, fallback) =>
    typeof value === 'string' && value.trim() ? value : fallback;
  return {
    title: pickText(raw.title, DEFAULT_NOTIFICATION.title),
    body: pickText(raw.body, DEFAULT_NOTIFICATION.body),
    tag: pickText(raw.tag, DEFAULT_NOTIFICATION.tag),
    url: pickText(raw.url, DEFAULT_NOTIFICATION.url),
    lang: typeof raw.lang === 'string' ? raw.lang.trim() : '',
  };
}

function dismissActionTitle(lang) {
  if (lang === 'en') return 'Dismiss';
  if (lang === 'zh-HK') return '關閉';
  return '关闭';
}

self.addEventListener('push', (event) => {
  const payload = parsePushPayload(event);
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      tag: payload.tag,
      renotify: false,
      requireInteraction: true,
      vibrate: [500, 200, 500, 200, 500],
      actions: [{ action: 'dismiss', title: dismissActionTitle(payload.lang) }],
      data: { url: payload.url },
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  if (event.action === 'dismiss') return;
  const data = event.notification.data || {};
  const targetUrl =
    typeof data.url === 'string' && data.url.trim() ? data.url : DEFAULT_NOTIFICATION.url;
  const targetHref = new URL(targetUrl, self.location.href).href;
  event.waitUntil(
    (async () => {
      const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const sameOrigin = clients.find((client) => {
        try {
          return new URL(client.url).origin === self.location.origin;
        } catch {
          return false;
        }
      });
      if (sameOrigin) {
        try {
          await sameOrigin.focus();
        } catch {
          // 聚焦失败时仍尝试导航目标窗口
        }
        try {
          if (typeof sameOrigin.navigate === 'function' && sameOrigin.url !== targetHref) {
            await sameOrigin.navigate(targetHref);
          }
        } catch {
          // 导航失败仍保留已聚焦的已有窗口
        }
        return;
      }
      await self.clients.openWindow(targetUrl);
    })(),
  );
});
