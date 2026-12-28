/**
 * useUltraStoreSetter Hook (v4.0)
 * Write-only hook for updating store value without subscribing to re-renders
 */

import { useCallback } from 'react';
import { getStore } from '../store';
import type { SetOptions, SetStateAction } from '../types';
import type { StorageEngine } from '../storage';

/**
 * Write-only hook to update a store value. Prevents unnecessary re-renders.
 */
export function useUltraStoreSetter<T>(
  key: string,
  initialValue: T,
  storage?: StorageEngine
): (action: SetStateAction<T>, options?: SetOptions) => void | Promise<void> {
  const store = getStore(key, initialValue, storage);

  return useCallback(
    (action: SetStateAction<T>, options?: SetOptions) =>
      store.setValue(action, options),
    [store]
  );
}
