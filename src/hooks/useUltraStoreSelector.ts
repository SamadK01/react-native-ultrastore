/**
 * useUltraStoreSelector Hook (v4.0)
 * Tear-free partial state subscription with stable inline selector support & custom equality
 */

import { useCallback, useRef, useSyncExternalStore } from 'react';
import { getStore } from '../store';
import type { EqualityFn, Selector } from '../types';
import type { StorageEngine } from '../storage';

/**
 * Subscribe to a selected slice of store state.
 * Inline selectors never trigger re-subscriptions, and passing `shallowEqual`
 * avoids re-renders when returning derived objects or arrays.
 */
export function useUltraStoreSelector<T, R>(
  key: string,
  selector: Selector<T, R>,
  initialValue: T,
  storage?: StorageEngine,
  equalityFn: EqualityFn<R> = Object.is
): R {
  const store = getStore(key, initialValue, storage);

  const selectorRef = useRef(selector);
  selectorRef.current = selector;

  const equalityRef = useRef(equalityFn);
  equalityRef.current = equalityFn;

  const cacheRef = useRef<{
    hasValue: boolean;
    store: typeof store;
    selector: Selector<T, R>;
    rawValue: T;
    selected: R;
  }>({
    hasValue: false,
    store,
    selector,
    rawValue: undefined as unknown as T,
    selected: undefined as unknown as R,
  });

  const subscribe = useCallback(
    (onStoreChange: () => void) => store.subscribe(onStoreChange),
    [store]
  );

  const getSnapshot = useCallback((): R => {
    const rawValue = store.getValue();
    const cache = cacheRef.current;

    if (
      cache.hasValue &&
      cache.store === store &&
      cache.selector === selectorRef.current &&
      Object.is(cache.rawValue, rawValue)
    ) {
      return cache.selected;
    }

    const nextSelected = selectorRef.current(rawValue);
    if (
      cache.hasValue &&
      cache.store === store &&
      equalityRef.current(cache.selected, nextSelected)
    ) {
      cache.selector = selectorRef.current;
      cache.rawValue = rawValue;
      return cache.selected;
    }

    cache.hasValue = true;
    cache.store = store;
    cache.selector = selectorRef.current;
    cache.rawValue = rawValue;
    cache.selected = nextSelected;
    return nextSelected;
  }, [store]);

  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
