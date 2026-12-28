/**
 * useUltraQuery (v4.0)
 * Persistent, deduplicated, cross-component synced data fetching backed by UltraStore
 */

import { useState, useEffect, useCallback, useRef } from 'react';
import { defaultStorage, type StorageEngine } from '../storage';
import {
  executeDeduplicatedQuery,
  getCachedQueryEntry,
  invalidateQueries,
  isCachedQueryEntry,
  normalizeDuration,
  setQueryData,
  subscribeQueryInvalidation,
  toQueryCacheKey,
  type QueryFetcher,
} from './queryClient';

export type QueryStatus = 'idle' | 'loading' | 'success' | 'error';

export interface UltraQueryOptions<T, R = T> {
  /** Time in ms before cached data is considered stale. Default: 5 minutes */
  staleTime?: number;
  /** Time in ms before persisted cache expires on read. Default: 10 minutes */
  cacheTime?: number;
  /** Refetch when component mounts even if cache is fresh. Default: false */
  refetchOnMount?: boolean;
  /** Refetch when app returns to foreground (AppState 'active' / Web visibilitychange). Default: false */
  refetchOnAppFocus?: boolean;
  /** Automatic polling interval in ms (disabled when omitted or <= 0) */
  refetchInterval?: number;
  /** Number of retries on failure (`true` = 3 retries). Default: 0 */
  retry?: number | boolean;
  /** Custom retry delay in ms or backoff function */
  retryDelay?: number | ((attempt: number) => number);
  /** Fallback data shown while loading when no persisted cache exists */
  placeholderData?: T;
  /** Transform cached/fetched data before returning */
  select?: (data: T) => R;
  /** Called when fetch succeeds */
  onSuccess?: (data: T) => void;
  /** Called when fetch fails */
  onError?: (error: Error) => void;
  /** Custom storage instance */
  storage?: StorageEngine;
  /** Enable or pause automatic fetching. Default: true */
  enabled?: boolean;
}

export interface UltraQueryResult<T> {
  data: T | undefined;
  error: Error | undefined;
  status: QueryStatus;
  isLoading: boolean;
  isError: boolean;
  isSuccess: boolean;
  isFetching: boolean;
  isStale: boolean;
  dataUpdatedAt: number | undefined;
  refetch: () => Promise<void>;
  invalidate: () => void;
  setData: (updater: T | ((prev: T | undefined) => T)) => void;
}

function subscribeAppFocus(callback: () => void): () => void {
  const cleanups: Array<() => void> = [];

  try {
    const rn = require('react-native');
    if (rn?.AppState && typeof rn.AppState.addEventListener === 'function') {
      const sub = rn.AppState.addEventListener('change', (state: string) => {
        if (state === 'active') {
          callback();
        }
      });
      if (sub && typeof sub.remove === 'function') {
        cleanups.push(() => sub.remove());
      }
    }
  } catch {
    // Not in React Native
  }

  const g = globalThis as Record<string, any>;
  if (
    typeof g.document !== 'undefined' &&
    typeof g.document.addEventListener === 'function'
  ) {
    const onVis = () => {
      if (g.document.visibilityState === 'visible') {
        callback();
      }
    };
    g.document.addEventListener('visibilitychange', onVis);
    cleanups.push(() =>
      g.document.removeEventListener('visibilitychange', onVis)
    );
  }

  return () => {
    cleanups.forEach((fn) => fn());
  };
}

/**
 * Persistent async data fetching hook backed by UltraStore (MMKV / Web / AsyncStorage).
 * Survives app restarts, deduplicates concurrent requests across components, and syncs live.
 */
