/**
 * UltraStore Reactive State Layer (v4.0)
 * Reactive persisted state with zero read-side disk mutations & useSyncExternalStore support
 */

import type { Listener, SetOptions, SetStateAction } from './types';
import { defaultStorage, StorageEngine } from './storage';

class Store<T = any> {
  private key: string;
  private initialValue: T;
  private listeners: Set<Listener<T>> = new Set();
  private storage: StorageEngine;
  private currentValue: T;
  private unsubscribeStorage: () => void;
  private unsubscribeBatchStorage: () => void;
  private isDisposed = false;

  constructor(key: string, initialValue: T, storage?: StorageEngine) {
    this.key = key;
    this.initialValue = initialValue;
    this.storage = storage || defaultStorage;

    // Read persisted value WITHOUT mutating disk on read.
    // This prevents Expo Go data loss before hydrate() and keeps read-only hooks pure.
    const persistedValue = this.storage.get<T>(key);
    this.currentValue =
      persistedValue !== undefined ? persistedValue : initialValue;

    const notify = (val: T | undefined) => {
      const nextValue = val !== undefined ? val : this.initialValue;
      if (!Object.is(this.currentValue, nextValue)) {
        this.currentValue = nextValue;
      }
      this.listeners.forEach((listener) => {
        try {
          listener(this.currentValue);
        } catch (error) {
          console.error('[UltraStore] Error in listener:', error);
        }
      });
    };

    this.unsubscribeStorage = this.storage.onChange<T>(key, (val) => {
      if (!this.storage.isBatchNotificationInProgress()) {
        notify(val);
      }
    });
    this.unsubscribeBatchStorage = this.storage.onBatchChange((updates) => {
      if (updates.has(this.key)) {
        notify(updates.get(this.key) as T | undefined);
      }
    });
  }

  /**
   * Get current value (also checks TTL expiration if key was set with TTL)
   */
  getValue(): T {
    return this.currentValue;
  }

  /**
   * Set new value (supports values, updaters, async promises, thunks, and optional TTL)
   */
  setValue(
    action: SetStateAction<T>,
    options?: SetOptions
  ): void | Promise<void> {
    if (action instanceof Promise) {
      return action.then((val) => this.applyValue(val, options));
    }

    if (typeof action === 'function') {
      // Thunk: (set, get) => ...
      if (action.length === 2) {
        return (action as any)(
          (val: any, opts?: SetOptions) => this.setValue(val, opts ?? options),
          () => this.getValue()
        );
      }

      // Updater: (prev) => next
      const result = (action as any)(this.currentValue);
      if (result instanceof Promise) {
        return result.then((val) => this.applyValue(val, options));
      }
      return this.applyValue(result, options);
    }

    return this.applyValue(action as T, options);
  }

  private applyValue(newValue: T, options?: SetOptions): void {
    if (this.isDisposed) {
      return;
    }

    if (
      Object.is(newValue, this.currentValue) &&
      options?.ttl === undefined &&
      this.storage.has(this.key)
    ) {
      return;
    }

    // Write to storage first so throwing validator middlewares do NOT corrupt currentValue.
    // StorageEngine.set() synchronously notifies our onChange listener, which updates
    // this.currentValue and broadcasts to all Store subscribers.
    this.storage.set(this.key, newValue, options);
  }

  /**
   * Subscribe to changes (compatible with React useSyncExternalStore)
   */
  subscribe(listener: Listener<T>): () => void {
    if (this.isDisposed) {
      return () => undefined;
    }

    this.listeners.add(listener);

    return () => {
      this.listeners.delete(listener);
    };
  }

  /**
   * Reset to initial value
   */
  reset(initialValue?: T): void {
    this.setValue(
      initialValue !== undefined ? initialValue : this.initialValue
    );
  }

  /**
   * Delete from storage and detach from registry
   */
  delete(): void {
    if (this.isDisposed) {
      return;
    }

    this.storage.delete(this.key);
    this.dispose();
  }

  /**
   * Detach this store from its storage engine and registry without mutating persisted data
   */
  dispose(): void {
    if (this.isDisposed) {
      return;
    }

    this.isDisposed = true;
    this.unsubscribeStorage();
    this.unsubscribeBatchStorage();
    this.listeners.clear();
    removeStoreFromRegistry(this.key, this.storage, this);
  }
}

const storeRegistry = new Map<string, Store<any>>();

const getRegistryKey = (key: string, storage: StorageEngine): string =>
  `${storage.getInstanceId()}:${key}`;

const removeStoreFromRegistry = (
  key: string,
  storage: StorageEngine,
  store: Store<any>
): void => {
  const registryKey = getRegistryKey(key, storage);
  if (storeRegistry.get(registryKey) === store) {
    storeRegistry.delete(registryKey);
  }
};

/**
 * Get or create a singleton Store scoped to (storage instance, key)
 */
export const getStore = <T>(
  key: string,
  initialValue: T,
  storage?: StorageEngine
): Store<T> => {
  const resolvedStorage = storage || defaultStorage;
  const registryKey = getRegistryKey(key, resolvedStorage);

  if (!storeRegistry.has(registryKey)) {
    storeRegistry.set(
      registryKey,
      new Store(key, initialValue, resolvedStorage)
    );
  }
  return storeRegistry.get(registryKey) as Store<T>;
};

/**
 * Clear and dispose all stores in the registry (useful for tests/logout)
 */
export const clearStoreRegistry = (): void => {
  Array.from(storeRegistry.values()).forEach((store) => store.dispose());
};

export { Store };
