import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { LocalizedText } from '../types/transit';
import { matchesModeFilter, type UiModeFilter } from '../utils/modeFilter';
import type { SearchIndex, SearchIndexRoute, SearchIndexStop } from './loader';
import { compareRouteNumbers, searchTransitIndex } from './query';

describe('Perf-Pack 1 search-index 预计算等价性', () => {
  it('真实全量 search-index 上优化前后结果、排序与 totalMatches 完全等价', () => {
    const indexPath = resolve(process.cwd(), 'public/data/search-index.json');
    const actualIndex = JSON.parse(readFileSync(indexPath, 'utf8')) as SearchIndex;
    const localized = (value: LocalizedText): string[] => [
      value.zhHant.toLowerCase(),
      value.zhHans.toLowerCase(),
      value.en.toLowerCase(),
    ];
    const baselineSearch = (
      source: SearchIndex,
      query: string,
      modeFilter: UiModeFilter,
      limit: number,
    ) => {
      const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ');
      const compact = query.trim().toLowerCase().replace(/\s+/g, '');
      if (!normalized) return { routes: [], stops: [], totalMatches: 0 };
      const routeMatches: Array<{ route: SearchIndexRoute; rank: number }> = [];
      for (const route of source.routes) {
        if (!matchesModeFilter(route.mode, modeFilter)) continue;
        const numberCompact = route.routeNumber.toLowerCase().replace(/\s+/g, '');
        let rank: number | null = null;
        if (numberCompact.length > 0) {
          if (numberCompact === compact) rank = 0;
          else if (numberCompact.startsWith(compact)) rank = 1;
          else if (numberCompact.includes(compact)) rank = 2;
        }
        if (rank === null) {
          const placeFields = [...localized(route.origin), ...localized(route.dest)];
          if (normalized.length > 0 && placeFields.some((field) => field.includes(normalized))) {
            rank = 4;
          }
        }
        if (rank !== null) routeMatches.push({ route, rank });
      }
      routeMatches.sort(
        (a, b) =>
          a.rank - b.rank ||
          compareRouteNumbers(a.route.routeNumber, b.route.routeNumber) ||
          a.route.id.localeCompare(b.route.id),
      );
      const stopMatches: Array<{ stop: SearchIndexStop; rank: number }> = [];
      for (const stop of source.stops) {
        if (!matchesModeFilter(stop.mode, modeFilter)) continue;
        const fields = localized(stop.name);
        let rank: number | null = null;
        if (normalized.length > 0) {
          if (fields.some((field) => field === normalized)) rank = 0;
          else if (fields.some((field) => field.startsWith(normalized))) rank = 1;
          else if (fields.some((field) => field.includes(normalized))) rank = 2;
        }
        if (rank !== null) stopMatches.push({ stop, rank });
      }
      stopMatches.sort(
        (a, b) =>
          a.rank - b.rank ||
          a.stop.name.zhHant.localeCompare(b.stop.name.zhHant) ||
          a.stop.id.localeCompare(b.stop.id),
      );
      return {
        routes: routeMatches.slice(0, limit).map((entry) => entry.route),
        stops: stopMatches.slice(0, limit).map((entry) => entry.stop),
        totalMatches: routeMatches.length + stopMatches.length,
      };
    };

    const queries = ['A', '1', '3', '荃灣', '站', 'CENTRAL'];
    const filters: UiModeFilter[] = ['all', 'bus', 'mtr', 'lrt'];
    for (const query of queries) {
      for (const filter of filters) {
        expect(searchTransitIndex(actualIndex, query, filter, 30)).toEqual(
          baselineSearch(actualIndex, query, filter, 30),
        );
      }
    }
  });
});
