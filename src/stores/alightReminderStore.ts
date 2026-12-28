import { create } from 'zustand';
import {
  cancelNativeAlightReminder,
  getNativeActiveAlightReminder,
  isNativeAlightReminderAvailable,
  type NativeActiveAlightReminder,
} from '../utils/nativeAlarm';

interface AlightReminderState {
  active: NativeActiveAlightReminder | null;
  loaded: boolean;
  busy: boolean;
  refresh: () => Promise<void>;
  setActive: (active: NativeActiveAlightReminder | null) => void;
  cancel: () => Promise<void>;
}

/**
 * 全局唯一下车提醒状态：RouteDetailSheet 与顶部状态条共享。
 * 非 Native / 插件缺失时静默清空，不发起任何原生调用。
 */
export const useAlightReminderStore = create<AlightReminderState>((set) => ({
  active: null,
  loaded: false,
  busy: false,
  refresh: async () => {
    if (!isNativeAlightReminderAvailable()) {
      set({ active: null, loaded: true });
      return;
    }
    try {
      const active = await getNativeActiveAlightReminder();
      set({ active, loaded: true });
    } catch {
      set({ loaded: true });
    }
  },
  setActive: (active) => set({ active, loaded: true }),
  cancel: async () => {
    if (!isNativeAlightReminderAvailable()) {
      set({ active: null, busy: false });
      return;
    }
    set({ busy: true });
    try {
      await cancelNativeAlightReminder();
      set({ active: null, busy: false, loaded: true });
    } catch (error) {
      set({ busy: false });
      throw error;
    }
  },
}));