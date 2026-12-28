/**
 * UltraStore Core Types (v4.0)
 */

export type Listener<T> = (value: T) => void;

export type EqualityFn<T> = (prev: T, next: T) => boolean;

export type StorageBackendType =
  | 'mmkv-v4'
  | 'mmkv-v3'
  | 'web'
  | 'async-storage'
  | 'memory'
  | 'custom';

export type MMKVMode = 'single-process' | 'multi-process';

/**
 * Custom low-level storage driver interface for plugging in
 * SQLite, expo-secure-store, IndexedDB, or custom native engines.
 */
export interface StorageDriver {
  getString(key: string): string | undefined | null;
  set(key: string, value: string | ArrayBuffer): void;
  setMany?: (entries: ReadonlyArray<readonly [string, string]>) => void;
  getBuffer?: (key: string) => ArrayBuffer | Uint8Array | undefined;
  remove?: (key: string) => void;
  delete?: (key: string) => void;
  contains(key: string): boolean;
  clearAll(): void;
  getAllKeys(): string[];
  recrypt?: (key: string | undefined) => void;
  trim?: () => void;
  size?: number;
  addOnValueChangedListener?: (
    listener: (key: string) => void
  ) => { remove: () => void } | (() => void);
}

/**
 * @deprecated Use UltraStoreOptions instead. Kept for v3 compatibility.
 */
export interface StoreConfig {
  encrypted?: boolean;
  instanceId?: string;
  debug?: boolean;
}

export interface UltraStoreOptions {
  /**
   * Custom storage instance ID (isolates data per namespace/domain)
   */
  id?: string;
  /**
   * Enable AES encryption for the storage instance (MMKV native)
   */
  encryptionKey?: string;
  /**
   * Custom root storage path (e.g. iOS App Group directory for Widgets)
   */
  path?: string;
  /**
   * MMKV process mode ('single-process' | 'multi-process' for Android services)
   */
  mode?: MMKVMode;
  /**
   * Open MMKV instance in read-only mode (MMKV v4)
   */
  readOnly?: boolean;
  /**
   * Force a specific backend ('auto' | 'memory'). Useful for unit tests or ephemeral state.
   */
  backend?: 'auto' | 'memory';
  /**
   * Custom low-level driver implementation
   */
  driver?: StorageDriver;
  /**
   * Sync changes across browser tabs on Web via `storage` event. Default: true
   */
  crossTabSync?: boolean;
  /**
   * Listen to external native MMKV writes (e.g. iOS Widgets / native modules). Default: true
   */
  nativeSync?: boolean;
  /**
   * Enable verbose dev logging on initialization. Default: false
   */
  debug?: boolean;
}

export interface SetOptions {
  /**
   * Time-to-live in milliseconds. Expired keys automatically return undefined and are cleaned up.
   */
  ttl?: number;
}

export interface StorageStats {
  id: string;
  backend: StorageBackendType;
  keyCount: number;
  sizeBytes: number | null;
  isFallback: boolean;
  isHydrated: boolean;
  encrypted: boolean;
}

export interface Middleware<T = any> {
  onBeforeSet?: (key: string, value: T, oldValue: T | undefined) => T | void;
  onAfterSet?: (key: string, value: T) => void;
  onBeforeGet?: (key: string) => void;
  onAfterGet?: (key: string, value: T | undefined) => void;
  onDelete?: (key: string) => void;
}

export type Thunk<T> = (
  set: (value: T | ((prev: T) => T)) => void,
  get: () => T
) => void | Promise<void>;

export type SetStateAction<T> =
  | T
  | Promise<T>
  | ((prevState: T) => T | Promise<T>)
  | Thunk<T>;

export type Selector<T, R> = (state: T) => R;
