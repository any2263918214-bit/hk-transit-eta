import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorBoundary, ErrorBoundaryFallback } from './ErrorBoundary';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('ErrorBoundary', () => {
  it('正常子树原样渲染', () => {
    const html = renderToStaticMarkup(
      <ErrorBoundary>
        <span>正常内容</span>
      </ErrorBoundary>,
    );
    expect(html).toBe('<span>正常内容</span>');
  });

  it('默认 fallback 使用 zh-HK 文案并包含重载/清除快取按钮', () => {
    const html = renderToStaticMarkup(<ErrorBoundaryFallback />);
    expect(html).toContain('應用程式發生錯誤');
    expect(html).toContain('重新載入');
    expect(html).toContain('清除快取並重設');
  });

  it('fallback 按已持久化 locale 渲染英文文案', () => {
    const memory = new Map<string, string>([
      ['hk-transit-eta.locale', JSON.stringify({ state: { locale: 'en' }, version: 1 })],
    ]);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => memory.get(key) ?? null,
      setItem: (key: string, value: string) => memory.set(key, value),
      removeItem: (key: string) => memory.delete(key),
      clear: () => memory.clear(),
      key: () => null,
      length: 0,
    });
    const html = renderToStaticMarkup(<ErrorBoundaryFallback />);
    expect(html).toContain('Something went wrong');
    expect(html).toContain('Reload');
    expect(html).toContain('Clear cache and reset');
  });
});