import { isValidElement, type ReactElement, type ReactNode } from 'react';
import type * as ReactModule from 'react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>();
  return {
    ...actual,
    memo: (component: unknown) => component,
    useEffect: () => undefined,
    useRef: (initial: unknown) => ({ current: initial }),
    useState: (initial: unknown) => [initial, () => undefined],
  };
});

import type { Locale, NormalizedStop } from '../types/transit';
import { NearbyStopCard, type NearbyStopCardProps } from './NearbyStopCard';

type HostElement = ReactElement<Record<string, unknown>>;

const stop: NormalizedStop = {
  id: 'MTR:TWL:CEN',
  operator: 'MTR',
  mode: 'mtr',
  rawStopId: 'CEN',
  name: { zhHant: '中環', zhHans: '中环', en: 'Central' },
  lat: 22.2819,
  lng: 114.158,
  stationCode: 'CEN',
};

function expand(node: ReactNode): ReactNode {
  if (Array.isArray(node)) return node.map((child) => expand(child));
  if (!isValidElement(node)) return node;
  const element = node as HostElement;
  const props = element.props;
  if (typeof element.type === 'function') {
    return expand((element.type as (p: Record<string, unknown>) => ReactNode)(props));
  }
  if (!('children' in props)) return element;
  const children = props.children as ReactNode;
  const expandedChildren = Array.isArray(children)
    ? children.map((child) => expand(child))
    : expand(children);
  return { ...element, props: { ...props, children: expandedChildren } } as HostElement;
}

function renderCard(overrides: Partial<NearbyStopCardProps> = {}): HostElement {
  const props: NearbyStopCardProps = {
    stop,
    distance: 83,
    rank: 0,
    locale: 'zh-HK',
    eta: undefined,
    lazyLoad: false,
    onRequestEta: () => undefined,
    onOpenStop: () => undefined,
    onOpenRoute: () => undefined,
    favoriteActive: false,
    onToggleFavorite: () => undefined,
    ...overrides,
  };
  const Card = NearbyStopCard as unknown as (p: NearbyStopCardProps) => HostElement;
  return expand(Card(props)) as HostElement;
}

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

function findElement(root: HostElement, predicate: (element: HostElement) => boolean): HostElement | undefined {
  let found: HostElement | undefined;
  walk(root, (element) => {
    if (!found && predicate(element)) found = element;
  });
  return found;
}

function hostChildren(element: HostElement): HostElement[] {
  const children = element.props.children as ReactNode;
  const items = Array.isArray(children) ? children : [children];
  return items.filter((child): child is HostElement => isValidElement(child));
}

describe('NearbyStopCard 导航到车站按钮', () => {
  it('有效坐标渲染 Google Maps 步行导航链接，并阻止点击冒泡', () => {
    const card = renderCard();
    const anchor = findElement(card, (element) => element.type === 'a');

    expect(anchor).toBeDefined();
    expect(anchor?.props).toMatchObject({
      target: '_blank',
      rel: 'noopener noreferrer',
      href: 'https://www.google.com/maps/dir/?api=1&destination=22.2819,114.158&travelmode=walking',
      'aria-label': '在 Google 地圖導航至 中環',
    });

    const className = String(anchor?.props.className);
    expect(className).toContain('tap-44');
    expect(className).toContain('pressable');
    expect(className).toContain('h-11 w-11');
    expect(className).toContain('text-[var(--color-text-muted)]');
    expect(className).toContain('focus-visible:outline-none');
    expect(className).toContain('focus-visible:ring-2');
    expect(className).toContain('focus-visible:ring-[var(--color-tint)]');

    const stopPropagation = vi.fn();
    const onClick = anchor?.props.onClick as ((event: { stopPropagation: () => void }) => void) | undefined;
    expect(onClick).toBeTypeOf('function');
    onClick?.({ stopPropagation });
    expect(stopPropagation).toHaveBeenCalledTimes(1);

    const icon = findElement(anchor as HostElement, (element) => element.type === 'svg');
    expect(icon?.props.className).toBe('h-[20px] w-[20px]');
    expect(icon?.props.strokeWidth).toBe(1.8);
  });

  it('三语 aria-label 与站名同步', () => {
    const cases: Array<[Locale, string]> = [
      ['zh-HK', '在 Google 地圖導航至 中環'],
      ['zh-CN', '在谷歌地图导航至 中环'],
      ['en', 'Navigate to Central in Google Maps'],
    ];
    for (const [locale, label] of cases) {
      const card = renderCard({ locale });
      const anchor = findElement(card, (element) => element.type === 'a');
      expect(anchor?.props['aria-label']).toBe(label);
    }
  });

  it.each([
    ['NaN', Number.NaN, 114.158],
    ['0, 0', 0, 0],
    ['越界纬度', 91, 114.158],
    ['越界经度', 22.2819, 181],
  ])('坐标无效（%s）时不渲染导航按钮', (_label, lat, lng) => {
    const card = renderCard({ stop: { ...stop, lat, lng } });
    expect(findElement(card, (element) => element.type === 'a')).toBeUndefined();
    expect(findElement(card, (element) => element.type === 'button' && element.props['aria-pressed'] === false)).toBeDefined();
  });

  it('导航与星标均为 tap-44，同排无重叠且导航在星标左侧', () => {
    const card = renderCard();
    const anchor = findElement(card, (element) => element.type === 'a');
    const star = findElement(
      card,
      (element) => element.type === 'button' && element.props['aria-pressed'] === false,
    );

    expect(anchor).toBeDefined();
    expect(star).toBeDefined();

    for (const control of [anchor as HostElement, star as HostElement]) {
      const className = String(control.props.className);
      expect(className).toContain('tap-44');
      expect(className).toContain('pressable');
      expect(className).toContain('h-11 w-11');
      expect(className).toContain('shrink-0');
      expect(className).toContain('text-[var(--color-text-muted)]');
      expect(className).not.toMatch(/\b(?:absolute|fixed|sticky)\b/);
    }

    let controls: HostElement | undefined;
    walk(card, (element) => {
      const children = hostChildren(element);
      if (children.includes(anchor as HostElement) && children.includes(star as HostElement)) {
        controls = element;
      }
    });

    expect(controls).toBeDefined();
    const controlsClassName = String(controls?.props.className);
    expect(controlsClassName).toContain('flex');
    expect(controlsClassName).toContain('shrink-0');
    expect(controlsClassName).toContain('gap-1');
    expect(controlsClassName).not.toMatch(/-space-x-/);

    const children = hostChildren(controls as HostElement);
    expect(children.indexOf(anchor as HostElement)).toBeLessThan(
      children.indexOf(star as HostElement),
    );
  });
});