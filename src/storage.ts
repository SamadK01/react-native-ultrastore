/**
 * UltraStore Universal Storage Engine (v4.0)
 * Zero-config synchronous storage: MMKV v4 (Nitro) -> MMKV v3 -> Web localStorage -> AsyncStorage -> Memory
 */

import type {
  UltraStoreOptions,
  Middleware,
  Listener,
  SetOptions,
  StorageBackendType,
  StorageDriver,
  StorageStats,
} from './types';

declare const __DEV__: boolean | undefined;

const isDev = (): boolean => typeof __DEV__ !== 'undefined' && Boolean(__DEV__);

interface ReactNativeModule {
  Platform?: { OS?: string };
  unstable_batchedUpdates?: (callback: () => void) => void;
}

interface AsyncStorageLike {
  getAllKeys(): Promise<readonly string[]>;
  multiGet(
    keys: readonly string[]
  ): Promise<readonly [string, string | null][]>;
  setItem(key: string, value: string): Promise<void>;
  multiSet(keyValuePairs: [string, string][]): Promise<void>;
  removeItem(key: string): Promise<void>;
  multiRemove(keys: readonly string[]): Promise<void>;
}

let cachedRN: ReactNativeModule | null | undefined;
function getReactNative(): ReactNativeModule | null {
  if (cachedRN !== undefined) {
    return cachedRN;
  }
  try {
    cachedRN = require('react-native') as ReactNativeModule;
  } catch {
    cachedRN = null;
  }
  return cachedRN;
}

function getPlatformOS(): string {
  const rn = getReactNative();
  if (rn?.Platform?.OS) {
    return rn.Platform.OS;
  }
  const g = globalThis as Record<string, any>;
  if (typeof g.window !== 'undefined' && typeof g.document !== 'undefined') {
    return 'web';
  }
  return 'unknown';
}

function runBatched(callback: () => void): void {
  const rn = getReactNative();
  if (typeof rn?.unstable_batchedUpdates === 'function') {
    rn.unstable_batchedUpdates(callback);
  } else {
    callback();
  }
}

function tryLoadMMKV(): any | null {
  try {
    return require('react-native-mmkv');
  } catch {
    return null;
  }
}

function tryLoadAsyncStorage(): AsyncStorageLike | null {
  try {
    const mod = require('@react-native-async-storage/async-storage');
    const instance = mod?.default ?? mod;
    if (
      instance &&
      typeof instance.getAllKeys === 'function' &&
      typeof instance.setItem === 'function'
    ) {
      return instance as AsyncStorageLike;
    }
    return null;
  } catch {
    return null;
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const g = globalThis as Record<string, any>;
  if (typeof g.Buffer !== 'undefined') {
    return g.Buffer.from(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength
    ).toString('base64');
  }

  // Chunked String.fromCharCode avoids O(n^2) concatenation and stack overflow
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.byteLength; i += CHUNK) {
    const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.byteLength));
    parts.push(String.fromCharCode.apply(null, sub as unknown as number[]));
  }
  const binary = parts.join('');
  if (typeof g.btoa === 'function') {
    return g.btoa(binary);
  }
  return binary;
}

function base64ToUint8(base64: string): Uint8Array | undefined {
  if (!base64) {
    return undefined;
  }
  const g = globalThis as Record<string, any>;
  try {
    if (typeof g.Buffer !== 'undefined') {
      const buf = g.Buffer.from(base64, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
    }
    if (typeof g.atob === 'function') {
      const binary: string = g.atob(base64);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        out[i] = binary.charCodeAt(i);
      }
      return out;
    }
    const out = new Uint8Array(base64.length);
    for (let i = 0; i < base64.length; i += 1) {
      out[i] = base64.charCodeAt(i);
    }
    return out;
  } catch {
    return undefined;
  }
}

let nextStorageInstanceId = 0;

type BatchListener = (updates: ReadonlyMap<string, any>) => void;

class StorageEngine {
  private storage!: StorageDriver;
  private readonly options: UltraStoreOptions;
  private readonly instanceId: number;
  private readonly storageId: string;
  private readonly fallbackKeyPrefix: string;
  private readonly memoryStorage = new Map<string, string>();
  private readonly memoryBuffers = new Map<string, Uint8Array>();
  private readonly dirtyBeforeHydration = new Set<string>();
  private initialized = false;
  private backend: StorageBackendType = 'memory';
  private asyncStorageRef: AsyncStorageLike | null = null;
  private isFallback = false;
  private isHydrated = true;
  private hydrationGeneration = 0;
  private hydrationPromise: Promise<void> | null = null;
  private hasEncryptionKey: boolean;
  private middlewares: Middleware[] = [];
  private listeners = new Map<string, Set<Listener<any>>>();
  private batchListeners = new Set<BatchListener>();
  private hydrateListeners = new Set<() => void>();
  private isEmittingBatch = false;
  private selfWriteDepth = 0;
  private debug: boolean;
  private cleanupExternalListeners: Array<() => void> = [];

