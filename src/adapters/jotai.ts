/**
 * Jotai `atomWithStorage` Synchronous Adapter for UltraStore (v4.0)
 */

import { defaultStorage, type StorageEngine } from '../storage';
import type { SetOptions } from '../types';

export interface UltraJotaiStorage<T = any> {
  getItem(key: string, initialValue: T): T;
  setItem(key: string, newValue: T): void;
  removeItem(key: string): void;
  subscribe(
    key: string,
    callback: (value: T) => void,
    initialValue: T
  ): () => void;
}

/**
 * Drop-in synchronous storage for Jotai's `atomWithStorage` with live cross-subscriber sync.
 *
 * @example
 * ```ts
 * import { atomWithStorage } from 'jotai/utils';
 * import { createUltraJotaiStorage } from 'react-native-ultrastore/jotai';
 *
 * const themeAtom = atomWithStorage('theme', 'dark', createUltraJotaiStorage());
 * ```
 */
export function createUltraJotaiStorage<T = any>(
  storage: StorageEngine = defaultStorage,
  options?: SetOptions
): UltraJotaiStorage<T> {
  return {
    getItem: (key: string, initialValue: T): T => {
      const value = storage.get<T>(key);
      return value !== undefined ? value : initialValue;
    },
    setItem: (key: string, newValue: T): void => {
      storage.set(key, newValue, options);
    },
    removeItem: (key: string): void => {
      storage.delete(key);
    },
    subscribe: (
      key: string,
      callback: (value: T) => void,
      initialValue: T
    ): (() => void) => {
      return storage.onChange<T>(key, (next) => {
        callback(next !== undefined ? next : initialValue);
      });
    },
  };
}
