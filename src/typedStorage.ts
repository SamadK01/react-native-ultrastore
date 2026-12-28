/**
 * Typed Schema Storage (v4.0)
 * End-to-end TypeScript autocomplete, default values, TTL, and zero-boilerplate hooks
 */

import { createStorage, type StorageEngine } from './storage';
import { useUltraStore } from './hooks/useUltraStore';
import { useUltraStoreValue } from './hooks/useUltraStoreValue';
import { useUltraStoreSetter } from './hooks/useUltraStoreSetter';
import { useUltraStoreSelector } from './hooks/useUltraStoreSelector';
import { useHydrated } from './hooks/useHydrated';
import type {
  EqualityFn,
  Listener,
  Selector,
  SetOptions,
  SetStateAction,
  UltraStoreOptions,
} from './types';

export interface TypedStorage<S extends Record<string, any>> {
  /** Underlying StorageEngine instance */
  readonly engine: StorageEngine;
  /** Schema default values */
  readonly defaults: Readonly<S>;

  get<K extends keyof S & string>(key: K): S[K];
  set<K extends keyof S & string>(
    key: K,
    value: S[K],
    options?: SetOptions
  ): void;
  setMany(updates: Partial<S>, options?: SetOptions): void;
  delete<K extends keyof S & string>(key: K): void;
  has<K extends keyof S & string>(key: K): boolean;
  getTTL<K extends keyof S & string>(key: K): number | null;
  reset<K extends keyof S & string>(key: K): void;
  resetAll(): void;
  clear(): void;
  hydrate(): Promise<void>;
  onChange<K extends keyof S & string>(
    key: K,
    listener: Listener<S[K]>
  ): () => void;

  /** React hook: [value, setValue] with full schema type inference */
  use<K extends keyof S & string>(
    key: K
  ): [
    S[K],
    (
      action: SetStateAction<S[K]>,
      options?: SetOptions
    ) => void | Promise<void>,
  ];
  /** Alias for `use` matching React hook naming lint rules */
  useStore<K extends keyof S & string>(
    key: K
  ): [
    S[K],
    (
      action: SetStateAction<S[K]>,
      options?: SetOptions
    ) => void | Promise<void>,
  ];
  /** React hook: read-only value */
  useValue<K extends keyof S & string>(key: K): S[K];
  /** React hook: write-only setter */
  useSetter<K extends keyof S & string>(
    key: K
  ): (
    action: SetStateAction<S[K]>,
    options?: SetOptions
  ) => void | Promise<void>;
  /** React hook: sliced selector with optional equalityFn (e.g. shallowEqual) */
  useSelector<K extends keyof S & string, R>(
    key: K,
    selector: Selector<S[K], R>,
    equalityFn?: EqualityFn<R>
  ): R;
  /** React hook: hydration status (instant true on MMKV/Web, auto-hydrates on Expo Go) */
  useHydrated(): boolean;
}

/**
 * Create a fully type-safe schema-bound storage with built-in React hooks.
 *
 * @example
 * ```ts
 * const appStore = createTypedStorage({
 *   theme: 'light' as 'light' | 'dark',
 *   user: null as { id: string; name: string } | null,
 *   onboardingDone: false,
 * }, { id: 'app' });
 *
 * const [theme, setTheme] = appStore.use('theme');
 * appStore.set('user', { id: '1', name: 'Samad' }, { ttl: 3600_000 });
 * ```
 */
export function createTypedStorage<S extends Record<string, any>>(
  defaults: S,
  options?: UltraStoreOptions | StorageEngine
): TypedStorage<S> {
  const engine =
    options && typeof (options as StorageEngine).getInstanceId === 'function'
      ? (options as StorageEngine)
      : createStorage(options as UltraStoreOptions | undefined);

  const schemaDefaults = { ...defaults } as Readonly<S>;

  return {
    engine,
    defaults: schemaDefaults,

    get<K extends keyof S & string>(key: K): S[K] {
      const value = engine.get<S[K]>(key);
      return value !== undefined ? value : schemaDefaults[key];
    },

    set<K extends keyof S & string>(
      key: K,
      value: S[K],
      setOptions?: SetOptions
    ): void {
      engine.set(key, value, setOptions);
    },

    setMany(updates: Partial<S>, setOptions?: SetOptions): void {
      engine.setMany(updates as Record<string, any>, setOptions);
    },

    delete<K extends keyof S & string>(key: K): void {
      engine.delete(key);
    },

    has<K extends keyof S & string>(key: K): boolean {
      return engine.has(key);
    },

    getTTL<K extends keyof S & string>(key: K): number | null {
      return engine.getTTL(key);
    },

    reset<K extends keyof S & string>(key: K): void {
      engine.set(key, schemaDefaults[key]);
    },

    resetAll(): void {
      engine.setMany({ ...schemaDefaults });
    },

    clear(): void {
      engine.clear();
    },

    hydrate(): Promise<void> {
      return engine.hydrate();
    },

    onChange<K extends keyof S & string>(
      key: K,
      listener: Listener<S[K]>
    ): () => void {
      return engine.onChange<S[K]>(key, (val) => {
        listener(val !== undefined ? val : schemaDefaults[key]);
      });
    },

    use<K extends keyof S & string>(key: K) {
      // eslint-disable-next-line react-hooks/rules-of-hooks
      return useUltraStore<S[K]>(key, schemaDefaults[key], engine);
    },

    useStore<K extends keyof S & string>(key: K) {
      return useUltraStore<S[K]>(key, schemaDefaults[key], engine);
    },

    useValue<K extends keyof S & string>(key: K): S[K] {
      return useUltraStoreValue<S[K]>(key, schemaDefaults[key], engine);
    },

    useSetter<K extends keyof S & string>(key: K) {
      return useUltraStoreSetter<S[K]>(key, schemaDefaults[key], engine);
    },

    useSelector<K extends keyof S & string, R>(
      key: K,
      selector: Selector<S[K], R>,
      equalityFn?: EqualityFn<R>
    ): R {
      return useUltraStoreSelector<S[K], R>(
        key,
        selector,
        schemaDefaults[key],
        engine,
        equalityFn
      );
    },

    useHydrated(): boolean {
      return useHydrated(engine);
    },
  };
}
