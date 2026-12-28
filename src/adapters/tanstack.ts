/**
 * TanStack Query (React Query) Synchronous Persister Adapter for UltraStore (v4.0)
 * Drop-in persister for `@tanstack/react-query-persist-client` & `createSyncStoragePersister`
 */

import { defaultStorage, type StorageEngine } from '../storage';
import type { SetOptions } from '../types';

export interface TanStackSyncStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface TanStackPersister<TClient = any> {
  persistClient(persistClient: TClient): void | Promise<void>;
  restoreClient(): TClient | undefined | Promise<TClient | undefined>;
  removeClient(): void | Promise<void>;
}

export interface UltraTanStackPersisterOptions<TClient = any> {
  /** Storage engine to persist into. Default: defaultStorage */
  storage?: StorageEngine;
  /** Storage key for the serialized TanStack Query client. Default: 'ULTRASTORE_TANSTACK_QUERY_CACHE' */
  key?: string;
  /** Optional TTL in ms for the entire persisted client cache */
  ttl?: number;
  /** Custom serializer. Default: JSON.stringify */
  serialize?: (client: TClient) => string;
  /** Custom deserializer. Default: JSON.parse */
  deserialize?: (cachedString: string) => TClient;
}

/**
 * Storage object compatible with `@tanstack/query-sync-storage-persister`'s `createSyncStoragePersister`.
 */
export function createUltraTanStackStorage(
  storage: StorageEngine = defaultStorage,
  options?: SetOptions
): TanStackSyncStorage {
  return {
    getItem: (key: string): string | null => {
      const value = storage.get<unknown>(key);
      if (value === undefined) {
        return null;
      }
      return typeof value === 'string' ? value : JSON.stringify(value);
    },
    setItem: (key: string, value: string): void => {
      storage.set(key, value, options);
    },
    removeItem: (key: string): void => {
      storage.delete(key);
    },
  };
}

/**
 * Zero-dependency drop-in Persister for `@tanstack/react-query-persist-client`.
 *
 * @example
 * ```tsx
 * import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
 * import { createUltraTanStackPersister } from 'react-native-ultrastore/tanstack';
 *
 * const persister = createUltraTanStackPersister({ ttl: 24 * 60 * 60 * 1000 });
 * <PersistQueryClientProvider client={queryClient} persistOptions={{ persister }} />
 * ```
 */
export function createUltraTanStackPersister<TClient = any>(
  options: UltraTanStackPersisterOptions<TClient> = {}
): TanStackPersister<TClient> {
  const {
    storage = defaultStorage,
    key = 'ULTRASTORE_TANSTACK_QUERY_CACHE',
    ttl,
    serialize = JSON.stringify,
    deserialize = JSON.parse,
  } = options;

  const setOpts: SetOptions | undefined =
    ttl !== undefined ? { ttl } : undefined;

  return {
    persistClient: (client: TClient): void => {
      try {
        storage.set(key, serialize(client), setOpts);
      } catch (err) {
        console.error(
          '[UltraStore:TanStack] Failed to persist query client:',
          err
        );
      }
    },
    restoreClient: (): TClient | undefined => {
      try {
        const raw = storage.get<unknown>(key);
        if (raw === undefined) {
          return undefined;
        }
        return typeof raw === 'string'
          ? (deserialize(raw) as TClient)
          : (raw as TClient);
      } catch {
        storage.delete(key);
        return undefined;
      }
    },
    removeClient: (): void => {
      storage.delete(key);
    },
  };
}
