/**
 * UltraStore Shared Query Cache & Request Deduplication Engine (v4.0)
 */

import { defaultStorage, type StorageEngine } from '../storage';

export const QUERY_CACHE_PREFIX = '__ultraquery__';

export interface CachedQueryEntry<T = any> {
  data: T;
  fetchedAt: number;
  cacheTime?: number;
}

export interface QueryFetchContext {
  signal?: AbortSignal;
}

export type QueryFetcher<T> = (context?: QueryFetchContext) => Promise<T>;

export const toQueryCacheKey = (queryKey: string): string =>
  `${QUERY_CACHE_PREFIX}${queryKey}`;

export const isCachedQueryEntry = <T>(
  value: unknown
): value is CachedQueryEntry<T> =>
  typeof value === 'object' &&
  value !== null &&
  'data' in value &&
  'fetchedAt' in value &&
  typeof (value as CachedQueryEntry<T>).fetchedAt === 'number' &&
  Number.isFinite((value as CachedQueryEntry<T>).fetchedAt);

export const normalizeDuration = (value: number, fallback: number): number =>
  Number.isFinite(value) && value >= 0 ? value : fallback;

interface InFlightRecord<T = any> {
  promise: Promise<T>;
  controller?: AbortController;
  subscribers: number;
}

const inFlightRequests = new Map<string, InFlightRecord>();
const invalidationListeners = new Map<string, Set<() => void>>();

const toRegistryKey = (storage: StorageEngine, queryKey: string): string =>
  `${storage.getInstanceId()}:${queryKey}`;

/**
 * Read a cached query entry, automatically evicting if cacheTime expired.
 */
export function getCachedQueryEntry<T>(
  queryKey: string,
  storage: StorageEngine = defaultStorage,
  overrideCacheTime?: number
): CachedQueryEntry<T> | undefined {
  const cacheKey = toQueryCacheKey(queryKey);
  const raw = storage.get<unknown>(cacheKey);
  if (!isCachedQueryEntry<T>(raw)) {
    return undefined;
  }

  const effectiveCacheTime =
    overrideCacheTime !== undefined ? overrideCacheTime : raw.cacheTime;
  if (
    effectiveCacheTime !== undefined &&
    Number.isFinite(effectiveCacheTime) &&
    Date.now() - raw.fetchedAt > effectiveCacheTime
  ) {
    storage.delete(cacheKey);
    return undefined;
  }

  return raw;
}

/**
 * Read persisted query data synchronously from storage.
 */
export function getQueryData<T>(
  queryKey: string,
  storage: StorageEngine = defaultStorage
): T | undefined {
  return getCachedQueryEntry<T>(queryKey, storage)?.data;
}

/**
 * Update persisted query data synchronously and notify all mounted hooks for that key.
 */
export function setQueryData<T>(
  queryKey: string,
  updater: T | ((prev: T | undefined) => T),
  storage: StorageEngine = defaultStorage,
  cacheTime?: number
): T {
  const existing = getCachedQueryEntry<T>(queryKey, storage);
  const nextData =
    typeof updater === 'function'
      ? (updater as (prev: T | undefined) => T)(existing?.data)
      : updater;

  const entry: CachedQueryEntry<T> = {
    data: nextData,
    fetchedAt: Date.now(),
    cacheTime: cacheTime ?? existing?.cacheTime,
  };
  storage.set(toQueryCacheKey(queryKey), entry);
  return nextData;
}

/**
 * Subscribe to explicit invalidation events for a (storage, queryKey) pair.
 * @internal
 */
export function subscribeQueryInvalidation(
  queryKey: string,
  storage: StorageEngine,
  listener: () => void
): () => void {
  const regKey = toRegistryKey(storage, queryKey);
  let set = invalidationListeners.get(regKey);
  if (!set) {
    set = new Set();
    invalidationListeners.set(regKey, set);
  }
  set.add(listener);

  return () => {
    const current = invalidationListeners.get(regKey);
    if (current) {
      current.delete(listener);
      if (current.size === 0) {
        invalidationListeners.delete(regKey);
      }
    }
  };
}

/**
 * Invalidate one query key, all keys starting with a prefix, or all queries if omitted.
 * Active mounted `useUltraQuery` hooks matching the invalidated key(s) will mark stale and refetch.
 */
