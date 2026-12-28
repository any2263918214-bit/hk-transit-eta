import { describe, expect, it } from 'vitest';
import {
  KEYBOARD_SHRINK_THRESHOLD_PX,
  computeKeyboardInset,
  isEditableElement,
  shouldHideBottomBar,
} from './keyboardVisibility';

describe('移动端输入态底栏隐藏判定', () => {
  it('识别会唤起软键盘的可编辑元素，排除按钮/复选框等非文本输入', () => {
    expect(isEditableElement({ tagName: 'INPUT', type: 'text' })).toBe(true);
    expect(isEditableElement({ tagName: 'input', type: 'search' })).toBe(true);
    expect(isEditableElement({ tagName: 'TEXTAREA' })).toBe(true);
    expect(isEditableElement({ tagName: 'DIV', isContentEditable: true })).toBe(true);
    expect(isEditableElement({ tagName: 'INPUT', type: 'button' })).toBe(false);
    expect(isEditableElement({ tagName: 'INPUT', type: 'checkbox' })).toBe(false);
    expect(isEditableElement({ tagName: 'INPUT', type: 'text', disabled: true })).toBe(false);
    expect(isEditableElement({ tagName: 'INPUT', type: 'text', readOnly: true })).toBe(false);
    expect(isEditableElement({ tagName: 'BUTTON' })).toBe(false);
    expect(isEditableElement(null)).toBe(false);
  });

  it('移动端宽度 375 / 320 聚焦输入框时隐藏底栏，非输入态不隐藏', () => {
    for (const viewportWidth of [375, 320]) {
      expect(
        shouldHideBottomBar({
          activeEditable: true,
          viewportWidth,
          coarsePointer: false,
          keyboardInset: 0,
        }),
      ).toBe(true);
      expect(
        shouldHideBottomBar({
          activeEditable: false,
          viewportWidth,
          coarsePointer: true,
          keyboardInset: 0,
        }),
      ).toBe(false);
    }
  });

  it('桌面正常视口聚焦输入框不隐藏底栏；visualViewport 明显缩小时才隐藏', () => {
    expect(
      shouldHideBottomBar({
        activeEditable: true,
        viewportWidth: 1280,
        coarsePointer: false,
        keyboardInset: 0,
      }),
    ).toBe(false);
    expect(
      shouldHideBottomBar({
        activeEditable: true,
        viewportWidth: 1280,
        coarsePointer: false,
        keyboardInset: KEYBOARD_SHRINK_THRESHOLD_PX - 1,
      }),
    ).toBe(false);
    expect(
      shouldHideBottomBar({
        activeEditable: true,
        viewportWidth: 1280,
        coarsePointer: false,
        keyboardInset: KEYBOARD_SHRINK_THRESHOLD_PX,
      }),
    ).toBe(true);
  });

  it('触屏平板（≤1024 且 coarse）隐藏，大屏触控桌面不隐藏', () => {
    expect(
      shouldHideBottomBar({
        activeEditable: true,
        viewportWidth: 1024,
        coarsePointer: true,
        keyboardInset: 0,
      }),
    ).toBe(true);
    expect(
      shouldHideBottomBar({
        activeEditable: true,
        viewportWidth: 1280,
        coarsePointer: true,
        keyboardInset: 0,
      }),
    ).toBe(false);
  });

  it('computeKeyboardInset 安全计算 visualViewport 压缩高度', () => {
    expect(computeKeyboardInset(812, 520)).toBe(292);
    expect(computeKeyboardInset(812, 812)).toBe(0);
    expect(computeKeyboardInset(812, 900)).toBe(0);
    expect(computeKeyboardInset(812, undefined)).toBe(0);
    expect(computeKeyboardInset(Number.NaN, 500)).toBe(0);
  });
});