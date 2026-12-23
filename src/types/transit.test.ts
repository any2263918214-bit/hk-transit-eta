import { describe, expect, it } from 'vitest';
import { OPERATOR_CODES } from './transit';

describe('transit 契约常量', () => {
  it('覆盖 8 个运营商编码且无重复', () => {
    expect(OPERATOR_CODES).toHaveLength(8);
    expect(new Set(OPERATOR_CODES).size).toBe(OPERATOR_CODES.length);
    expect(OPERATOR_CODES).toEqual([
      'KMB',
      'LWB',
      'CTB',
      'NLB',
      'MTR_BUS',
      'GMB',
      'MTR',
      'LRT',
    ]);
  });
});
