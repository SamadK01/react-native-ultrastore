/**
 * useUltraStoreValue Hook (v4.0)
 * Read-only tear-free hook for accessing store value
 */

import { useCallback, useSyncExternalStore } from 'react';
import { getStore } from '../store';
import type { StorageEngine } from '../storage';

/**
 * Read-only hook to subscribe to a store value without mutating disk on read.
 */
export function useUltraStoreValue<T>(
  key: string,
  initialValue: T,
  storage?: StorageEngine
): T {
  const store = getStore(key, initialValue, storage);

  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(onStoreChange),
    [store]
  );

  const getSnapshot = useCallback(() => store.getValue(), [store]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
