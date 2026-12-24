import { describe, expect, it } from 'vitest';
import type { TransportMode } from '../types/transit';
import { matchesModeFilter, sanitizeModeFilter, UI_MODES } from './modeFilter';

describe('modeFilter', () => {
  it('UI_MODES 只暴露巴士/港鐵/輕鐵三段', () => {
    expect(UI_MODES).toEqual(['bus', 'mtr', 'lrt']);
  });

  it('matchesModeFilter：all 匹配全部制式', () => {
    const modes: TransportMode[] = ['bus', 'minibus', 'mtr', 'lrt'];
    for (const mode of modes) {
      expect(matchesModeFilter(mode, 'all')).toBe(true);
    }
  });

  it('matchesModeFilter：bus 同时匹配巴士与专线小巴', () => {
    expect(matchesModeFilter('bus', 'bus')).toBe(true);
    expect(matchesModeFilter('minibus', 'bus')).toBe(true);
    expect(matchesModeFilter('mtr', 'bus')).toBe(false);
    expect(matchesModeFilter('lrt', 'bus')).toBe(false);
  });

  it('matchesModeFilter：mtr 与 lrt 各自只匹配对应制式', () => {
    expect(matchesModeFilter('mtr', 'mtr')).toBe(true);
    expect(matchesModeFilter('bus', 'mtr')).toBe(false);
    expect(matchesModeFilter('minibus', 'mtr')).toBe(false);
    expect(matchesModeFilter('lrt', 'mtr')).toBe(false);

    expect(matchesModeFilter('lrt', 'lrt')).toBe(true);
    expect(matchesModeFilter('bus', 'lrt')).toBe(false);
    expect(matchesModeFilter('minibus', 'lrt')).toBe(false);
    expect(matchesModeFilter('mtr', 'lrt')).toBe(false);
  });

  it('sanitizeModeFilter：旧 minibus 迁移为 bus，合法值原样返回，非法值回退 all', () => {
    expect(sanitizeModeFilter('minibus')).toBe('bus');
    expect(sanitizeModeFilter('bus')).toBe('bus');
    expect(sanitizeModeFilter('mtr')).toBe('mtr');
    expect(sanitizeModeFilter('lrt')).toBe('lrt');
    expect(sanitizeModeFilter('all')).toBe('all');
    expect(sanitizeModeFilter('bogus')).toBe('all');
    expect(sanitizeModeFilter(null)).toBe('all');
    expect(sanitizeModeFilter(123)).toBe('all');
  });
});