import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Locale, LocalizedText } from '../types/transit';
import { useLocaleStore } from '../stores/localeStore';
import { useSearchHistoryStore, type SearchHistoryEntry } from '../stores/searchHistoryStore';
import { SearchHistoryCard, SearchIdleState, SearchPage } from './SearchPage';

type HostElement = ReactElement<Record<string, unknown>>;

const text = (value: string): LocalizedText => ({ zhHant: value, zhHans: value, en: value });

const routeEntry: SearchHistoryEntry = {
  kind: 'route',
  id: 'CTB:930:O:default',
  routeNumber: '930',
  operator: 'CTB',
  mode: 'bus',
  dest: text('中環'),
};

const stopEntry: SearchHistoryEntry = {
  kind: 'stop',
  id: 'MTR:TWW',
  operator: 'MTR',
  mode: 'mtr',
  name: text('荃灣西'),
};

const legacyEntry: SearchHistoryEntry = '86M';

const expectedHint: Record<Locale, string> = {
  'zh-CN': '输入路线号或站名，如 930、86M、荃湾西',
  'zh-HK': '輸入路線號或站名，如 930、86M、荃灣西',
  en: 'Try a route number or stop name, e.g. 930, 86M, Tsuen Wan West',
};

const dirtyEntriesForPage = [
  '',
  '  ',
  {},
  null,
  { kind: 'route' },
] as unknown as SearchHistoryEntry[];

function walk(node: ReactNode, visit: (element: HostElement) => void): void {
  if (Array.isArray(node)) {
    node.forEach((child) => walk(child, visit));
    return;
  }
  if (!isValidElement(node)) return;
  const element = node as HostElement;
  visit(element);
  walk(element.props.children as ReactNode, visit);
}

function findButton(tree: HostElement, predicate: (button: HostElement) => boolean): HostElement | undefined {
  let found: HostElement | undefined;
  walk(tree, (element) => {
    if (!found && element.type === 'button' && predicate(element)) found = element;
  });
  return found;
}

