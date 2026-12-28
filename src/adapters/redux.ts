/**
 * Redux Persist Adapter for UltraStore (v4.0)
 * Replaces AsyncStorage in redux-persist with synchronous MMKV / universal storage
 */

import { defaultStorage, type StorageEngine } from '../storage';
import type { SetOptions } from '../types';

export interface UltraReduxStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/**
 * Drop-in storage engine for `redux-persist`.
 *
 * @example
 * ```ts
 * import { persistReducer } from 'redux-persist';
 * import { createUltraReduxStorage } from 'react-native-ultrastore/redux';
 *
 * const persistConfig = { key: 'root', storage: createUltraReduxStorage() };
 * ```
 */
export function createUltraReduxStorage(
  storage: StorageEngine = defaultStorage,
  options?: SetOptions
): UltraReduxStorage {
  return {
    getItem: (key: string): Promise<string | null> => {
      const value = storage.get<unknown>(key);
      if (value === undefined) {
        return Promise.resolve(null);
      }
      return Promise.resolve(
        typeof value === 'string' ? value : JSON.stringify(value)
      );
    },
    setItem: (key: string, value: string): Promise<void> => {
      storage.set(key, value, options);
      return Promise.resolve();
    },
    removeItem: (key: string): Promise<void> => {
      storage.delete(key);
      return Promise.resolve();
    },
  };
}