  constructor(options: UltraStoreOptions = {}) {
    this.options = options;
    this.instanceId = nextStorageInstanceId++;
    this.storageId = options.id || 'ultrastore-default';
    this.fallbackKeyPrefix = `@ultrastore:${encodeURIComponent(this.storageId)}:`;
    this.hasEncryptionKey = Boolean(options.encryptionKey);
    this.debug = Boolean(options.debug);
  }

  private ensureInitialized(): void {
    if (this.initialized) {
      return;
    }
    this.initialized = true;
    this.initializeStorage(this.options);

    if (isDev()) {
      this.log(
        'init',
        `id=${this.storageId} backend=${this.backend} fallback=${this.isFallback} platform=${getPlatformOS()}`
      );
    }
  }

  private createMemoryDriver(): StorageDriver {
    return {
      getString: (key: string) => this.memoryStorage.get(key),
      set: (key: string, value: string | ArrayBuffer) => {
        if (typeof value === 'string') {
          this.memoryBuffers.delete(key);
          this.memoryStorage.set(key, value);
        } else {
          this.memoryStorage.delete(key);
          this.memoryBuffers.set(key, new Uint8Array(value).slice());
        }
      },
      setMany: (entries: ReadonlyArray<readonly [string, string]>) => {
        for (let i = 0; i < entries.length; i += 1) {
          const [key, value] = entries[i];
          this.memoryBuffers.delete(key);
          this.memoryStorage.set(key, value);
        }
      },
      getBuffer: (key: string) => {
        const buf = this.memoryBuffers.get(key);
        return buf ? buf.slice() : undefined;
      },
      remove: (key: string) => {
        this.memoryStorage.delete(key);
        this.memoryBuffers.delete(key);
      },
      contains: (key: string) =>
        this.memoryStorage.has(key) || this.memoryBuffers.has(key),
      clearAll: () => {
        this.memoryStorage.clear();
        this.memoryBuffers.clear();
      },
      getAllKeys: () => {
        if (this.memoryBuffers.size === 0) {
          return Array.from(this.memoryStorage.keys());
        }
        const keys = new Set<string>(this.memoryStorage.keys());
        this.memoryBuffers.forEach((_v, k) => keys.add(k));
        return Array.from(keys);
      },
    };
  }

