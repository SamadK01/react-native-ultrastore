/**
 * Zustand Persistence Adapter for UltraStore (v4.0)
 * Zero double-JSON serialization: stores raw strings on the scalar fast-path
 * while remaining 100% backward-compatible with v3 object payloads.
 */

import { StorageEngine, defaultStorage } from './storage';
import type { SetOptions } from './types';

export interface UltraZustandStorage {
  getItem(name: string): string | null;
  setItem(name: string, value: string): void;
  removeItem(name: string): void;
}

/**
 * Creates a Zustand `StateStorage`-compatible synchronous adapter backed by UltraStore.
 *
 * @example
 * ```ts
 * import { create } from 'zustand';
 * import { persist, createJSONStorage } from 'zustand/middleware';
 * import { createUltraZustandStorage } from 'react-native-ultrastore/zustand';
 *
 * const useAppStore = create(
 *   persist(
 *     (set) => ({ count: 0, inc: () => set((s) => ({ count: s.count + 1 })) }),
 *     { name: 'app-store', storage: createJSONStorage(() => createUltraZustandStorage()) }
 *   )
 * );
 * ```
 */
export const createUltraZustandStorage = (
  storage: StorageEngine = defaultStorage,
  options?: SetOptions
): UltraZustandStorage => ({
  getItem: (name: string): string | null => {
    const value = storage.get<unknown>(name);
    if (value === undefined) {
      return null;
    }
    // Fast path: v4 stores raw string directly without extra JSON parse/stringify
    return typeof value === 'string' ? value : JSON.stringify(value);
  },
  setItem: (name: string, value: string): void => {
    storage.set(name, value, options);
  },
  removeItem: (name: string): void => {
    storage.delete(name);
  },
});
