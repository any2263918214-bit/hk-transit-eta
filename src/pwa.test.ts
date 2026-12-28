import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();

interface ManifestIcon {
  src: string;
  sizes: string;
  type: string;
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

  it('部署工作流在 Build 步骤可选透传 VITE_REMINDER_API_BASE（不写死域名）', () => {
    const workflow = readFileSync(resolve(ROOT, '.github/workflows/deploy-pages.yml'), 'utf8');
    expect(workflow).toContain('VITE_REMINDER_API_BASE: ${{ vars.VITE_REMINDER_API_BASE }}');
    expect(workflow).not.toContain('workers.dev');
  });
});