  private initializeStorage(options: UltraStoreOptions): void {
    // 0. Custom driver or explicit in-memory mode
    if (options.driver) {
      this.backend = 'custom';
      this.isFallback = false;
      this.isHydrated = true;
      this.storage = options.driver;
      this.attachNativeListener(options);
      return;
    }

    if (options.backend === 'memory') {
      this.backend = 'memory';
      this.isFallback = false;
      this.isHydrated = true;
      this.storage = this.createMemoryDriver();
      return;
    }

    const platformOS = getPlatformOS();

    // 1. Web / SSR Support (with optional cross-tab sync)
    if (platformOS === 'web') {
      const g = globalThis as Record<string, any>;
      let hasLocalStorage = false;
      try {
        hasLocalStorage =
          typeof g.window !== 'undefined' &&
          typeof g.window.localStorage !== 'undefined';
        if (hasLocalStorage) {
          const probeKey = `${this.fallbackKeyPrefix}__probe__`;
          g.window.localStorage.setItem(probeKey, '1');
          g.window.localStorage.removeItem(probeKey);
        }
      } catch {
        hasLocalStorage = false;
      }

      if (!hasLocalStorage) {
        this.backend = 'memory';
        this.isFallback = true;
        this.isHydrated = true;
        this.storage = this.createMemoryDriver();
        return;
      }

      this.backend = 'web';
      this.isFallback = false;
      this.isHydrated = true;
      const ls = g.window.localStorage;
      const toStorageKey = (key: string) => `${this.fallbackKeyPrefix}${key}`;
      const fromStorageKey = (key: string) =>
        key.slice(this.fallbackKeyPrefix.length);

      this.storage = {
        getString: (key: string) => ls.getItem(toStorageKey(key)),
        set: (key: string, value: string | ArrayBuffer) => {
          const str =
            typeof value === 'string'
              ? value
              : `u:${uint8ToBase64(new Uint8Array(value))}`;
          ls.setItem(toStorageKey(key), str);
        },
        setMany: (entries: ReadonlyArray<readonly [string, string]>) => {
          for (let i = 0; i < entries.length; i += 1) {
            ls.setItem(toStorageKey(entries[i][0]), entries[i][1]);
          }
        },
        remove: (key: string) => {
          ls.removeItem(toStorageKey(key));
        },
        contains: (key: string) => ls.getItem(toStorageKey(key)) !== null,
        clearAll: () => {
          const keysToRemove: string[] = [];
          for (let i = 0; i < ls.length; i += 1) {
            const k = ls.key(i);
            if (k && k.startsWith(this.fallbackKeyPrefix)) {
              keysToRemove.push(k);
            }
          }
          keysToRemove.forEach((k) => ls.removeItem(k));
        },
        getAllKeys: () => {
          const keys: string[] = [];
          for (let i = 0; i < ls.length; i += 1) {
            const k = ls.key(i);
            if (k && k.startsWith(this.fallbackKeyPrefix)) {
              keys.push(fromStorageKey(k));
            }
          }
          return keys;
        },
      };

      // Cross-tab sync on Web
      if (
        options.crossTabSync !== false &&
        typeof g.window.addEventListener === 'function'
      ) {
        const onStorageEvent = (event: any) => {
          if (event.storageArea && event.storageArea !== ls) {
            return;
          }
          if (event.key === null) {
            this.emitClearChange();
            return;
          }
          if (
            typeof event.key === 'string' &&
            event.key.startsWith(this.fallbackKeyPrefix)
          ) {
            const key = fromStorageKey(event.key);
            if (event.newValue === null) {
              this.emitChange(key, undefined);
            } else {
              const decoded = this.decodeStoredValue(key, event.newValue);
              this.emitChange(key, decoded.expired ? undefined : decoded.value);
            }
          }
        };
        g.window.addEventListener('storage', onStorageEvent);
        this.cleanupExternalListeners.push(() => {
          if (typeof g.window?.removeEventListener === 'function') {
            g.window.removeEventListener('storage', onStorageEvent);
          }
        });
      }
      return;
    }

    // 2. Native (iOS / Android / macOS / Windows) with MMKV v4 or v3
    const mmkvMod = tryLoadMMKV();
    if (mmkvMod) {
      const mmkvConfig: Record<string, any> = { id: this.storageId };
      if (options.encryptionKey !== undefined) {
        mmkvConfig.encryptionKey = options.encryptionKey;
      }
      if (options.path !== undefined) {
        mmkvConfig.path = options.path;
      }
      if (options.mode !== undefined) {
        mmkvConfig.mode =
          options.mode === 'multi-process'
            ? (mmkvMod.Mode?.MULTI_PROCESS ?? 'multi-process')
            : (mmkvMod.Mode?.SINGLE_PROCESS ?? 'single-process');
      }
      if (options.readOnly !== undefined) {
        mmkvConfig.readOnly = options.readOnly;
      }

      try {
        if (typeof mmkvMod.createMMKV === 'function') {
          this.storage = mmkvMod.createMMKV(mmkvConfig);
          this.storage.getAllKeys();
          this.backend = 'mmkv-v4';
          this.isFallback = false;
          this.isHydrated = true;
          this.attachNativeListener(options);
          return;
        }
        if (typeof mmkvMod.MMKV === 'function') {
          this.storage = new mmkvMod.MMKV(mmkvConfig);
          this.storage.getAllKeys();
          this.backend = 'mmkv-v3';
          this.isFallback = false;
          this.isHydrated = true;
          this.attachNativeListener(options);
          return;
        }
      } catch {
        // Fall through to AsyncStorage / Memory fallback (e.g. Expo Go)
      }
    }

    // 3. Fallback: AsyncStorage + In-Memory mirror (Expo Go / unlinked native)
    const asyncStorage = tryLoadAsyncStorage();
    this.isFallback = true;

    if (asyncStorage) {
      this.backend = 'async-storage';
      this.asyncStorageRef = asyncStorage;
      this.isHydrated = false;

      if (isDev()) {
        console.warn(
          '[UltraStore] MMKV native module unavailable. Using AsyncStorage + Memory fallback (Expo Go compatible). ' +
            'Call await storage.hydrate() or useHydrated() to restore persisted state.'
        );
      }

      this.storage = {
        getString: (key: string) => this.memoryStorage.get(key),
        set: (key: string, value: string | ArrayBuffer) => {
          const str =
            typeof value === 'string'
              ? value
              : `u:${uint8ToBase64(new Uint8Array(value))}`;
          this.memoryStorage.set(key, str);
          if (!this.isHydrated) {
            this.dirtyBeforeHydration.add(key);
          }
          asyncStorage
            .setItem(`${this.fallbackKeyPrefix}${key}`, str)
            .catch((err) =>
              console.error('[UltraStore] AsyncStorage set error:', err)
            );
        },
        setMany: (entries: ReadonlyArray<readonly [string, string]>) => {
          const pairs: [string, string][] = [];
          for (let i = 0; i < entries.length; i += 1) {
            const [key, value] = entries[i];
            this.memoryStorage.set(key, value);
            if (!this.isHydrated) {
              this.dirtyBeforeHydration.add(key);
            }
            pairs.push([`${this.fallbackKeyPrefix}${key}`, value]);
          }
          asyncStorage
            .multiSet(pairs)
            .catch((err) =>
              console.error('[UltraStore] AsyncStorage batch set error:', err)
            );
        },
        remove: (key: string) => {
          this.memoryStorage.delete(key);
          if (!this.isHydrated) {
            this.dirtyBeforeHydration.add(key);
          }
          asyncStorage
            .removeItem(`${this.fallbackKeyPrefix}${key}`)
            .catch((err) =>
              console.error('[UltraStore] AsyncStorage remove error:', err)
            );
        },
        contains: (key: string) => this.memoryStorage.has(key),
        clearAll: () => {
          this.memoryStorage.clear();
          this.dirtyBeforeHydration.clear();
          asyncStorage
            .getAllKeys()
            .then((keys) =>
              keys.filter((key) => key.startsWith(this.fallbackKeyPrefix))
            )
            .then((keys) =>
              keys.length > 0 ? asyncStorage.multiRemove(keys) : undefined
            )
            .catch((err) =>
              console.error('[UltraStore] AsyncStorage clear error:', err)
            );
        },
        getAllKeys: () => Array.from(this.memoryStorage.keys()),
      };
      return;
    }

    // 4. Final fallback: Pure in-memory storage (Node/SSR/Zero-dep environment)
    this.backend = 'memory';
    this.isHydrated = true;
    if (isDev()) {
      console.warn(
        '[UltraStore] Neither MMKV nor AsyncStorage found. Running in pure in-memory mode.'
      );
    }
    this.storage = this.createMemoryDriver();
  }

