import { isValidElement, type ReactElement, type ReactNode } from 'react';
import type * as ReactModule from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ focus: vi.fn() }));

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof ReactModule>();
  return {
    ...actual,
    useRef: () => ({ current: { focus: mocks.focus } }),
  };
});

import { SearchInputBar, type SearchInputBarProps } from './SearchPage';

type HostElement = ReactElement<Record<string, unknown>>;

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

function renderInputBar(overrides: Partial<SearchInputBarProps> = {}): HostElement {
  return SearchInputBar({
    value: '',
    locale: 'zh-HK',
    onChange: vi.fn(),
    onClear: vi.fn(),
    onSubmit: vi.fn(),
    ...overrides,
  }) as HostElement;
}

function findInput(tree: HostElement): HostElement | undefined {
  let found: HostElement | undefined;
  walk(tree, (element) => {
    if (!found && element.type === 'input') found = element;
  });
  return found;
}

function findClearButton(tree: HostElement): HostElement | undefined {
  let found: HostElement | undefined;
  walk(tree, (element) => {
    if (!found && element.type === 'button' && element.props['aria-label'] === '清除輸入') {
      found = element;
    }
  });
  return found;
}

function flattenChildren(node: ReactNode): HostElement[] {
  const result: HostElement[] = [];
  const visit = (child: ReactNode): void => {
    if (Array.isArray(child)) {
      child.forEach(visit);
      return;
    }
    if (isValidElement(child)) result.push(child as HostElement);
  };
  visit(node);
  return result;
}

beforeEach(() => {
  mocks.focus.mockReset();
});

describe('SearchInputBar', () => {
  it('空输入时只显示放大镜与占位符，不显示清空按钮、无麦克风', () => {
    const tree = renderInputBar();
    const form = tree;
    const input = findInput(tree);

    expect(form.type).toBe('form');
    expect(String(form.props.className)).toContain('search-field');
    expect(String(form.props.className)).toContain('flex');
    expect(String(form.props.className)).toContain('items-center');
    expect(String(form.props.className)).toContain('rounded-full');
    expect(findClearButton(tree)).toBeUndefined();
    expect(input?.props.placeholder).toBe('搜尋路線號或站點名稱');
    expect(input?.props['aria-label']).toBe('搜尋路線號或站點名稱');
    const inputClass = String(input?.props.className);
    expect(inputClass).toContain('h-full');
    expect(inputClass).toContain('min-w-0');
    expect(inputClass).toContain('flex-1');
    expect(inputClass).toContain('border-0');
    expect(inputClass).toContain('bg-transparent');
    expect(inputClass).toContain('outline-none');
    expect(inputClass).not.toContain('focus-visible:ring-2');
  });

  it('有输入值（如 31）时严格按 放大镜 → input → 清空× 三栏 flex 排列，× 不使用绝对定位', () => {
    const tree = renderInputBar({ value: '31' });
    const children = flattenChildren(tree.props.children as ReactNode);
    expect(children).toHaveLength(3);
    const [icon, input, clear] = children;
    const iconClass = String(icon?.props.className ?? '');
    const clearClass = String(clear?.props.className ?? '');

    expect(iconClass).toContain('shrink-0');
    expect(iconClass).not.toContain('absolute');
    expect(input?.type).toBe('input');
    expect(String(input?.props.className)).toContain('flex-1');
    expect(String(input?.props.className)).toContain('min-w-0');
    expect(clear?.type).toBe('button');
    expect(clearClass).toContain('shrink-0');
    expect(clearClass).not.toContain('absolute');
    expect(clearClass).not.toContain('right-0');
    expect(clearClass).not.toContain('left-');
    expect(clearClass).not.toContain('-translate-y-1/2');
    expect(String(tree.props.className)).toContain('pr-1');
  });

  it('有内容时显示 44px 清空按钮，点击清空并保持输入框焦点', () => {
    const onClear = vi.fn();
    const tree = renderInputBar({ value: '930', onClear });
    const clearButton = findClearButton(tree);
    expect(clearButton).toBeDefined();

    const className = String(clearButton?.props.className);
    for (const token of ['tap-44', 'h-11', 'min-h-11', 'w-11', 'min-w-11', 'pressable']) {
      expect(className).toContain(token);
    }

    (clearButton?.props.onClick as () => void)();
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(mocks.focus).toHaveBeenCalledTimes(1);
  });

  it('输入框按 Esc 时清空并保持焦点', () => {
    const onClear = vi.fn();
    const tree = renderInputBar({ value: '86M', onClear });
    const input = findInput(tree);
    const preventDefault = vi.fn();
    const onKeyDown = input?.props.onKeyDown as (event: {
      key: string;
      preventDefault: () => void;
    }) => void;

    onKeyDown({ key: 'Escape', preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(mocks.focus).toHaveBeenCalledTimes(1);
  });

  it('提交时去除首尾空白并回调关键词', () => {
    const onSubmit = vi.fn();
    const tree = renderInputBar({ value: '  930  ', onSubmit });
    const preventDefault = vi.fn();
    const onSubmitHandler = tree.props.onSubmit as (event: {
      preventDefault: () => void;
    }) => void;
    onSubmitHandler({ preventDefault });
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith('930');
  });
});