/**
 * useHydrated Hook (v4.0)
 * Reactive hydration status for Expo Go / AsyncStorage fallback (always true synchronously on MMKV & Web)
 */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { defaultStorage, type StorageEngine } from '../storage';

export interface UseHydratedOptions {
  /** Automatically trigger storage.hydrate() on mount when using async fallback. Default: true */
  autoHydrate?: boolean;
}

/**
 * Returns `true` once persisted storage is ready to read.
 * On native MMKV and Web, returns `true` synchronously on the very first render.
 * On Expo Go (AsyncStorage fallback), triggers hydration automatically and re-renders once ready.
 */
export function useHydrated(
  storage: StorageEngine = defaultStorage,
  options: UseHydratedOptions = {}
): boolean {
  const { autoHydrate = true } = options;

  const subscribe = useCallback(
    (onStoreChange: () => void) => storage.onHydrate(onStoreChange),
    [storage]
  );

  const getSnapshot = useCallback(() => storage.getIsHydrated(), [storage]);

  const hydrated = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  useEffect(() => {
    if (autoHydrate && !storage.getIsHydrated()) {
      storage.hydrate();
    }
  }, [storage, autoHydrate]);

  return hydrated;
}
