/**
 * useUltraStore Hook (v4.0)
 * Tear-free React 18/19 persisted state powered by useSyncExternalStore
 */

import { useCallback, useSyncExternalStore } from 'react';
import { getStore } from '../store';
import type { SetOptions, SetStateAction } from '../types';
import type { StorageEngine } from '../storage';

/**
 * Main hook for UltraStore.
 * Combines synchronous reactive state with automatic persistence.
 */
export function useUltraStore<T>(
  key: string,
  initialValue: T,
  storage?: StorageEngine
): [
  T,
  (action: SetStateAction<T>, options?: SetOptions) => void | Promise<void>,
] {
  const store = getStore(key, initialValue, storage);

  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(onStoreChange),
    [store]
  );

  const getSnapshot = useCallback(() => store.getValue(), [store]);

  const value = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  const setStoreValue = useCallback(
    (action: SetStateAction<T>, options?: SetOptions) =>
      store.setValue(action, options),
    [store]
  );

  return [value, setStoreValue];
}
