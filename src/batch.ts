/**
 * Batch Update API for UltraStore (v4.0)
 */

import { useCallback } from 'react';
import { defaultStorage, StorageEngine } from './storage';
import type { SetOptions } from './types';

/**
 * Update multiple keys in storage at once before emitting one React-batched notification.
 */
export function batchSet(
  updates: Record<string, any>,
  storage: StorageEngine = defaultStorage,
  options?: SetOptions
): void {
  storage.setMany(updates, options);
}

/**
 * Hook to update multiple store keys at once.
 */
export function useBatchUpdate(storage?: StorageEngine) {
  return useCallback(
    (updates: Record<string, any>, options?: SetOptions) => {
      batchSet(updates, storage, options);
    },
    [storage]
  );
}
