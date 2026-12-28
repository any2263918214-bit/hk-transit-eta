import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { BottomTabBar } from './BottomTabBar';

describe('BottomTabBar 移动端输入态隐藏', () => {
  it('hidden=true 时透明下移、禁用指针事件并设置 aria-hidden，仍保留 3 Tab 顺序', () => {
    const html = renderToStaticMarkup(
      <BottomTabBar activeTab="search" locale="zh-HK" hidden />,
    );
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('translate-y-3');
    expect(html).toContain('opacity-0');
    expect(html).toContain('pointer-events-none');
    expect(html).toContain('transition-[opacity,transform]');
    expect(html).toContain('motion-reduce:transition-none');
    expect((html.match(/<a /g) ?? []).length).toBe(3);
    const nearbyIdx = html.indexOf('href="#/nearby"');
    const favoritesIdx = html.indexOf('href="#/favorites"');
    const searchIdx = html.indexOf('href="#/search"');
    expect(nearbyIdx).toBeGreaterThan(-1);
    expect(nearbyIdx).toBeLessThan(favoritesIdx);
    expect(favoritesIdx).toBeLessThan(searchIdx);
  });

  it('默认可见态保持原有胶囊样式与 pointer-events-auto，无 aria-hidden', () => {
    const html = renderToStaticMarkup(
      <BottomTabBar activeTab="search" locale="zh-HK" />,
    );
    expect(html).not.toMatch(/<nav[^>]*aria-hidden="true"/);
    expect(html).toContain('translate-y-0');
    expect(html).toContain('opacity-100');
    expect(html).toContain('pointer-events-auto');
    expect(html).toContain('liquid-glass');
    expect(html).toContain('h-[62px]');
  });
});