describe('SearchPage 空闲态 / 最近搜索', () => {
  it.each<[Locale, string]>([
    ['zh-CN', '输入路线号或站名，如 930、86M、荃湾西'],
    ['zh-HK', '輸入路線號或站名，如 930、86M、荃灣西'],
    ['en', 'Try a route number or stop name, e.g. 930, 86M, Tsuen Wan West'],
  ])('无输入且无历史（%s）只渲染单行提示，无重复旧文案、无热门直达', (locale, expected) => {
    const html = renderToStaticMarkup(
      <SearchIdleState
        entries={[]}
        locale={locale}
        onSelectEntry={vi.fn()}
        onRemoveEntry={vi.fn()}
        onClearHistory={vi.fn()}
      />,
    );
    expect((html.match(/<p/g) ?? []).length).toBe(1);
    expect(html).toContain(expected);
    expect(html).not.toContain('搜索路线或站点');
    expect(html).not.toContain('搜尋路線或站點');
    expect(html).not.toContain('Search routes or stops');
    expect(html).not.toContain('热门直达');
    expect(html).not.toContain('熱門直達');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('rounded-[24px]');
    expect(html).not.toContain('<ul');
  });

  it('搜索历史含空串/空对象/残缺项时全部清洗，有效条数为 0 时绝不渲染空卡片或空边框', () => {
    const dirtyEntries = [
      '',
      '   ',
      {},
      null,
      { kind: 'route' },
      { kind: 'stop', id: 'broken' },
      { kind: 'route', id: 'broken-route', routeNumber: '', dest: {} },
    ] as unknown as SearchHistoryEntry[];

    for (const locale of ['zh-CN', 'zh-HK', 'en'] as const) {
      const idleHtml = renderToStaticMarkup(
        <SearchIdleState
          entries={dirtyEntries}
          locale={locale}
          onSelectEntry={vi.fn()}
          onRemoveEntry={vi.fn()}
          onClearHistory={vi.fn()}
        />,
      );
      expect(idleHtml).toContain(expectedHint[locale]);
      expect(idleHtml).not.toContain('<section');
      expect(idleHtml).not.toContain('<ul');
      expect(idleHtml).not.toContain('rounded-[24px]');
      expect(idleHtml).not.toContain('<button');
    }

    const cardHtml = renderToStaticMarkup(
      <SearchHistoryCard
        entries={dirtyEntries}
        locale="zh-HK"
        onSelectEntry={vi.fn()}
        onRemoveEntry={vi.fn()}
        onClearHistory={vi.fn()}
      />,
    );
    expect(cardHtml).toBe('');
  });

  it('搜索页空输入且无有效历史时，即使在数据加载初始态也只渲染轻量提示，不渲染骨架/空卡片', () => {
    useLocaleStore.setState({ locale: 'zh-HK' });
    useSearchHistoryStore.setState({ queries: dirtyEntriesForPage });
    const html = renderToStaticMarkup(<SearchPage />);
    expect(html).toContain('輸入路線號或站名，如 930、86M、荃灣西');
    expect(html).not.toContain('aria-busy="true"');
    expect(html).not.toContain('animate-pulse');
    expect(html).not.toContain('rounded-[24px]');
    expect(html).not.toContain('search-history');
    expect(html).not.toContain('<ul');
  });

  it('有历史时渲染最近搜索卡片、清空按钮与路线徽章 / 站点图标 / 旧字符串降级', () => {
    const html = renderToStaticMarkup(
      <SearchHistoryCard
        entries={[routeEntry, stopEntry, legacyEntry]}
        locale="zh-HK"
        onSelectEntry={vi.fn()}
        onRemoveEntry={vi.fn()}
        onClearHistory={vi.fn()}
      />,
    );
    expect(html).toContain('最近搜尋');
    expect(html).toContain('aria-label="清空最近搜尋"');
    expect(html).toContain('>清空</button>');
    expect(html).toContain('rounded-[24px]');
    expect(html).toContain('bg-[var(--color-surface)]');
    expect(html).not.toContain('liquid-glass');
    expect((html.match(/search-history-divider/g) ?? []).length).toBe(3);
    expect(html).toContain('data-history-kind="route"');
    expect(html).toContain('data-history-kind="stop"');
    expect(html).toContain('data-history-kind="legacy"');

    expect(html).toContain('w-[56px]');
    expect(html).toContain('>930</span>');
    expect(html).toContain('往 中環');
    expect(html).toContain('城巴 · 路線');

    expect(html).toContain('荃灣西');
    expect(html).toContain('港鐵 · 站點');
    expect(html).toContain('M6 16.5h12');

    expect(html).toContain('>86M</span>');
    expect(html).toContain('M12 7.5V12l3 1.8');
    expect((html.match(/aria-label="刪除這條紀錄:/g) ?? []).length).toBe(3);
  });

  it('真实历史（路线 + 站点 + 旧字符串）每行均为显式 64px 居中结构，内容可见且不受 View Transition 影响', () => {
    const html = renderToStaticMarkup(
      <SearchHistoryCard
        entries={[routeEntry, stopEntry, legacyEntry]}
        locale="zh-HK"
        onSelectEntry={vi.fn()}
        onRemoveEntry={vi.fn()}
        onClearHistory={vi.fn()}
      />,
    );

    expect(html).not.toContain('view-transition-name');
    expect((html.match(/search-history-divider flex min-h-\[64px\] items-center/g) ?? []).length).toBe(3);
    expect((html.match(/self-stretch/g) ?? []).length).toBe(3);
    expect((html.match(/flex min-w-0 flex-1 flex-col justify-center/g) ?? []).length).toBe(3);
    expect(html).toContain('往 中環');
    expect(html).toContain('城巴 · 路線');
    expect(html).toContain('荃灣西');
    expect(html).toContain('港鐵 · 站點');
    expect(html).toContain('>86M</span>');

    const tree = SearchHistoryCard({
      entries: [routeEntry, stopEntry, legacyEntry],
      locale: 'zh-HK',
      onSelectEntry: vi.fn(),
      onRemoveEntry: vi.fn(),
      onClearHistory: vi.fn(),
    }) as HostElement;
    const rowButtons: HostElement[] = [];
    walk(tree, (element) => {
      if (
        element.type === 'button' &&
        String(element.props.className ?? '').includes('pressable-row')
      ) {
        rowButtons.push(element);
      }
    });
    expect(rowButtons).toHaveLength(3);
    for (const button of rowButtons) {
      const className = String(button.props.className ?? '');
      expect(className).toContain('min-h-[64px]');
      expect(className).toContain('items-center');
      expect(className).toContain('self-stretch');
      expect(className).not.toContain('hidden');
      expect(className).not.toContain('opacity-0');
      expect(className).not.toContain('absolute');
      expect(className).not.toContain('inset-0');
    }
  });

  it('单条删除按钮阻止冒泡并回调对应历史项，点击行与清空按钮回调正确', () => {
    const onSelectEntry = vi.fn();
    const onRemoveEntry = vi.fn();
    const onClearHistory = vi.fn();
    const entries = [routeEntry, stopEntry, legacyEntry];
    const tree = SearchHistoryCard({
      entries,
      locale: 'zh-HK',
      onSelectEntry,
      onRemoveEntry,
      onClearHistory,
    }) as HostElement;

    const removeButtons: HostElement[] = [];
    walk(tree, (element) => {
      if (
        element.type === 'button' &&
        String(element.props['aria-label'] ?? '').startsWith('刪除這條紀錄:')
      ) {
        removeButtons.push(element);
      }
    });
    expect(removeButtons).toHaveLength(3);

    removeButtons.forEach((button, index) => {
      const stopPropagation = vi.fn();
      const onClick = button.props.onClick as (event: { stopPropagation: () => void }) => void;
      onClick({ stopPropagation });
      expect(stopPropagation).toHaveBeenCalledTimes(1);
      expect(onRemoveEntry).toHaveBeenNthCalledWith(index + 1, entries[index]);
    });

    const clearButton = findButton(tree, (button) => button.props['aria-label'] === '清空最近搜尋');
    expect(clearButton).toBeDefined();
    (clearButton?.props.onClick as () => void)();
    expect(onClearHistory).toHaveBeenCalledTimes(1);

    const selectButtons: HostElement[] = [];
    walk(tree, (element) => {
      if (
        element.type === 'button' &&
        String(element.props.className ?? '').includes('pressable-row')
      ) {
        selectButtons.push(element);
      }
    });
    expect(selectButtons).toHaveLength(3);
    (selectButtons[0]?.props.onClick as () => void)();
    expect(onSelectEntry).toHaveBeenCalledWith(routeEntry);
  });
});