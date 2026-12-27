import { describe, expect, it } from 'vitest';
import { createTabScrollMemory } from './tabScrollMemory';

describe('tabScrollMemory', () => {
  it('按 Tab 分别记忆滚动位置，刷新覆盖旧值', () => {
    const memory = createTabScrollMemory();
    memory.set('nearby', 420);
    memory.set('favorites', 88);
    memory.set('search', 16);
    expect(memory.get('nearby')).toBe(420);
    expect(memory.get('favorites')).toBe(88);
    expect(memory.get('search')).toBe(16);
    memory.set('nearby', 0);
    expect(memory.get('nearby')).toBe(0);
    expect(memory.get('favorites')).toBe(88);
  });

  it('reset 清空全部记忆，未知 Tab 回退 0', () => {
    const memory = createTabScrollMemory();
    expect(memory.get('nearby')).toBe(0);
    memory.set('search', 120);
    memory.reset();
    expect(memory.get('search')).toBe(0);
  });
});
