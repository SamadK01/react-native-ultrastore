/**
 * react-native-ultrastore v4.0
 * Universal zero-config synchronous storage, reactive state, offline query/mutations & AI cache
 */

// Core Storage Engine
export { defaultStorage, createStorage, StorageEngine } from './storage';

// Typed Schema Storage (Zero-Boilerplate Full Type Inference)
export { createTypedStorage } from './typedStorage';
export type { TypedStorage } from './typedStorage';

// Reactive Store Layer
export { Store, getStore, clearStoreRegistry } from './store';

// React 18/19 Hooks (useSyncExternalStore)
export { useUltraStore } from './hooks/useUltraStore';
export { useUltraStoreSelector } from './hooks/useUltraStoreSelector';
export { useUltraStoreValue } from './hooks/useUltraStoreValue';
export { useUltraStoreSetter } from './hooks/useUltraStoreSetter';
export { useDerived } from './hooks/useDerived';
export { useUltraHistory } from './hooks/useUltraHistory';
export type { UltraHistoryOptions } from './hooks/useUltraHistory';
export { useHydrated } from './hooks/useHydrated';
export type { UseHydratedOptions } from './hooks/useHydrated';

// Persistent Query, Mutation & Offline Queue
export {
  useUltraQuery,
  useUltraMutation,
  OfflineMutationQueue,
  getQueryData,
  setQueryData,
  invalidateQueries,
  prefetchQuery,
} from './query';
export type {
  UltraQueryOptions,
  UltraQueryResult,
  QueryStatus,
  UltraMutationOptions,
  UltraMutationResult,
  UltraMutationOfflineConfig,
  MutationStatus,
  QueuedMutation,
  MutationQueueHandler,
  FlushResult,
  OfflineQueueOptions,
  CachedQueryEntry,
  QueryFetchContext,
  QueryFetcher,
  ExecuteQueryOptions,
} from './query';

// Atomic State
export { createAtom, useUltraAtom } from './atom';
export type { Atom } from './atom';

// Coordinated Batching
export { batchSet, useBatchUpdate } from './batch';

// Ecosystem Adapters (also available via dedicated subpaths)
export { createUltraZustandStorage } from './zustand';
export type { UltraZustandStorage } from './zustand';
export {
  createUltraTanStackStorage,
  createUltraTanStackPersister,
} from './adapters/tanstack';
export type {
  TanStackSyncStorage,
  TanStackPersister,
  UltraTanStackPersisterOptions,
} from './adapters/tanstack';
export { createUltraJotaiStorage } from './adapters/jotai';
export type { UltraJotaiStorage } from './adapters/jotai';
export { createUltraReduxStorage } from './adapters/redux';
export type { UltraReduxStorage } from './adapters/redux';

// Migrations
export { createMigrationManager } from './migrations';
export type { MigrationConfig, MigrationFunc } from './migrations';

// Utilities
export { createNamespace } from './utils/createNamespace';
export { clearAll } from './utils/clearAll';
export { removeKey } from './utils/removeKey';
export { getAllKeys } from './utils/getAllKeys';
export { shallowEqual } from './utils/shallowEqual';

// Middlewares
export { createLoggerMiddleware } from './middlewares/logger';
export { createValidatorMiddleware } from './middlewares/validator';
export { createDevToolsMiddleware } from './middlewares/devtools';

// Core Types
export type {
  Listener,
  EqualityFn,
  StorageBackendType,
  MMKVMode,
  StorageDriver,
  StoreConfig,
  UltraStoreOptions,
  SetOptions,
  StorageStats,
  Middleware,
  Thunk,
  SetStateAction,
  Selector,
} from './types';