  private attachNativeListener(options: UltraStoreOptions): void {
    if (
      options.nativeSync === false ||
      typeof this.storage.addOnValueChangedListener !== 'function'
    ) {
      return;
    }

    try {
      const sub = this.storage.addOnValueChangedListener((changedKey) => {
        if (this.selfWriteDepth > 0 || !changedKey) {
          return;
        }
        const nextVal = this.get(changedKey);
        this.emitChange(changedKey, nextVal);
      });
      if (typeof sub === 'function') {
        this.cleanupExternalListeners.push(sub);
      } else if (sub && typeof sub.remove === 'function') {
        this.cleanupExternalListeners.push(() => sub.remove());
      }
    } catch {
      // Ignore if native listener registration isn't supported
    }
  }

  /**
   * Hydrate memory store from AsyncStorage (used only when running on AsyncStorage fallback).
   * Safe to call multiple times concurrently; deduplicates in-flight hydration.
   */
  async hydrate(): Promise<void> {
    this.ensureInitialized();

    if (this.isHydrated || !this.asyncStorageRef) {
      this.isHydrated = true;
      return;
    }

    if (this.hydrationPromise) {
      return this.hydrationPromise;
    }

    const hydrationGeneration = this.hydrationGeneration;
    const asyncStorage = this.asyncStorageRef;

    this.hydrationPromise = (async () => {
      try {
        const allKeys = await asyncStorage.getAllKeys();
        const keys = allKeys.filter((key) =>
          key.startsWith(this.fallbackKeyPrefix)
        );
        if (keys.length > 0) {
          const keyValues = await asyncStorage.multiGet(keys);
          if (hydrationGeneration !== this.hydrationGeneration) {
            return;
          }
          for (let i = 0; i < keyValues.length; i += 1) {
            const [fullKey, value] = keyValues[i];
            if (value !== null) {
              const key = fullKey.slice(this.fallbackKeyPrefix.length);
              // Do not clobber keys explicitly written before hydration completed
              if (!this.dirtyBeforeHydration.has(key)) {
                this.memoryStorage.set(key, value);
              }
            }
          }
        }
        this.dirtyBeforeHydration.clear();
        this.isHydrated = true;
        this.log('Hydration complete', '');

        runBatched(() => {
          this.hydrateListeners.forEach((listener) => {
            try {
              listener();
            } catch (error) {
              console.error('[UltraStore] Error in hydrate listener:', error);
            }
          });
          this.listeners.forEach((set, key) => {
            const val = this.get(key);
            set.forEach((listener) => {
              try {
                listener(val);
              } catch (error) {
                console.error('[UltraStore] Error in listener:', error);
              }
            });
          });
        });
      } catch (error) {
        console.error('[UltraStore] Failed to hydrate fallback store:', error);
      } finally {
        this.hydrationPromise = null;
      }
    })();

    return this.hydrationPromise;
  }

