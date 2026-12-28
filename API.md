# API Reference — v4.0

All core APIs are available from `react-native-ultrastore`. Narrow subpath imports (`/query`, `/zustand`, `/tanstack`, `/jotai`, `/redux`, `/atom`, `/ai`) keep bundles minimal.

## Storage Engine

```ts
createStorage(options?: UltraStoreOptions): StorageEngine
defaultStorage: StorageEngine

interface UltraStoreOptions {
  id?: string;
  encryptionKey?: string;
  path?: string;                           // iOS App Group / custom path
  mode?: 'single-process' | 'multi-process';
  readOnly?: boolean;
  backend?: 'auto' | 'memory';
  driver?: StorageDriver;
  crossTabSync?: boolean;                  // Web localStorage cross-tab sync (default true)
  nativeSync?: boolean;                    // MMKV addOnValueChangedListener sync (default true)
  debug?: boolean;
}

interface SetOptions {
  ttl?: number;                            // Auto-expire key after N ms
}
```

| Member | Signature | Notes |
| --- | --- | --- |
| Read | `get<T>(key: string): T \| undefined` | Scalar fast-paths (`s:`, `n:`, `b:`); auto-evicts expired TTL keys. |
| Write | `set<T>(key: string, value: T, options?: SetOptions): void` | Zero-read fast path when no `onBeforeSet` middleware is attached. |
| Binary | `setBuffer(key, Uint8Array \| ArrayBuffer)`, `getBuffer(key): Uint8Array \| undefined` | Uses MMKV v4 native `ArrayBuffer` (zero Base64); Base64 fallback on string-only backends. |
| Batch | `setMany(updates: Record<string, any>, options?: SetOptions): void` | Commits all writes before one React-batched notification. |
| Delete / Clear | `delete(key: string): void`, `clear(): void` | Notifies subscribers with `undefined`. |
| TTL | `getTTL(key: string): number \| null`, `pruneExpired(): number` | Inspect remaining ms or sweep expired entries. |
| Inspect | `has(key)`, `getAllKeys()`, `getBackend()`, `getStats()`, `getRawStorage()`, `supportsNativeBuffer()` | Full runtime diagnostics. |
| Native Ops | `recrypt(newKey: string \| undefined): boolean`, `trim(): void` | MMKV runtime key rotation & disk compaction. |
| Fallback | `hydrate(): Promise<void>`, `getIsHydrated(): boolean`, `getUsingFallback(): boolean`, `onHydrate(fn)` | Concurrent `hydrate()` calls are deduplicated; writes before hydration are never clobbered. |
| Subscribe | `onChange<T>(key, listener): () => void`, `onBatchChange(listener): () => void` | Returns unsubscribe function. |
| Middleware | `use(middleware: Middleware): () => void`, `setDebug(enabled)` | Returns unsubscribe function. |
| Lifecycle | `destroy(): void` | Detaches native MMKV / Web `storage` listeners and clears subscribers. |

## Typed Schema Storage

```ts
createTypedStorage<S extends Record<string, any>>(
  defaults: S,
  options?: UltraStoreOptions | StorageEngine
): TypedStorage<S>
```

Returns `{ engine, defaults, get, set, setMany, delete, has, getTTL, reset, resetAll, clear, hydrate, onChange, use, useStore, useValue, useSetter, useSelector, useHydrated }`.

## React 18/19 Hooks (`useSyncExternalStore`)

```ts
useUltraStore<T>(key, initialValue, storage?): [T, (action: SetStateAction<T>, options?: SetOptions) => void | Promise<void>]
useUltraStoreValue<T>(key, initialValue, storage?): T
useUltraStoreSetter<T>(key, initialValue, storage?): (action: SetStateAction<T>, options?: SetOptions) => void | Promise<void>
useUltraStoreSelector<T, R>(key, selector, initialValue, storage?, equalityFn?): R
useDerived<T extends any[], R>(keys: string[], compute: (...values: T) => R, storage?, equalityFn?): R
useUltraHistory<T>(key, initialValue, options?: { maxHistory?: number; storage?: StorageEngine; persistHistory?: boolean })
useHydrated(storage?, options?: { autoHydrate?: boolean }): boolean
shallowEqual<T>(a: T, b: T): boolean
```

