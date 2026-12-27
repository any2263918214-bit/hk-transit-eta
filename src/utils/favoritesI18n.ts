import type { Locale } from '../types/transit';

interface FavoriteSwipeCopy {
  pin: string;
  pinned: string;
  alreadyPinned: string;
  pinAria: string;
  alreadyPinnedAria: string;
  delete: string;
  deleteAria: string;
}

const FAVORITE_SWIPE_COPY: Record<Locale, FavoriteSwipeCopy> = {
  'zh-HK': {
    pin: '置頂',
    pinned: '已置頂',
    alreadyPinned: '已在頂部',
    pinAria: '置頂 {name}',
    alreadyPinnedAria: '{name} 已在頂部',
    delete: '刪除',
    deleteAria: '刪除 {name}',
  },
  'zh-CN': {
    pin: '置顶',
    pinned: '已置顶',
    alreadyPinned: '已在顶部',
    pinAria: '置顶 {name}',
    alreadyPinnedAria: '{name} 已在顶部',
    delete: '删除',
    deleteAria: '删除 {name}',
  },
  en: {
    pin: 'Pin',
    pinned: 'Pinned to top',
    alreadyPinned: 'At top',
    pinAria: 'Pin {name} to top',
    alreadyPinnedAria: '{name} is already at top',
    delete: 'Delete',
    deleteAria: 'Delete {name}',
  },
};

export function favoriteSwipeCopy(locale: Locale): FavoriteSwipeCopy {
  return FAVORITE_SWIPE_COPY[locale];
}
