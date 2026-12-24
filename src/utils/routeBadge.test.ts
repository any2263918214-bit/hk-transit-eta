import { describe, expect, it } from 'vitest';
import type { OperatorCode, TransportMode } from '../types/transit';
import {
  BADGE_TEXT_DARK,
  BADGE_TEXT_LIGHT,
  contrastRatio,
  mtrLineColor,
  pickBadgeTextColor,
  routeBadgeTextColor,
} from './routeBadge';

const MTR_LINES = ['TWL', 'ISL', 'KTL', 'EAL', 'TML', 'TKL', 'SIL', 'DRL', 'AEL', 'TCL', 'ZZZ'];

describe('routeBadge contrast selection', () => {
  it('pickBadgeTextColor picks the higher-contrast ink for light and dark surfaces', () => {
    expect(pickBadgeTextColor('#ffffff')).toBe(BADGE_TEXT_DARK);
    expect(pickBadgeTextColor('#111827')).toBe(BADGE_TEXT_LIGHT);
    expect(pickBadgeTextColor('#53B7E8')).toBe(BADGE_TEXT_DARK);
    expect(pickBadgeTextColor('#E2231A')).toBe(BADGE_TEXT_LIGHT);
    // Invalid input falls back to white ink rather than throwing.
    expect(pickBadgeTextColor('not-a-color')).toBe(BADGE_TEXT_LIGHT);
  });

  it('every MTR line badge reaches WCAG AA with the automatically chosen ink', () => {
    for (const line of MTR_LINES) {
      const background = mtrLineColor(line);
      const foreground = routeBadgeTextColor('MTR', 'mtr', line);
      expect(foreground === BADGE_TEXT_DARK || foreground === BADGE_TEXT_LIGHT).toBe(true);
      expect(contrastRatio(foreground, background)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('bus, minibus and LRT badges each reach WCAG AA', () => {
    const cases: Array<{ mode: TransportMode; operator: OperatorCode; route: string; bg: string; ink: string }> = [
      { mode: 'bus', operator: 'KMB', route: '1A', bg: '#dc2626', ink: BADGE_TEXT_LIGHT },
      { mode: 'minibus', operator: 'GMB', route: '101M', bg: '#15803d', ink: BADGE_TEXT_LIGHT },
      { mode: 'lrt', operator: 'LRT', route: '505', bg: '#c48a00', ink: BADGE_TEXT_DARK },
    ];
    for (const item of cases) {
      expect(routeBadgeTextColor(item.operator, item.mode, item.route)).toBe(item.ink);
      expect(contrastRatio(item.ink, item.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('bright MTR lines use dark ink while darker lines use white ink', () => {
    expect(routeBadgeTextColor('MTR', 'mtr', 'EAL')).toBe(BADGE_TEXT_DARK);
    expect(routeBadgeTextColor('MTR', 'mtr', 'SIL')).toBe(BADGE_TEXT_DARK);
    expect(routeBadgeTextColor('MTR', 'mtr', 'KTL')).toBe(BADGE_TEXT_DARK);
    expect(routeBadgeTextColor('MTR', 'mtr', 'TWL')).toBe(BADGE_TEXT_LIGHT);
    expect(routeBadgeTextColor('MTR', 'mtr', 'ISL')).toBe(BADGE_TEXT_LIGHT);
    expect(routeBadgeTextColor('MTR', 'mtr', 'AEL')).toBe(BADGE_TEXT_LIGHT);
  });
});
