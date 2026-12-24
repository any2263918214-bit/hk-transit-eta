import { describe, expect, it } from 'vitest';
import { hasTraditionalChars, toSimplified } from './hantToHans';

describe('轻量繁简转换（构建期/适配器兜底）', () => {
  it('常见香港地名与交通用词转为标准简体', () => {
    expect(toSimplified('中環')).toBe('中环');
    expect(toSimplified('荃灣')).toBe('荃湾');
    expect(toSimplified('東涌')).toBe('东涌');
    expect(toSimplified('鰂魚涌')).toBe('鲗鱼涌');
    expect(toSimplified('觀塘')).toBe('观塘');
    expect(toSimplified('輕鐵')).toBe('轻铁');
    expect(toSimplified('銅鑼灣')).toBe('铜锣湾');
    expect(toSimplified('將軍澳')).toBe('将军澳');
    expect(toSimplified('特別班次')).toBe('特别班次');
    expect(toSimplified('服務延誤')).toBe('服务延误');
  });

  it('已是简体文本保持原样，香港罕见同形字「輋 / 鱲」不转换为扩展区生僻字', () => {
    expect(toSimplified('中环 荃湾 香港')).toBe('中环 荃湾 香港');
    expect(toSimplified('赤鱲角')).toBe('赤鱲角');
    expect(toSimplified('禾輋')).toBe('禾輋');
    expect(hasTraditionalChars('赤鱲角')).toBe(false);
    expect(hasTraditionalChars('禾輋')).toBe(false);
  });

  it('hasTraditionalChars 识别残留繁体字符', () => {
    expect(hasTraditionalChars('中環')).toBe(true);
    expect(hasTraditionalChars('中环')).toBe(false);
    expect(hasTraditionalChars('屯门 (悅湖山庄)')).toBe(true);
    expect(hasTraditionalChars('屯门 (悦湖山庄)')).toBe(false);
  });
});