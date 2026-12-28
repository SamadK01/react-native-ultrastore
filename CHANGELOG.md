# Changelog

## [4.0.0] - 2026-12-28

### Superpowers Added

- **True Universal Zero-Config Engine**: Automatically resolves `mmkv-v4` (Nitro), `mmkv-v3`, `web` (`localStorage` + cross-tab `storage` sync), `async-storage` (Expo Go), `memory` (SSR/Jest), or custom `StorageDriver`. All native peer dependencies are now optional — zero install conflicts and zero Metro bundler crashes in Expo Go or Web.
- **Type-Safe Schema Storage (`createTypedStorage`)**: Define a typed schema once and get full autocomplete, defaults, TTL, and bound React hooks (`useStore`, `useValue`, `useSetter`, `useSelector`, `useHydrated`).
- **Per-Key TTL Expiration**: Pass `{ ttl: ms }` to `storage.set()`, `storage.setMany()`, `batchSet()`, `Store.setValue()`, or adapters; inspect with `getTTL()` and sweep with `pruneExpired()`.
- **Native MMKV v4 Binary & Maintenance APIs**: Added `setBuffer`/`getBuffer` (raw `ArrayBuffer`, zero Base64 on native), `recrypt()`, `trim()`, `getStats()`, `getBackend()`, `path`/`mode`/`readOnly` options (iOS App Groups / Android Multi-Process), and automatic `addOnValueChangedListener` native sync.
- **React 18/19 `useSyncExternalStore` Hooks + `shallowEqual` + `useHydrated`**: Rebuilt `useUltraStore`, `useUltraStoreValue`, `useUltraStoreSelector`, and `useDerived` for tear-free concurrent rendering, instant dynamic-key switching, stable inline selectors, and custom storage support.
- **Production Query, Mutation & Offline Queue (`/query`)**: Added shared cache & in-flight request deduplication, `AbortController`, exponential retry, `refetchOnAppFocus`, `refetchInterval`, `placeholderData`, `select`, `getQueryData`, `setQueryData`, `invalidateQueries`, `prefetchQuery`, `useUltraMutation`, and persistent `OfflineMutationQueue`.
- **Drop-In Ecosystem Adapters**:
  - `react-native-ultrastore/tanstack` — Synchronous TanStack Query (React Query) persister & storage adapter.
  - `react-native-ultrastore/jotai` — Synchronous `atomWithStorage` adapter with live `subscribe`.
  - `react-native-ultrastore/redux` — `redux-persist` adapter.
  - `react-native-ultrastore/zustand` — Eliminated double `JSON.parse`/`JSON.stringify` overhead while staying backward-compatible with v3 payloads.
- **On-Device AI Kit v2 (`/ai`)**:
  - `VectorStore` now persists raw binary buffers via MMKV v4 `ArrayBuffer`, maintains a dedicated namespace key index (no full-DB `getAllKeys()` scan), pre-computes L2 inverse norms, and adds metadata, `filter` predicates, `minScore`/`maxDistance`, and batch `setVectors()`.
  - Added `SemanticCache` (embedding-based LLM response cache with TTL & LRU eviction).
  - Added `useUltraStream` (frame-throttled React hook for high-frequency token streaming).
  - Upgraded `trimContextWindow` with real `maxTokens` budget support and `estimateTokens()`.

### Critical Fixes

- Fixed `package.json` `"react-native"` entry pointing to unpublished `src/index.ts`.
- Added root `app.plugin.js` (replacing non-standard `"expoPlugin"` field) and upgraded Expo Config Plugin with optional `iosAppGroup` entitlement.
- Removed unused `"codegenConfig"` and stripped orphaned `//# sourceMappingURL` comments from `lib/` outputs.
- Fixed `Store` constructor writing `initialValue` to disk on read (eliminating Expo Go pre-hydration data loss and keeping read-only hooks pure).
- Fixed `StorageEngine.prepareValue()` reading + parsing old values on every `set()` even when no middleware was attached, and fixed chained middleware value propagation.
- Fixed `useUltraQuery` displaying stale data when `queryKey` changes and fixed `cacheTime` evicting active mounted views.
- Fixed `useUltraHistory` calling `setState` inside another store's updater (React StrictMode safe) and added `storage` + `persistHistory` options.
- Fixed `trimContextWindow` returning system prompt when `maxCount <= 0`.

## [3.1.0] - 2026-11-16

### Fixed

- `useUltraQuery` now rejects structurally invalid cache entries and prevents stale in-flight requests from updating a remounted hook instance.
- Migration version parsing now safely recovers from malformed stored versions and rejects invalid target versions.
- Vector search no longer re-validates already-owned cache buffers for every candidate.
- `UltraStreamCache` memoizes each joined snapshot and returns a copy of its token list, preventing consumer mutation from corrupting the active buffer.

### Documentation and packaging

- Added LLM-oriented API references and project rules, including explicit constraints around Base64 vector persistence and JavaScript-level batch visibility.
- Added `typesVersions`, explicit package files, and side-effect metadata for TypeScript and tree-shaking consumers.
- Replaced unverified benchmark and migration claims with reproducible guidance.

## [3.0.0] - 2026-11-05

### Changed

- Added per-engine store registry identities so equal keys from separate storage engines never share state or listeners.
- Namespaced web and AsyncStorage fallback persistence by storage ID; fallback memory is now owned by each engine.
- Added `StorageEngine.setMany()` and routed `batchSet()` through it.
- `clear()` now invalidates every active key listener and guards against stale fallback hydration restoring cleared values.
- `Store.delete()` now notifies connected stores before detaching, releases listeners, and removes its precise registry entry.
- `clearStoreRegistry()` now disposes registered stores instead of merely dropping map references.

## [2.2.0]

### Added

- Persistent `useUltraQuery` API cache, logger sanitization, and validation helpers.

## [2.0.0]

### Added

- Atoms, Zustand adapter, batching API, history, migrations, DevTools middleware, derived state, web support, and an AsyncStorage fallback.

## [1.0.0]

### Added

- Core storage engine, persisted state hooks, namespaces, middleware, TypeScript support, and example app.
