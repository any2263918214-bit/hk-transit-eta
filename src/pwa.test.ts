import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
}

interface NotificationCall {
  title: string;
  options: Record<string, unknown>;
}

interface ClientStub {
  url: string;
  focus(): Promise<void>;
  navigate?(url: string): Promise<void>;
}

interface SwHarnessOptions {
  clients?: ClientStub[];
}

interface SwHarness {
  shown: NotificationCall[];
  focusCalls: number;
  navigateCalls: string[];
  openWindowCalls: string[];
  closeCalls: number;
  dispatchPush(raw: unknown): Promise<void>;
  dispatchClick(click: { action?: string; data?: Record<string, unknown> }): Promise<void>;
}

function createSwHarness(options: SwHarnessOptions = {}): SwHarness {
  const swSource = readFileSync(resolve(ROOT, 'public/sw.js'), 'utf8');
  const listeners = new Map<string, (event: unknown) => void>();
  const state = {
    shown: [] as NotificationCall[],
    focusCalls: 0,
    navigateCalls: [] as string[],
    openWindowCalls: [] as string[],
    closeCalls: 0,
  };
  const clients: ClientStub[] = options.clients ?? [
    {
      url: 'https://example.test/hk-transit-eta/#/nearby',
      focus: async () => {
        state.focusCalls += 1;
      },
      navigate: async (url: string) => {
        state.navigateCalls.push(url);
      },
    },
  ];
  const self = {
    location: {
      href: 'https://example.test/hk-transit-eta/sw.js',
      origin: 'https://example.test',
    },
    registration: {
      showNotification: async (title: string, opts: Record<string, unknown>) => {
        state.shown.push({ title, options: opts });
      },
    },
    clients: {
      matchAll: async () => clients,
      openWindow: async (url: string) => {
        state.openWindowCalls.push(url);
      },
      claim: async () => undefined,
    },
    skipWaiting: async () => undefined,
    addEventListener: (type: string, handler: (event: unknown) => void) => {
      listeners.set(type, handler);
    },
  };
  const cacheStub = {
    addAll: async () => undefined,
    match: async () => undefined,
    put: async () => undefined,
  };
  runInNewContext(swSource, {
    self,
    URL,
    Response,
    caches: {
      open: async () => cacheStub,
      keys: async () => [],
      delete: async () => true,
    },
    fetch: async () => undefined,
    console,
  });

  return {
    get shown() {
      return state.shown;
    },
    get focusCalls() {
      return state.focusCalls;
    },
    get navigateCalls() {
      return state.navigateCalls;
    },
    get openWindowCalls() {
      return state.openWindowCalls;
    },
    get closeCalls() {
      return state.closeCalls;
    },
    dispatchPush: (raw: unknown) => {
      let pending: Promise<unknown> | undefined;
      const listener = listeners.get('push');
      if (!listener) throw new Error('push listener 未注册');
      listener({
        data:
          raw === undefined
            ? undefined
            : {
                json: () => {
                  if (raw instanceof Error) throw raw;
                  return raw;
                },
              },
        waitUntil: (promise: Promise<unknown>) => {
          pending = promise;
        },
      });
      return pending ? pending.then(() => undefined) : Promise.resolve();
    },
    dispatchClick: (click: { action?: string; data?: Record<string, unknown> }) => {
      let pending: Promise<unknown> | undefined;
      const listener = listeners.get('notificationclick');
      if (!listener) throw new Error('notificationclick listener 未注册');
      listener({
        action: click.action,
        notification: {
          data: click.data,
          close: () => {
            state.closeCalls += 1;
          },
        },
        waitUntil: (promise: Promise<unknown>) => {
          pending = promise;
        },
      });
      return pending ? pending.then(() => undefined) : Promise.resolve();
    },
  };
}