  /**
   * Subscribe to hydration completion. Fires immediately if already hydrated.
   */
  onHydrate(listener: () => void): () => void {
    this.ensureInitialized();
    if (this.isHydrated) {
      listener();
      return () => undefined;
    }
    this.hydrateListeners.add(listener);
    return () => {
      this.hydrateListeners.delete(listener);
    };
  }

  /**
   * Whether persisted data is ready to read synchronously
   */
  getIsHydrated(): boolean {
    this.ensureInitialized();
    return this.isHydrated;
  }

  /**
   * Check if the store is currently using a fallback backend
   */
  getUsingFallback(): boolean {
    this.ensureInitialized();
    return this.isFallback;
  }

  /**
   * Active storage backend type ('mmkv-v4' | 'mmkv-v3' | 'web' | 'async-storage' | 'memory' | 'custom')
   */
  getBackend(): StorageBackendType {
    this.ensureInitialized();
    return this.backend;
  }

  /**
   * Diagnostic stats for monitoring and DevTools
   */
  getStats(): StorageStats {
    this.ensureInitialized();
    const size =
      typeof this.storage.size === 'number' ? this.storage.size : null;
    return {
      id: this.storageId,
      backend: this.backend,
      keyCount: this.getAllKeys().length,
      sizeBytes: size,
      isFallback: this.isFallback,
      isHydrated: this.isHydrated,
      encrypted: this.hasEncryptionKey,
    };
  }

  /**
   * Unique identifier for this StorageEngine instance.
   */
  getInstanceId(): number {
    return this.instanceId;
  }

  /**
   * Enable or disable debug mode
   */
  setDebug(enabled: boolean): void {
    this.debug = enabled;
  }

  /**
   * Add middleware. Returns an unsubscribe function to remove it.
   */
  use(middleware: Middleware): () => void {
    this.middlewares.push(middleware);
    return () => {
      const idx = this.middlewares.indexOf(middleware);
      if (idx !== -1) {
        this.middlewares.splice(idx, 1);
      }
    };
  }

  /**
   * Get value from storage (automatically enforces TTL expiration)
   */
  get<T>(key: string): T | undefined {
    this.ensureInitialized();
    if (this.middlewares.length > 0) {
      for (let i = 0; i < this.middlewares.length; i += 1) {
        this.middlewares[i].onBeforeGet?.(key);
      }
    }

    try {
      const raw = this.storage.getString(key);
      if (raw === undefined || raw === null) {
        return undefined;
      }

      const decoded = this.decodeStoredValue<T>(key, raw);
      if (decoded.expired) {
        this.removeRaw(key);
        return undefined;
      }

      if (this.middlewares.length > 0) {
        for (let i = 0; i < this.middlewares.length; i += 1) {
          this.middlewares[i].onAfterGet?.(key, decoded.value);
        }
      }
      this.log('GET', key, decoded.value);

      return decoded.value;
    } catch (error) {
      this.log('GET ERROR', key, String(error));
      return undefined;
    }
  }

  /**
   * Set value in storage with optional TTL ({ ttl: ms })
   */
  set<T>(key: string, value: T, options?: SetOptions): void {
    this.ensureInitialized();

    if (options?.ttl !== undefined) {
      if (!Number.isFinite(options.ttl) || options.ttl <= 0) {
        this.delete(key);
        return;
      }
    }

    const finalValue = this.prepareValue(key, value);
    const serialized = this.serialize(finalValue, options?.ttl);

    try {
      this.selfWriteDepth += 1;
      try {
        this.storage.set(key, serialized);
      } finally {
        this.selfWriteDepth -= 1;
      }

      this.log('SET', key);
      this.emitChange(key, finalValue);

      if (this.middlewares.length > 0) {
        for (let i = 0; i < this.middlewares.length; i += 1) {
          this.middlewares[i].onAfterSet?.(key, finalValue);
        }
      }
    } catch (error) {
      console.error(
        `[UltraStore] Error setting key "${this.sanitizeLog(key)}":`,
        error
      );
    }
  }

  /**
   * Store raw binary data using MMKV v4 native ArrayBuffer when available
   * (zero Base64 overhead on native; automatic Base64 fallback on Web/AsyncStorage).
   */
  setBuffer(key: string, data: Uint8Array | ArrayBuffer): void {
    this.ensureInitialized();
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);

