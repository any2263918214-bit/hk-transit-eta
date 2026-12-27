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
    expect(String(form.props.className)).toContain('rounded-full');
    expect(findClearButton(tree)).toBeUndefined();
    expect(input?.props.placeholder).toBe('搜尋路線號或站點名稱');
    expect(input?.props['aria-label']).toBe('搜尋路線號或站點名稱');
    expect(String(input?.props.className)).toContain('h-11');
    expect(String(input?.props.className)).toContain('rounded-full');
    expect(String(input?.props.className)).toContain('bg-transparent');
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