describe('PWA 配置与缓存边界', () => {
  it('manifest.webmanifest 使用相对路径并声明 192/512 图标', () => {
    const manifest = JSON.parse(
      readFileSync(resolve(ROOT, 'public/manifest.webmanifest'), 'utf8'),
    ) as { display: string; start_url: string; scope: string; icons: ManifestIcon[] };
    expect(manifest.display).toBe('standalone');
    expect(manifest.start_url).toBe('./');
    expect(manifest.scope).toBe('./');
    for (const size of ['192x192', '512x512']) {
      const icon = manifest.icons.find((item) => item.sizes === size && item.type === 'image/png');
      expect(icon, `缺少 ${size} PNG 图标`).toBeDefined();
      const relative = (icon?.src ?? '').replace(/^\.\//, '');
      expect(existsSync(resolve(ROOT, 'public', relative)), `缺少文件 public/${relative}`).toBe(true);
    }
  });

  it('Service Worker 对实时 ETA 域名严格 Network Only，并在所有缓存逻辑之前跳过', () => {
    const sw = readFileSync(resolve(ROOT, 'public/sw.js'), 'utf8');
    for (const host of ['data.etabus.gov.hk', 'rt.data.gov.hk', 'data.etagmb.gov.hk']) {
      expect(sw).toContain(host);
    }
    const fetchBody = sw.slice(sw.indexOf("self.addEventListener('fetch'"));
    const etaGuard = fetchBody.indexOf('ETA_HOSTS.has(url.hostname)');
    const originGuard = fetchBody.indexOf('url.origin !== self.location.origin');
    const firstRespond = fetchBody.indexOf('event.respondWith');
    expect(etaGuard).toBeGreaterThan(-1);
    expect(originGuard).toBeGreaterThan(-1);
    expect(etaGuard).toBeLessThan(firstRespond);
    expect(originGuard).toBeLessThan(firstRespond);
  });

  it('Service Worker 仅在 PROD 构建注册，且注册路径基于 BASE_URL', () => {
    const main = readFileSync(resolve(ROOT, 'src/main.tsx'), 'utf8');
    expect(main).toContain('import.meta.env.PROD');
    expect(main).toContain('serviceWorker');
    expect(main).toContain('import.meta.env.BASE_URL');
  });

  it('Service Worker 支持 Web Push 推送与通知点击聚焦，且不改变 ETA Network Only 逻辑', () => {
    const sw = readFileSync(resolve(ROOT, 'public/sw.js'), 'utf8');
    expect(sw).toContain("self.addEventListener('push'");
    expect(sw).toContain('self.registration.showNotification');
    expect(sw).toContain('renotify: false');
    expect(sw).toContain('requireInteraction: true');
    expect(sw).toContain('vibrate: [500, 200, 500, 200, 500]');
    expect(sw).toContain("action: 'dismiss'");
    expect(sw).toContain("event.action === 'dismiss'");
    expect(sw).toContain("self.addEventListener('notificationclick'");
    expect(sw).toContain('event.notification.close()');
    expect(sw).toContain('self.clients.matchAll');
    expect(sw).toContain('sameOrigin.focus');
    expect(sw).toContain('self.clients.openWindow');
    expect(sw).toContain('./#/favorites');
    const fetchBody = sw.slice(sw.indexOf("self.addEventListener('fetch'"), sw.indexOf("self.addEventListener('push'"));
    expect(fetchBody).toContain('ETA_HOSTS.has(url.hostname)');
    expect(fetchBody).not.toContain('showNotification');
  });

  it('push 通知启用常驻、震动与多语言关闭按钮，非法 JSON 回退默认文案', async () => {
    const harness = createSwHarness();
    await harness.dispatchPush({
      title: '9 号巴士提醒',
      body: '9 号巴士即将到站',
      tag: 'reminder-1',
      url: './#/favorites',
      lang: 'en',
    });
    expect(harness.shown).toHaveLength(1);
    expect(harness.shown[0]).toEqual({
      title: '9 号巴士提醒',
      options: {
        body: '9 号巴士即将到站',
        tag: 'reminder-1',
        renotify: false,
        requireInteraction: true,
        vibrate: [500, 200, 500, 200, 500],
        actions: [{ action: 'dismiss', title: 'Dismiss' }],
        data: { url: './#/favorites' },
      },
    });

    await harness.dispatchPush({ title: 'A', body: 'B', tag: 't2', url: './#/favorites', lang: 'zh-HK' });
    expect(harness.shown.at(1)?.options.actions).toEqual([{ action: 'dismiss', title: '關閉' }]);

    await harness.dispatchPush({ title: 'A', body: 'B', tag: 't3', url: './#/favorites', lang: 'zh-CN' });
    expect(harness.shown.at(2)?.options.actions).toEqual([{ action: 'dismiss', title: '关闭' }]);

    await harness.dispatchPush(new SyntaxError('invalid json'));
    expect(harness.shown.at(3)?.options).toMatchObject({
      body: '你关注的班次即将到站',
      tag: 'hk-transit-eta-reminder',
      renotify: false,
      requireInteraction: true,
      vibrate: [500, 200, 500, 200, 500],
      actions: [{ action: 'dismiss', title: '关闭' }],
      data: { url: './#/favorites' },
    });
    expect(harness.shown.at(3)?.title).toBe('香港公共交通到站提醒');
  });

  it('notificationclick 点击 dismiss 只关闭通知，不聚焦或打开窗口', async () => {
    const harness = createSwHarness();
    await harness.dispatchClick({ action: 'dismiss', data: { url: './#/favorites' } });
    expect(harness.closeCalls).toBe(1);
    expect(harness.focusCalls).toBe(0);
    expect(harness.navigateCalls).toEqual([]);
    expect(harness.openWindowCalls).toEqual([]);
  });

  it('notificationclick 点击通知正文仍正常聚焦同源窗口或打开新窗口', async () => {
    const focused = createSwHarness();
    await focused.dispatchClick({ data: { url: './#/favorites' } });
    expect(focused.closeCalls).toBe(1);
    expect(focused.focusCalls).toBe(1);
    expect(focused.navigateCalls).toEqual(['https://example.test/hk-transit-eta/#/favorites']);
    expect(focused.openWindowCalls).toEqual([]);

    const opened = createSwHarness({ clients: [] });
    await opened.dispatchClick({ data: { url: './#/favorites' } });
    expect(opened.closeCalls).toBe(1);
    expect(opened.focusCalls).toBe(0);
    expect(opened.openWindowCalls).toEqual(['./#/favorites']);
  });

  it('部署工作流在 Build 步骤可选透传 VITE_REMINDER_API_BASE（不写死域名）', () => {
    const workflow = readFileSync(resolve(ROOT, '.github/workflows/deploy-pages.yml'), 'utf8');
    expect(workflow).toContain('VITE_REMINDER_API_BASE: ${{ vars.VITE_REMINDER_API_BASE }}');
    expect(workflow).not.toContain('workers.dev');
  });
});