    try {
      this.selfWriteDepth += 1;
      try {
        if (this.supportsNativeBuffer()) {
          // Always pass a standalone, exact-sized ArrayBuffer copy to native MMKV
          const exactCopy = new Uint8Array(bytes.byteLength);
          exactCopy.set(bytes);
          this.storage.set(key, exactCopy.buffer);
        } else {
          this.storage.set(key, `u:${uint8ToBase64(bytes)}`);
        }
      } finally {
        this.selfWriteDepth -= 1;
      }

      this.log('SET_BUFFER', key);
    } catch (error) {
      console.error(
        `[UltraStore] Error setting buffer for key "${this.sanitizeLog(key)}":`,
        error
      );
    }
  }

  /**
   * Read raw binary data as a Uint8Array copy.
   * Uses MMKV v4 native getBuffer() directly when available.
   */
  getBuffer(key: string): Uint8Array | undefined {
    this.ensureInitialized();

    try {
      if (this.supportsNativeBuffer()) {
        const rawBuf = this.storage.getBuffer!(key);
        if (rawBuf !== undefined && rawBuf !== null) {
          if (rawBuf instanceof Uint8Array) {
            return rawBuf.slice();
          }
          if (rawBuf instanceof ArrayBuffer) {
            return new Uint8Array(rawBuf).slice();
          }
        }
      }

      const str = this.storage.getString(key);
      if (typeof str === 'string' && str.startsWith('u:')) {
        return base64ToUint8(str.slice(2));
      }
      return undefined;
    } catch (error) {
      this.log('GET_BUFFER ERROR', key, String(error));
      return undefined;
    }
  }

  /**
   * Returns true if the active backend supports native binary ArrayBuffer storage
   */
  supportsNativeBuffer(): boolean {
    this.ensureInitialized();
    return (
      typeof this.storage.getBuffer === 'function' &&
      (this.backend === 'mmkv-v4' ||
        this.backend === 'memory' ||
        this.backend === 'custom')
    );
  }

  /**
   * Commit several values before notifying subscribers in one React-batched cycle.
   */
  setMany(updates: Record<string, any>, options?: SetOptions): void {
    this.ensureInitialized();
    const rawEntries = Object.entries(updates);
    if (rawEntries.length === 0) {
      return;
    }

    if (
      options?.ttl !== undefined &&
      (!Number.isFinite(options.ttl) || options.ttl <= 0)
    ) {
      rawEntries.forEach(([key]) => this.delete(key));
      return;
    }

    const entries = rawEntries.map(([key, value]) => {
      const finalValue = this.prepareValue(key, value);
      return {
        key,
        value: finalValue,
        serialized: this.serialize(finalValue, options?.ttl),
      };
    });

    try {
      const serializedEntries = entries.map(
        ({ key, serialized }) => [key, serialized] as const
      );

      this.selfWriteDepth += 1;
      try {
        if (typeof this.storage.setMany === 'function') {
          this.storage.setMany(serializedEntries);
        } else {
          for (let i = 0; i < serializedEntries.length; i += 1) {
            this.storage.set(serializedEntries[i][0], serializedEntries[i][1]);
          }
        }
      } finally {
        this.selfWriteDepth -= 1;
      }

      for (let i = 0; i < entries.length; i += 1) {
        const { key, value } = entries[i];
        this.log('SET', key);
        for (let m = 0; m < this.middlewares.length; m += 1) {
          this.middlewares[m].onAfterSet?.(key, value);
        }
      }

      this.emitBatchChange(
        entries.map(({ key, value }) => [key, value] as const)
      );
    } catch (error) {
      console.error('[UltraStore] Error committing batch:', error);
    }
  }

  /**
   * Delete value from storage
   */
  delete(key: string): void {
    this.ensureInitialized();
    try {
      this.removeRaw(key);
      this.log('DELETE', key);
      this.emitChange(key, undefined);
      for (let i = 0; i < this.middlewares.length; i += 1) {
        this.middlewares[i].onDelete?.(key);
      }
    } catch (error) {
      console.error(
        `[UltraStore] Error deleting key "${this.sanitizeLog(key)}":`,
        error
      );
    }
  }

  /**
   * Check if key exists (and is not TTL-expired)
   */
  has(key: string): boolean {
    this.ensureInitialized();
    try {
      if (!this.storage.contains(key)) {
        return false;
      }
      const raw = this.storage.getString(key);
      if (typeof raw === 'string' && raw.startsWith('t:')) {
        const sep = raw.indexOf('|');
        if (sep !== -1) {
          const expiresAt = Number(raw.slice(2, sep));
          if (Number.isFinite(expiresAt) && Date.now() > expiresAt) {
            this.removeRaw(key);
            return false;
          }
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Returns remaining TTL in milliseconds for a key, or null if it has no TTL / does not exist.
   */
  getTTL(key: string): number | null {
    this.ensureInitialized();
    try {
      const raw = this.storage.getString(key);
      if (typeof raw !== 'string' || !raw.startsWith('t:')) {
        return null;
      }
      const sep = raw.indexOf('|');
      if (sep === -1) {
        return null;
      }
      const expiresAt = Number(raw.slice(2, sep));
      if (!Number.isFinite(expiresAt)) {
        return null;
      }
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        this.removeRaw(key);
        return null;
      }
      return remaining;
    } catch {
      return null;
    }
  }

  /**
   * Scan and delete all TTL-expired keys. Returns the number of pruned keys.
   */
  pruneExpired(): number {
    this.ensureInitialized();
    let pruned = 0;
    const now = Date.now();
    const keys = this.getAllKeys();
    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      try {
        const raw = this.storage.getString(key);
        if (typeof raw === 'string' && raw.startsWith('t:')) {
          const sep = raw.indexOf('|');
          if (sep !== -1) {
            const expiresAt = Number(raw.slice(2, sep));
            if (Number.isFinite(expiresAt) && now > expiresAt) {
              this.delete(key);
              pruned += 1;
            }
          }
        }
      } catch {
        // Skip binary/non-string keys
      }
    }
    return pruned;
  }

  /**
   * Clear all data in this storage engine
   */
  clear(): void {
    this.ensureInitialized();
    try {
      this.selfWriteDepth += 1;
      try {
        this.storage.clearAll();
      } finally {
        this.selfWriteDepth -= 1;
      }
      this.hydrationGeneration += 1;
      this.dirtyBeforeHydration.clear();
      this.isHydrated = true;
      this.log('CLEAR ALL', '');
      this.emitClearChange();
    } catch (error) {
      console.error('[UltraStore] Error clearing storage:', error);
    }
  }

  /**
   * Get all keys in this storage engine
   */
  getAllKeys(): string[] {
    this.ensureInitialized();
    try {
      return this.storage.getAllKeys();
    } catch (error) {
      console.error('[UltraStore] Error getting all keys:', error);
      return [];
    }
  }

  /**
   * Rotate or remove the MMKV encryption key at runtime (MMKV native only).
   */
  recrypt(newEncryptionKey: string | undefined): boolean {
    this.ensureInitialized();
    if (typeof this.storage.recrypt === 'function') {
      try {
        this.storage.recrypt(newEncryptionKey);
        this.hasEncryptionKey = Boolean(newEncryptionKey);
        return true;
      } catch (error) {
        console.error('[UltraStore] Error rotating encryption key:', error);
        return false;
      }
    }
    return false;
  }

  /**
   * Reclaim unused disk space (MMKV native only).
   */
  trim(): void {
    this.ensureInitialized();
    if (typeof this.storage.trim === 'function') {
      try {
        this.storage.trim();
      } catch (error) {
        console.error('[UltraStore] Error trimming storage:', error);
      }
    }
  }

  /**
   * Get raw underlying driver (MMKV instance on native, null on fallback)
   */
  getRawStorage(): any | null {
    this.ensureInitialized();
    return this.isFallback ? null : this.storage;
  }

  /**
   * Subscribe to changes on a specific key
   */
  onChange<T>(key: string, listener: Listener<T | undefined>): () => void {
    this.ensureInitialized();
    let keyListeners = this.listeners.get(key);
    if (!keyListeners) {
      keyListeners = new Set();
      this.listeners.set(key, keyListeners);
    }
    keyListeners.add(listener);

    return () => {
      const current = this.listeners.get(key);
      if (current) {
        current.delete(listener);
        if (current.size === 0) {
          this.listeners.delete(key);
        }
      }
    };
  }

  /**
   * Subscribe to committed batches (fires once per batch regardless of key count)
   */
  onBatchChange(listener: BatchListener): () => void {
    this.ensureInitialized();
    this.batchListeners.add(listener);
    return () => {
      this.batchListeners.delete(listener);
    };
  }

  /**
   * Release external native/web listeners and internal subscriptions
   */
  destroy(): void {
    this.cleanupExternalListeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore cleanup errors
      }
    });
    this.cleanupExternalListeners = [];
    this.listeners.clear();
    this.batchListeners.clear();
    this.hydrateListeners.clear();
  }

  /** @internal Used by Store to avoid duplicate per-key callbacks during batches. */
  isBatchNotificationInProgress(): boolean {
    return this.isEmittingBatch;
  }

  private removeRaw(key: string): void {
    this.selfWriteDepth += 1;
    try {
      if (typeof this.storage.remove === 'function') {
        this.storage.remove(key);
      } else if (typeof this.storage.delete === 'function') {
        this.storage.delete(key);
      }
    } finally {
      this.selfWriteDepth -= 1;
    }
  }

  private prepareValue<T>(key: string, value: T): T {
    // Fast path: skip reading oldValue when no middleware has onBeforeSet
    if (this.middlewares.length === 0) {
      return value;
    }

    let hasBeforeSet = false;
    for (let i = 0; i < this.middlewares.length; i += 1) {
      if (this.middlewares[i].onBeforeSet) {
        hasBeforeSet = true;
        break;
      }
    }
    if (!hasBeforeSet) {
      return value;
    }

    const oldValue = this.get<T>(key);
    let finalValue = value;

    for (let i = 0; i < this.middlewares.length; i += 1) {
      const hook = this.middlewares[i].onBeforeSet;
      if (hook) {
        const result = hook(key, finalValue, oldValue);
        if (result !== undefined) {
          finalValue = result as T;
        }
      }
    }

    return finalValue;
  }

  private serialize(value: any, ttlMs?: number): string {
    let payload: string;
    if (typeof value === 'string') {
      payload = `s:${value}`;
    } else if (typeof value === 'number') {
      payload = `n:${value}`;
    } else if (typeof value === 'boolean') {
      payload = value ? 'b:1' : 'b:0';
    } else if (value === undefined) {
      payload = 'x:';
    } else {
      payload = `j:${JSON.stringify(value)}`;
    }

    if (ttlMs !== undefined && Number.isFinite(ttlMs) && ttlMs > 0) {
      return `t:${Date.now() + ttlMs}|${payload}`;
    }
    return payload;
  }

  private decodeStoredValue<T>(
    _key: string,
    raw: string
  ): { value: T | undefined; expired: boolean } {
    let payload = raw;
    if (raw.startsWith('t:')) {
      const sep = raw.indexOf('|');
      if (sep !== -1) {
        const expiresAt = Number(raw.slice(2, sep));
        if (Number.isFinite(expiresAt) && Date.now() > expiresAt) {
          return { value: undefined, expired: true };
        }
        payload = raw.slice(sep + 1);
      }
    }

    if (payload.startsWith('s:')) {
      return { value: payload.slice(2) as unknown as T, expired: false };
    }
    if (payload.startsWith('n:')) {
      return {
        value: Number(payload.slice(2)) as unknown as T,
        expired: false,
      };
    }
    if (payload.startsWith('b:')) {
      return { value: (payload === 'b:1') as unknown as T, expired: false };
    }
    if (payload === 'x:') {
      return { value: undefined, expired: false };
    }
    if (payload.startsWith('j:')) {
      return { value: JSON.parse(payload.slice(2)) as T, expired: false };
    }
    return { value: JSON.parse(payload) as T, expired: false };
  }

  private emitBatchChange(
    entries: ReadonlyArray<readonly [string, any]>
  ): void {
    const updates = new Map(entries);
    const notify = () => {
      this.batchListeners.forEach((listener) => {
        try {
          listener(updates);
        } catch (error) {
          console.error('[UltraStore] Error in batch listener:', error);
        }
      });

      this.isEmittingBatch = true;
      try {
        updates.forEach((value, key) => this.emitChange(key, value));
      } finally {
        this.isEmittingBatch = false;
      }
    };

    runBatched(notify);
  }

  private emitClearChange(): void {
    const notify = () => {
      this.listeners.forEach((listeners, key) => {
        listeners.forEach((listener) => {
          try {
            listener(undefined);
          } catch (error) {
            console.error(
              `[UltraStore] Error in clear listener for ${this.sanitizeLog(key)}:`,
              error
            );
          }
        });
      });
    };

    runBatched(notify);
  }

  private emitChange(key: string, value: any): void {
    const keyListeners = this.listeners.get(key);
    if (keyListeners) {
      keyListeners.forEach((listener) => {
        try {
          listener(value);
        } catch (error) {
          console.error(
            `[UltraStore] Error in onChange listener for ${this.sanitizeLog(key)}:`,
            error
          );
        }
      });
    }
  }

  private sanitizeLog(value: string): string {
    return String(value)
      .replace(/[\r\n\t]/g, ' ')
      .slice(0, 200);
  }

  private log(action: string, key?: string, ...args: any[]): void {
    if (this.debug && isDev()) {
      const safeKey = key !== undefined ? this.sanitizeLog(String(key)) : '';
      console.log(`[UltraStore:${action}]`, safeKey, ...args);
    }
  }
}

// Lazy default storage instance (does not touch native modules until first use)
export const defaultStorage = new StorageEngine();

// Create custom isolated storage instance
export const createStorage = (options?: UltraStoreOptions): StorageEngine => {
  return new StorageEngine(options);
};

export { StorageEngine };
