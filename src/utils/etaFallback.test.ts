import { describe, expect, it } from 'vitest';
import type { EtaFetchResult, EtaPrediction } from '../types/transit';
import {
  hasLastGoodEta,
  mergeEtaResultWithFallback,
  RouteRefreshSequencer,
  staleNoticeText,
  type EtaEntryState,
} from './etaFallback';

const FETCHED_AT = Date.parse('2026-12-23T22:00:00+08:00');

const prediction = (minutesLeft = 5): EtaPrediction => ({
  seq: 1,
  etaTimestamp: '2026-12-23T22:05:00+08:00',
  minutesLeft,
  isScheduled: false,
  dataClass: 'A_REALTIME',
});

const okResult = (fetchedAt = FETCHED_AT, minutesLeft = 5): EtaFetchResult => ({
  status: 'ok',
  items: [prediction(minutesLeft)],
  fetchedAt,
  source: 'test',
});

const staleResult = (fetchedAt = FETCHED_AT - 60_000): EtaFetchResult => ({
  status: 'stale',
  items: [prediction()],
  fetchedAt,
  source: 'test',
});

const failureResult = (
  status: 'error' | 'timeout' | 'cors_blocked',
  fetchedAt = FETCHED_AT + 30_000,
): EtaFetchResult => ({
  status,
  items: [],
  fetchedAt,
  source: 'test',
  errorMessage: `${status} failure`,
});

describe('mergeEtaResultWithFallback 弱网刷新回退', () => {
  it('ok + error/timeout：保留上次成功 items 与 fetchedAt，并标为 stale', () => {
    for (const status of ['error', 'timeout'] as const) {
      const prev = okResult();
      const next = failureResult(status);
      const merged = mergeEtaResultWithFallback(prev, next);
      expect(merged.status).toBe('stale');
      expect(merged.items).toEqual(prev.items);
      expect(merged.fetchedAt).toBe(prev.fetchedAt);
      expect(merged.source).toBe(prev.source);
    }
  });

  it('cors_blocked 同属网络失败，同样回退为 stale', () => {
    const prev = okResult();
    const merged = mergeEtaResultWithFallback(prev, failureResult('cors_blocked'));
    expect(merged.status).toBe('stale');
    expect(merged.items).toEqual(prev.items);
    expect(merged.fetchedAt).toBe(prev.fetchedAt);
  });

  it('stale + error/timeout：继续保留更早的成功时间，不刷新为失败时间', () => {
    const prev = staleResult();
    const merged = mergeEtaResultWithFallback(prev, failureResult('timeout'));
    expect(merged.status).toBe('stale');
    expect(merged.items).toEqual(prev.items);
    expect(merged.fetchedAt).toBe(prev.fetchedAt);
  });

  it('ok/stale + empty/ended：服务器明确响应时正常覆盖，不保留旧倒计时', () => {
    for (const status of ['empty', 'ended'] as const) {
      const next: EtaFetchResult = {
        status,
        items: [],
        fetchedAt: FETCHED_AT + 30_000,
        source: 'test',
      };
      expect(mergeEtaResultWithFallback(okResult(), next)).toBe(next);
      expect(mergeEtaResultWithFallback(staleResult(), next)).toBe(next);
    }
  });

  it('stale + ok：成功恢复后立即回到 ok，清除 stale 状态', () => {
    const next = okResult(FETCHED_AT + 30_000, 3);
    const merged = mergeEtaResultWithFallback(staleResult(), next);
    expect(merged).toBe(next);
    expect(merged.status).toBe('ok');
  });

  it('undefined / loading / 无班次 last-good + error：没有旧数据时保留原错误态', () => {
    const failure = failureResult('error');
    expect(mergeEtaResultWithFallback(undefined, failure)).toBe(failure);
    expect(mergeEtaResultWithFallback('loading', failure)).toBe(failure);
    const emptyOk: EtaFetchResult = {
      status: 'ok',
      items: [],
      fetchedAt: FETCHED_AT,
      source: 'test',
    };
    expect(mergeEtaResultWithFallback(emptyOk, failure)).toBe(failure);
  });

  it('hasLastGoodEta 仅认可包含班次的 ok/stale', () => {
    expect(hasLastGoodEta(okResult())).toBe(true);
    expect(hasLastGoodEta(staleResult())).toBe(true);
    expect(hasLastGoodEta(undefined)).toBe(false);
    expect(hasLastGoodEta('loading')).toBe(false);
    expect(hasLastGoodEta({ ...okResult(), items: [] })).toBe(false);
    expect(hasLastGoodEta(failureResult('error'))).toBe(false);
  });

  it('staleNoticeText 统一生成过期状态 + 上次更新时间', () => {
    expect(staleNoticeText('zh-HK', FETCHED_AT)).toBe('資料可能已過時 · 更新於 22:00');
    expect(staleNoticeText('zh-CN', FETCHED_AT)).toBe('数据可能已过时 · 更新于 22:00');
    expect(staleNoticeText('en', FETCHED_AT)).toBe('Data may be stale · Updated 22:00');
  });
});