export function invalidateQueries(
  keyOrPrefix?: string,
  storage: StorageEngine = defaultStorage
): void {
  const instancePrefix = `${storage.getInstanceId()}:`;
  const storageKeys = storage.getAllKeys();

  for (let i = 0; i < storageKeys.length; i += 1) {
    const rawKey = storageKeys[i];
    if (!rawKey.startsWith(QUERY_CACHE_PREFIX)) {
      continue;
    }
    const queryKey = rawKey.slice(QUERY_CACHE_PREFIX.length);
    if (
      keyOrPrefix === undefined ||
      queryKey === keyOrPrefix ||
      queryKey.startsWith(keyOrPrefix)
    ) {
      storage.delete(rawKey);
    }
  }

  invalidationListeners.forEach((listeners, regKey) => {
    if (!regKey.startsWith(instancePrefix)) {
      return;
    }
    const queryKey = regKey.slice(instancePrefix.length);
    if (
      keyOrPrefix === undefined ||
      queryKey === keyOrPrefix ||
      queryKey.startsWith(keyOrPrefix)
    ) {
      listeners.forEach((fn) => {
        try {
          fn();
        } catch (err) {
          console.error(
            '[UltraStore] Error in query invalidation listener:',
            err
          );
        }
      });
    }
  });
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Aborted'));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('Aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort, { once: true });
  });
}

export interface ExecuteQueryOptions {
  storage?: StorageEngine;
  cacheTime?: number;
  retry?: number | boolean;
  retryDelay?: number | ((attempt: number) => number);
  dedupe?: boolean;
}

/**
 * Execute or join a deduplicated in-flight fetch for (storage, queryKey).
 * Returns `{ promise, release }` so callers can detach/abort cleanly on unmount.
 * @internal
 */
export function executeDeduplicatedQuery<T>(
  queryKey: string,
  fetcher: QueryFetcher<T>,
  options: ExecuteQueryOptions = {}
): { promise: Promise<T>; release: () => void } {
  const {
    storage = defaultStorage,
    cacheTime,
    retry = 0,
    retryDelay,
    dedupe = true,
  } = options;

  const regKey = toRegistryKey(storage, queryKey);

  if (dedupe) {
    const existing = inFlightRequests.get(regKey);
    if (existing) {
      existing.subscribers += 1;
      let released = false;
      return {
        promise: existing.promise as Promise<T>,
        release: () => {
          if (released) {
            return;
          }
          released = true;
          existing.subscribers -= 1;
          if (existing.subscribers <= 0) {
            existing.controller?.abort();
            if (inFlightRequests.get(regKey) === existing) {
              inFlightRequests.delete(regKey);
            }
          }
        },
      };
    }
  }

  const maxRetries =
    retry === true ? 3 : retry === false ? 0 : Math.max(0, Math.floor(retry));
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : undefined;

  const runFetch = async (): Promise<T> => {
    let attempt = 0;
    while (true) {
      try {
        const result = await fetcher(
          controller ? { signal: controller.signal } : undefined
        );
        if (!controller?.signal.aborted) {
          setQueryData(queryKey, result, storage, cacheTime);
        }
        return result;
      } catch (err) {
        if (controller?.signal.aborted || attempt >= maxRetries) {
          throw err;
        }
        const delayMs =
          typeof retryDelay === 'function'
            ? retryDelay(attempt)
            : typeof retryDelay === 'number'
              ? retryDelay
              : Math.min(1000 * Math.pow(2, attempt), 30_000);
        attempt += 1;
        await sleep(delayMs, controller?.signal);
      }
    }
  };

  const promise = runFetch().finally(() => {
    const current = inFlightRequests.get(regKey);
    if (current && current.promise === promise) {
      inFlightRequests.delete(regKey);
    }
  });

  const record: InFlightRecord<T> = {
    promise,
    controller,
    subscribers: 1,
  };

  if (dedupe) {
    inFlightRequests.set(regKey, record);
  }

  let released = false;
  return {
    promise,
    release: () => {
      if (released) {
        return;
      }
      released = true;
      record.subscribers -= 1;
      if (record.subscribers <= 0) {
        record.controller?.abort();
        if (inFlightRequests.get(regKey) === record) {
          inFlightRequests.delete(regKey);
        }
      }
    },
  };
}

/**
 * Prefetch and persist a query into storage before navigating to a screen.
 */
export async function prefetchQuery<T>(
  queryKey: string,
  fetcher: QueryFetcher<T>,
  options: ExecuteQueryOptions & { staleTime?: number } = {}
): Promise<T> {
  const {
    storage = defaultStorage,
    staleTime = 5 * 60 * 1000,
    cacheTime,
  } = options;
  const cached = getCachedQueryEntry<T>(queryKey, storage, cacheTime);
  if (cached && Date.now() - cached.fetchedAt <= staleTime) {
    return cached.data;
  }
  const { promise } = executeDeduplicatedQuery(queryKey, fetcher, options);
  return promise;
}