export function useUltraQuery<T, R = T>(
  queryKey: string,
  fetcher: QueryFetcher<T>,
  options: UltraQueryOptions<T, R> = {}
): UltraQueryResult<R> {
  const {
    staleTime: staleTimeOption = 5 * 60 * 1000,
    cacheTime: cacheTimeOption = 10 * 60 * 1000,
    refetchOnMount = false,
    refetchOnAppFocus = false,
    refetchInterval,
    retry = 0,
    retryDelay,
    placeholderData,
    select,
    onSuccess,
    onError,
    storage = defaultStorage,
    enabled = true,
  } = options;

  const staleTime = normalizeDuration(staleTimeOption, 5 * 60 * 1000);
  const cacheTime = normalizeDuration(cacheTimeOption, 10 * 60 * 1000);
  const cacheKey = toQueryCacheKey(queryKey);

  const readEntry = useCallback(
    () => getCachedQueryEntry<T>(queryKey, storage, cacheTime),
    [queryKey, storage, cacheTime]
  );

  const initialEntry = readEntry();

  const [rawData, setRawData] = useState<T | undefined>(
    () => initialEntry?.data
  );
  const [dataUpdatedAt, setDataUpdatedAt] = useState<number | undefined>(
    () => initialEntry?.fetchedAt
  );
  const [error, setError] = useState<Error | undefined>(undefined);
  const [status, setStatus] = useState<QueryStatus>(() =>
    initialEntry ? 'success' : 'idle'
  );
  const [isFetching, setIsFetching] = useState(false);
  const [isStale, setIsStale] = useState<boolean>(() =>
    initialEntry ? Date.now() - initialEntry.fetchedAt > staleTime : true
  );

  // Track key/storage transitions via state (React 18/19 StrictMode safe)
  // so switching queryKey NEVER flashes stale data from the previous key
  const [trackedIdentity, setTrackedIdentity] = useState({ queryKey, storage });
  if (
    trackedIdentity.queryKey !== queryKey ||
    trackedIdentity.storage !== storage
  ) {
    setTrackedIdentity({ queryKey, storage });
    const nextEntry = readEntry();
    setRawData(nextEntry?.data);
    setDataUpdatedAt(nextEntry?.fetchedAt);
    setError(undefined);
    setStatus(nextEntry ? 'success' : 'idle');
    setIsFetching(false);
    setIsStale(nextEntry ? Date.now() - nextEntry.fetchedAt > staleTime : true);
  }

  const isMountedRef = useRef(true);
  const requestGenRef = useRef(0);
  const activeReleaseRef = useRef<(() => void) | null>(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const statusRef = useRef(status);
  statusRef.current = status;

  const execute = useCallback(
    async (forceFresh = false) => {
      if (!enabled && !forceFresh) {
        return;
      }

      if (activeReleaseRef.current) {
        activeReleaseRef.current();
        activeReleaseRef.current = null;
      }

      const requestId = ++requestGenRef.current;
      setIsFetching(true);
      if (statusRef.current === 'idle') {
        setStatus('loading');
      }

      const { promise, release } = executeDeduplicatedQuery<T>(
        queryKey,
        (ctx) => fetcherRef.current(ctx),
        {
          storage,
          cacheTime,
          retry,
          retryDelay,
          dedupe: !forceFresh,
        }
      );
      activeReleaseRef.current = release;

      try {
        const result = await promise;
        if (!isMountedRef.current || requestId !== requestGenRef.current) {
          return;
        }
        setRawData(result);
        setDataUpdatedAt(Date.now());
        setError(undefined);
        setStatus('success');
        setIsStale(false);
        onSuccessRef.current?.(result);
      } catch (err) {
        if (!isMountedRef.current || requestId !== requestGenRef.current) {
          return;
        }
        const normalizedError =
          err instanceof Error ? err : new Error(String(err));
        setError(normalizedError);
        setStatus('error');
        onErrorRef.current?.(normalizedError);
      } finally {
        if (activeReleaseRef.current === release) {
          activeReleaseRef.current = null;
        }
        if (isMountedRef.current && requestId === requestGenRef.current) {
          setIsFetching(false);
        }
      }
    },
    [enabled, queryKey, storage, cacheTime, retry, retryDelay]
  );

  const refetch = useCallback(() => execute(true), [execute]);

  const invalidate = useCallback(() => {
    invalidateQueries(queryKey, storage);
  }, [queryKey, storage]);

  const setData = useCallback(
    (updater: R | ((prev: R | undefined) => R)) => {
      setQueryData(queryKey, updater as any, storage, cacheTime);
    },
    [queryKey, storage, cacheTime]
  );

  // Sync cross-component cache updates & invalidations
  useEffect(() => {
    isMountedRef.current = true;

    const unsubStorage = storage.onChange<unknown>(cacheKey, (nextRaw) => {
      if (!isMountedRef.current) {
        return;
      }
      if (isCachedQueryEntry<T>(nextRaw)) {
        setRawData(nextRaw.data);
        setDataUpdatedAt(nextRaw.fetchedAt);
        setStatus('success');
        setError(undefined);
        setIsStale(Date.now() - nextRaw.fetchedAt > staleTime);
      } else if (nextRaw === undefined) {
        setIsStale(true);
      }
    });

    const unsubInvalidate = subscribeQueryInvalidation(
      queryKey,
      storage,
      () => {
        if (!isMountedRef.current) {
          return;
        }
        setIsStale(true);
        if (enabled) {
          execute(false);
        }
      }
    );

    if (enabled) {
      const entry = readEntry();
      const stale = !entry || Date.now() - entry.fetchedAt > staleTime;
      if (!entry || stale || refetchOnMount) {
        execute(false);
      }
    }

    return () => {
      isMountedRef.current = false;
      requestGenRef.current += 1;
      if (activeReleaseRef.current) {
        activeReleaseRef.current();
        activeReleaseRef.current = null;
      }
      unsubStorage();
      unsubInvalidate();
    };
  }, [
    queryKey,
    cacheKey,
    storage,
    enabled,
    staleTime,
    refetchOnMount,
    readEntry,
    execute,
  ]);

  // Refetch when app returns to foreground
  useEffect(() => {
    if (!enabled || !refetchOnAppFocus) {
      return;
    }
    return subscribeAppFocus(() => {
      const entry = readEntry();
      if (!entry || Date.now() - entry.fetchedAt > staleTime) {
        execute(false);
      }
    });
  }, [enabled, refetchOnAppFocus, readEntry, staleTime, execute]);

  // Optional polling interval
  useEffect(() => {
    if (
      !enabled ||
      refetchInterval === undefined ||
      !Number.isFinite(refetchInterval) ||
      refetchInterval <= 0
    ) {
      return;
    }
    const timer = setInterval(() => {
      execute(false);
    }, refetchInterval);
    return () => clearInterval(timer);
  }, [enabled, refetchInterval, execute]);

  const effectiveRaw = rawData !== undefined ? rawData : placeholderData;
  const selectedData =
    effectiveRaw !== undefined && select
      ? select(effectiveRaw)
      : (effectiveRaw as unknown as R | undefined);

  return {
    data: selectedData,
    error,
    status,
    isLoading: status === 'loading',
    isError: status === 'error',
    isSuccess: status === 'success',
    isFetching,
    isStale,
    dataUpdatedAt,
    refetch,
    invalidate,
    setData,
  };
}