describe('RouteRefreshSequencer：refreshOne / refreshAll 并发不互相打断、不卡 loading', () => {
  it('refreshOne 先发、refreshAll 后发：旧 refreshOne 回包被忽略，refreshAll 写入并清除 loading', () => {
    const seq = new RouteRefreshSequencer();
    const state: Record<string, EtaEntryState> = {};
    const oneToken = seq.begin('route-1');
    state['route-1'] = hasLastGoodEta(state['route-1']) ? state['route-1'] : 'loading';

    const allToken = seq.begin('route-1');
    // refreshAll 保留已有 loading 状态，不会另起卡死状态
    state['route-1'] = state['route-1'] === undefined || state['route-1'] === 'loading'
      ? 'loading'
      : state['route-1'];

    // refreshOne 较晚返回（旧 token）→ 必须忽略
    if (seq.isCurrent('route-1', oneToken)) {
      state['route-1'] = mergeEtaResultWithFallback(
        state['route-1'],
        failureResult('timeout'),
      );
    }
    // refreshAll 返回（最新 token）→ 正常写入
    if (seq.isCurrent('route-1', allToken)) {
      state['route-1'] = mergeEtaResultWithFallback(state['route-1'], okResult());
    }
    expect(state['route-1']).not.toBe('loading');
    expect(hasLastGoodEta(state['route-1'])).toBe(true);
  });

  it('refreshAll 先发、refreshOne 后发：旧全局回包被忽略，refreshOne 写入且不遗留 loading', () => {
    const seq = new RouteRefreshSequencer();
    const state: Record<string, EtaEntryState> = {};
    const allToken = seq.begin('route-1');
    state['route-1'] = 'loading';

    const oneToken = seq.begin('route-1');
    // 已有 loading 时保留 loading，真实页面由最新请求负责收尾
    if (seq.isCurrent('route-1', allToken)) {
      state['route-1'] = okResult(FETCHED_AT - 60_000);
    }
    if (seq.isCurrent('route-1', oneToken)) {
      state['route-1'] = mergeEtaResultWithFallback(state['route-1'], okResult(FETCHED_AT));
    }
    expect(state['route-1']).not.toBe('loading');
    expect(hasLastGoodEta(state['route-1'])).toBe(true);
  });

  it('已有 last-good 时弱网失败：回退 stale 且保留旧时间，不显示 loading 或失败态', () => {
    const seq = new RouteRefreshSequencer();
    const initial = okResult();
    const token = seq.begin('route-1');
    let state: EtaEntryState = initial;
    state = hasLastGoodEta(state) ? state : 'loading';
    if (seq.isCurrent('route-1', token)) {
      state = mergeEtaResultWithFallback(state, failureResult('timeout'));
    }
    expect(state).not.toBe('loading');
    expect(state).not.toBe(initial);
    expect(state !== 'loading' && state !== undefined && state.status).toBe('stale');
    if (state !== undefined && state !== 'loading') {
      expect(state.fetchedAt).toBe(initial.fetchedAt);
    }
  });
});