- All hooks use `useSyncExternalStore`: zero tearing, instant update when `key`/`storage` changes, and zero disk writes on read.
- `useUltraStoreSelector` & `useDerived` accept `equalityFn` (e.g. `shallowEqual`) and never re-subscribe on inline callbacks.

## Query, Mutation & Offline Queue (`react-native-ultrastore/query`)

```ts
useUltraQuery<T, R = T>(queryKey, fetcher: (ctx?: { signal?: AbortSignal }) => Promise<T>, options?: UltraQueryOptions<T, R>): UltraQueryResult<R>
useUltraMutation<TData, TVariables, TContext = unknown>(mutationFn, options?: UltraMutationOptions<TData, TVariables, TContext>): UltraMutationResult<TData, TVariables>

getQueryData<T>(queryKey, storage?): T | undefined
setQueryData<T>(queryKey, updater, storage?, cacheTime?): T
invalidateQueries(keyOrPrefix?, storage?): void
prefetchQuery<T>(queryKey, fetcher, options?): Promise<T>

new OfflineMutationQueue(storage?, options?: { storageKey?: string; defaultMaxRetries?: number; onDeadLetter?: (item, error) => void })
```

`UltraQueryOptions`: `staleTime`, `cacheTime`, `refetchOnMount`, `refetchOnAppFocus`, `refetchInterval`, `retry`, `retryDelay`, `placeholderData`, `select`, `onSuccess`, `onError`, `storage`, `enabled`.

`OfflineMutationQueue` methods: `registerHandler(type, fn)`, `enqueue(type, payload, opts?)`, `flush()`, `getPending()`, `size()`, `remove(id)`, `clear()`, `subscribe(fn)`.

## Ecosystem Adapters

```ts
// react-native-ultrastore/zustand
createUltraZustandStorage(storage?, options?: SetOptions): { getItem, setItem, removeItem }

// react-native-ultrastore/tanstack
createUltraTanStackStorage(storage?, options?: SetOptions): { getItem, setItem, removeItem }
createUltraTanStackPersister<TClient>(options?: { storage?, key?, ttl?, serialize?, deserialize? }): { persistClient, restoreClient, removeClient }

// react-native-ultrastore/jotai
createUltraJotaiStorage<T>(storage?, options?: SetOptions): { getItem, setItem, removeItem, subscribe }

// react-native-ultrastore/redux
createUltraReduxStorage(storage?, options?: SetOptions): { getItem, setItem, removeItem } // Promise-based
```

## On-Device AI Kit (`react-native-ultrastore/ai`)

```ts
new VectorStore<M>(storage?: StorageEngine, namespace?: string)
// setVector(key, vector, metadata?)
// setVectors(entries)
// getVector(key): Float32Array | null
// getMetadata(key): M | undefined
// deleteVector(key)
// searchSimilar(query, topK?, { minScore?, filter? })
// searchNearest(query, topK?, { maxDistance?, filter? })
// count(), listKeys(), clear(), clearCache(), dispose()

new SemanticCache<T, M>(storage?, options?: { namespace?, defaultThreshold?, defaultTtl?, maxEntries? })
// set(embedding, response, { key?, prompt?, ttl?, metadata? }): string
// get(queryEmbedding, { threshold?, filter? }): SemanticCacheHit<T, M> | null
// delete(key), clear(), size()

new UltraStreamCache(storage?)
// appendStreamToken, getStream, getStreamTokens, isStreaming, getActiveStreamIds, flushStream, clearStream, subscribe
useUltraStream(streamId, options?: { cache?, throttleMs?, initialText? }): { text: string; isStreaming: boolean }

trimContextWindow(messages, maxCountOrOptions, options?): ChatMessage[]
estimateTokens(text: string): number
```

## Utilities, Batching, Atoms, Migrations & Middlewares

- `batchSet(updates, storage?, options?)`, `useBatchUpdate(storage?)`
- `createAtom(key, initialValue, storage?)`, `useUltraAtom(atom)`
- `createMigrationManager(storage, { migrations, targetVersion, versionKey? })`
- `createNamespace(name, options?)`, `clearAll()`, `removeKey(key)`, `getAllKeys()`
- `createLoggerMiddleware()`, `createValidatorMiddleware(rules)`, `createDevToolsMiddleware()`
