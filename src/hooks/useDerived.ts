/**
 * useDerived Hook (v4.0)
 * Computes tear-free derived state across multiple storage keys with batch deduplication
 * and input-level memoization so React 18/19 snapshot checks never re-run compute unnecessarily.
 */

import { useCallback, useRef, useSyncExternalStore } from 'react';
import { defaultStorage, type StorageEngine } from '../storage';
import type { EqualityFn } from '../types';

const shallowArrayEqual = (a: readonly any[], b: readonly any[]): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i += 1) {
    if (!Object.is(a[i], b[i])) {
      return false;
    }
  }
  return true;
};

/**
 * Computes a derived state from multiple storage keys.
 * Batched writes trigger a single recomputation, and custom `storage` / `equalityFn` are supported.
 */
export function useDerived<T extends any[], R>(
  keys: string[],
  compute: (...args: T) => R,
  storage: StorageEngine = defaultStorage,
  equalityFn: EqualityFn<R> = Object.is
): R {
  const keysSignature = keys.join('\0');

  const keysRef = useRef(keys);
  keysRef.current = keys;

  const computeRef = useRef(compute);
  computeRef.current = compute;

  const equalityRef = useRef(equalityFn);
  equalityRef.current = equalityFn;

  const cacheRef = useRef<{
    hasValue: boolean;
    storage: StorageEngine;
    keysSignature: string;
    compute: (...args: T) => R;
    rawValues: any[];
    value: R;
  }>({
    hasValue: false,
    storage,
    keysSignature,
    compute,
    rawValues: [],
    value: undefined as unknown as R,
  });

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const currentKeys = keysRef.current;
      const keySet = new Set(currentKeys);

      const unsubBatch = storage.onBatchChange((updates) => {
        for (const key of keySet) {
          if (updates.has(key)) {
            onStoreChange();
            return;
          }
        }
      });

      const unsubKeys = currentKeys.map((key) =>
        storage.onChange(key, () => {
          if (!storage.isBatchNotificationInProgress()) {
            onStoreChange();
          }
        })
      );

      return () => {
        unsubBatch();
        unsubKeys.forEach((unsub) => unsub());
      };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [storage, keysSignature]
  );

  const getSnapshot = useCallback((): R => {
    const rawValues = keysRef.current.map((k) => storage.get(k)) as T;
    const cache = cacheRef.current;

    // Input-level memoization: avoid re-running compute when inputs & compute fn are unchanged
    if (
      cache.hasValue &&
      cache.storage === storage &&
      cache.keysSignature === keysSignature &&
      cache.compute === computeRef.current &&
      shallowArrayEqual(cache.rawValues, rawValues)
    ) {
      return cache.value;
    }

    const nextValue = computeRef.current(...rawValues);
    if (
      cache.hasValue &&
      cache.storage === storage &&
      cache.keysSignature === keysSignature &&
      equalityRef.current(cache.value, nextValue)
    ) {
      cache.compute = computeRef.current;
      cache.rawValues = rawValues;
      return cache.value;
    }

    cache.hasValue = true;
    cache.storage = storage;
    cache.keysSignature = keysSignature;
    cache.compute = computeRef.current;
    cache.rawValues = rawValues;
    cache.value = nextValue;
    return nextValue;
  }, [storage, keysSignature]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
