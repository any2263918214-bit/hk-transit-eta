import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { OPERATOR_CODES, type FavoriteItem, type LocalizedText } from '../types/transit';
import { createSafePersistStorage, isPlainRecord } from './storage';

const VALID_OPERATORS: readonly string[] = OPERATOR_CODES;
const VALID_MODES: readonly string[] = ['bus', 'minibus', 'mtr', 'lrt'];
const VALID_BOUNDS: readonly string[] = ['O', 'I', 'CIRCULAR', 'UP', 'DOWN', 'UNKNOWN'];

export const MAX_FAVORITES_IMPORT_BYTES = 512_000;
export const MAX_FAVORITES_IMPORT_ITEMS = 500;
export const MAX_FAVORITE_LABEL_LENGTH = 24;

function isLocalizedText(value: unknown): value is LocalizedText {
  if (!isPlainRecord(value)) return false;
  return (['zhHant', 'zhHans', 'en'] as const).every(
    (key) => typeof value[key] === 'string' && value[key].trim().length > 0,
  );
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** 严格校验单个收藏项（导出/导入与本地脏数据清洗共用） */
export function isValidFavoriteItem(value: unknown): value is FavoriteItem {
  if (!isPlainRecord(value)) return false;
  if (!isNonEmptyString(value.id)) return false;
  if (typeof value.createdAt !== 'number' || !Number.isFinite(value.createdAt)) return false;
  if (value.label !== undefined) {
    if (typeof value.label !== 'string' || value.label.length > MAX_FAVORITE_LABEL_LENGTH) {
      return false;
    }
  }
  if (!VALID_OPERATORS.includes(String(value.operator))) return false;
  if (!VALID_MODES.includes(String(value.mode))) return false;
  if (!isNonEmptyString(value.stopId)) return false;
  if (!isLocalizedText(value.stopName)) return false;
  if (value.kind === 'stop') return true;
  if (value.kind !== 'route_stop') return false;
  if (!isNonEmptyString(value.routeId)) return false;
  if (!isNonEmptyString(value.routeNumber)) return false;
  if (value.serviceType !== undefined && typeof value.serviceType !== 'string') return false;
  if (!VALID_BOUNDS.includes(String(value.bound))) return false;
  if (!isLocalizedText(value.dest)) return false;
  return true;
}

/** 清洗本地持久化/任意来源的收藏列表：丢弃非法项并按 id 去重 */
export function sanitizeFavorites(value: unknown): FavoriteItem[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: FavoriteItem[] = [];
  for (const entry of value) {
    if (!isValidFavoriteItem(entry) || seen.has(entry.id)) continue;
    seen.add(entry.id);
    result.push(entry);
  }
  return result;
}

export type FavoritesImportResult =
  | { ok: true; imported: number }
  | { ok: false; error: string };

function extractImportItems(parsed: unknown): unknown[] | null {
  if (Array.isArray(parsed)) return parsed;
  if (isPlainRecord(parsed) && Array.isArray(parsed.items)) return parsed.items;
  return null;
}

export interface FavoritesState {
  favorites: FavoriteItem[];
  addFavorite: (item: FavoriteItem) => void;
  removeFavorite: (id: string) => void;
  /** 撤销移除时按原位置恢复收藏 */
  restoreFavorite: (item: FavoriteItem, index: number) => void;
  isFavorite: (id: string) => boolean;
  updateLabel: (id: string, label: string) => void;
  moveFavorite: (fromIndex: number, toIndex: number) => void;
  /** 置顶到列表首位；已在首位或不存在时幂等 */
  pinFavorite: (id: string) => void;
  exportJson: () => string;
  importJson: (raw: string) => FavoritesImportResult;
}

export const FAVORITES_STORAGE_KEY = 'hk-transit-eta.favorites';

export const useFavoritesStore = create<FavoritesState>()(
  persist(
    (set, get) => ({
      favorites: [],
      addFavorite: (item) =>
        set((state) => {
          if (!isValidFavoriteItem(item)) return state;
          if (state.favorites.some((existing) => existing.id === item.id)) return state;
          return { favorites: [...state.favorites, item] };
        }),
      removeFavorite: (id) =>
        set((state) => ({ favorites: state.favorites.filter((item) => item.id !== id) })),
      restoreFavorite: (item, index) =>
        set((state) => {
          if (!isValidFavoriteItem(item)) return state;
          if (state.favorites.some((existing) => existing.id === item.id)) return state;
          const safeIndex = Math.min(Math.max(0, Math.floor(index)), state.favorites.length);
          const next = [...state.favorites];
          next.splice(safeIndex, 0, item);
          return { favorites: next };
        }),
      isFavorite: (id) => get().favorites.some((item) => item.id === id),
      updateLabel: (id, label) =>
        set((state) => ({
          favorites: state.favorites.map((item) => {
            if (item.id !== id) return item;
            const trimmed = label.trim().slice(0, MAX_FAVORITE_LABEL_LENGTH);
            if (!trimmed) {
              const next = { ...item };
              delete next.label;
              return next;
            }
            return { ...item, label: trimmed };
          }),
        })),
      moveFavorite: (fromIndex, toIndex) =>
        set((state) => {
          const length = state.favorites.length;
          if (
            fromIndex === toIndex ||
            fromIndex < 0 ||
            toIndex < 0 ||
            fromIndex >= length ||
            toIndex >= length
          ) {
            return state;
          }
          const next = state.favorites.slice();
          const [moved] = next.splice(fromIndex, 1);
          if (!moved) return state;
          next.splice(toIndex, 0, moved);
          return { favorites: next };
        }),
      pinFavorite: (id) =>
        set((state) => {
          const index = state.favorites.findIndex((item) => item.id === id);
          if (index <= 0) return state;
          const next = state.favorites.slice();
          const [moved] = next.splice(index, 1);
          if (!moved) return state;
          next.unshift(moved);
          return { favorites: next };
        }),
      exportJson: () =>
        JSON.stringify(
          { version: 1, exportedAt: new Date().toISOString(), items: get().favorites },
          null,
          2,
        ),
      importJson: (raw) => {
        if (raw.length > MAX_FAVORITES_IMPORT_BYTES) {
          return { ok: false, error: 'TOO_LARGE' };
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(raw);
        } catch {
          return { ok: false, error: 'INVALID_JSON' };
        }
        const items = extractImportItems(parsed);
        if (!items) return { ok: false, error: 'INVALID_FORMAT' };
        if (items.length > MAX_FAVORITES_IMPORT_ITEMS) {
          return { ok: false, error: 'TOO_MANY_ITEMS' };
        }

        const seen = new Set<string>();
        const incoming: FavoriteItem[] = [];
        for (const entry of items) {
          if (!isValidFavoriteItem(entry)) return { ok: false, error: 'INVALID_ITEM' };
          if (seen.has(entry.id)) continue;
          seen.add(entry.id);
          incoming.push(entry);
        }

        const existing = get().favorites;
        const existingIds = new Set(existing.map((item) => item.id));
        const added = incoming.filter((item) => !existingIds.has(item.id));
        if (added.length > 0) set({ favorites: [...existing, ...added] });
        return { ok: true, imported: added.length };
      },
    }),
    {
      name: FAVORITES_STORAGE_KEY,
      version: 1,
      storage: createSafePersistStorage<FavoritesState>(),
      merge: (persistedState, currentState) => {
        const persisted = isPlainRecord(persistedState) ? persistedState : {};
        return { ...currentState, favorites: sanitizeFavorites(persisted.favorites) };
      },
    },
  ),
);
