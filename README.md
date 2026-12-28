# react-native-ultrastore v4

**The universal zero-config storage, reactive state, offline query/mutation & on-device AI cache for React Native, Expo Go & Web.**

Zero runtime dependencies. Powered by **MMKV v4 (Nitro Modules)** & **MMKV v3** on native, **localStorage + cross-tab sync** on Web, **AsyncStorage auto-fallback** in Expo Go, and **in-memory** on SSR/Jest — with **one install and zero crashes**.

[![npm version](https://img.shields.io/npm/v/react-native-ultrastore)](https://www.npmjs.com/package/react-native-ultrastore)
[![license](https://img.shields.io/npm/l/react-native-ultrastore)](./LICENSE)
[![zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](#install)
[![New Architecture](https://img.shields.io/badge/New%20Architecture-ready-blue)](#universal-zero-config-backends)
[![Expo Go](https://img.shields.io/badge/Expo%20Go-compatible-purple)](#universal-zero-config-backends)

---

## Why Developers & AI Agents Choose UltraStore v4

| Capability | AsyncStorage | Raw MMKV | Zustand + Persist | **UltraStore v4** |
| --- | :---: | :---: | :---: | :---: |
| Zero-config MMKV v4 + v3 + Expo Go + Web + SSR | No | Native only | Manual adapter | **Built-in** |
| End-to-end TypeScript schema (`createTypedStorage`) | No | No | Manual | **Built-in** |
| React 18/19 `useSyncExternalStore` + `shallowEqual` | No | Basic | Yes | **Built-in** |
| Per-key TTL expiration (`{ ttl: 60_000 }`) | No | No | No | **Built-in** |
| Native `ArrayBuffer` binary + `recrypt` + `trim` | No | Manual | No | **Built-in** |
| Cross-tab Web sync + Native App Group sync | No | Native only | No | **Built-in** |
| Persistent query cache + dedupe + offline mutation queue | No | No | No | **Built-in** |
| Drop-in adapters: Zustand, TanStack Query, Jotai, Redux | No | Manual | N/A | **Built-in** |
| On-device `VectorStore` + `SemanticCache` + `useUltraStream` | No | No | No | **Built-in** |
| Runtime dependencies | 0 | 1 | 0 | **0** |

---

## Install

```bash
npm install react-native-ultrastore
```

All native backends are **optional peer dependencies** — zero `ERESOLVE` errors, works immediately in Expo Go, Web, SSR, and Jest!

For **maximum synchronous native speed** (Development Build / Bare React Native):

```bash
npm install react-native-mmkv react-native-nitro-modules
```

For **Expo Go persistence fallback** (optional):

```bash
npx expo install @react-native-async-storage/async-storage
```

> **Expo Config Plugin:** Add `"react-native-ultrastore"` to `plugins` in `app.json` (uses root `app.plugin.js`) to enable New Architecture and optional iOS App Groups (`{ iosAppGroup: "group.com.yourapp" }`).

---

## 10-Second Quickstart: Type-Safe Schema Storage

Define your app schema once — get full TypeScript autocomplete, default values, TTL expiration, and tear-free React 18/19 hooks everywhere:

```tsx
import { createTypedStorage, shallowEqual } from 'react-native-ultrastore';

export const appStore = createTypedStorage(
  {
    theme: 'light' as 'light' | 'dark',
    user: null as { id: string; name: string; token: string } | null,
    onboardingDone: false,
    cartCount: 0,
  },
  { id: 'app', encryptionKey: 'my-secret-key' }
);

function ProfileHeader() {
  // Tear-free useSyncExternalStore hooks with full type inference
  const [theme, setTheme] = appStore.useStore('theme');
  const userSummary = appStore.useSelector(
    'user',
    (u) => ({ name: u?.name ?? 'Guest', signedIn: Boolean(u?.token) }),
    shallowEqual
  );

  // Per-key TTL expiration (auto-clears after 1 hour)
  const signIn = (user: { id: string; name: string; token: string }) =>
    appStore.set('user', user, { ttl: 60 * 60 * 1000 });

  return null;
}
```

Prefer classic key-based hooks? Still 100% supported:

```tsx
import { useUltraStore, batchSet } from 'react-native-ultrastore';

const [count, setCount] = useUltraStore('count', 0);
batchSet({ count: 10, lastUpdated: Date.now() }); // One React render cycle
```

---

## Drop-In Adapters for Your Existing Stack

Already using **Zustand**, **TanStack Query**, **Jotai**, or **Redux Persist**? Swap your storage layer in 2 lines to get synchronous MMKV v4 + Expo Go + Web + encryption + TTL:

### Zustand (Zero Double-JSON Serialization)
```ts
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { createUltraZustandStorage } from 'react-native-ultrastore/zustand';

export const useStore = create(
  persist(
    (set) => ({ count: 0, inc: () => set((s) => ({ count: s.count + 1 })) }),
    { name: 'app-state', storage: createJSONStorage(() => createUltraZustandStorage()) }
  )
);
```

### TanStack Query (React Query) Synchronous Persister
```tsx
import { PersistQueryClientProvider } from '@tanstack/react-query-persist-client';
import { createUltraTanStackPersister } from 'react-native-ultrastore/tanstack';

const persister = createUltraTanStackPersister({ ttl: 24 * 60 * 60 * 1000 });

<PersistQueryClientProvider client={queryClient} persistOptions={{ persister }}>
  <App />
</PersistQueryClientProvider>;
```

### Jotai & Redux Persist
```ts
// Jotai (with live cross-subscriber sync)
import { atomWithStorage } from 'jotai/utils';
import { createUltraJotaiStorage } from 'react-native-ultrastore/jotai';
export const themeAtom = atomWithStorage('theme', 'dark', createUltraJotaiStorage());

// Redux Persist
import { createUltraReduxStorage } from 'react-native-ultrastore/redux';
const persistConfig = { key: 'root', storage: createUltraReduxStorage() };
```

---

## Offline-First Persistent Queries & Mutations

`useUltraQuery` caches responses in MMKV so your app boots instantly with real data — with **in-flight request deduplication**, **cross-component sync**, **`AbortController`**, **retries**, **`AppState` foreground refetch**, and **durable offline mutation queuing**:

```tsx
import {
  useUltraQuery,
  useUltraMutation,
  OfflineMutationQueue,
  setQueryData,
} from 'react-native-ultrastore/query';

const offlineQueue = new OfflineMutationQueue();
offlineQueue.registerHandler('updateProfile', async (payload) => {
  await fetch('https://api.example.com/me', {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
});

function AccountScreen() {
  const profile = useUltraQuery(
    'profile',
    ({ signal }) => fetch('https://api.example.com/me', { signal }).then((r) => r.json()),
    { staleTime: 60_000, retry: 2, refetchOnAppFocus: true }
  );

  const saveProfile = useUltraMutation(
    (patch: { name: string }) =>
      fetch('https://api.example.com/me', { method: 'PATCH', body: JSON.stringify(patch) }).then((r) => r.json()),
    {
      onMutate: (patch) => {
        const previous = profile.data;
        setQueryData('profile', { ...previous, ...patch });
        return previous;
      },
      onError: (_err, _vars, previous) => setQueryData('profile', previous),
      invalidateKeys: ['profile'],
      offlineQueue: { queue: offlineQueue, type: 'updateProfile' },
    }
  );

  return null;
}
```

Call `await offlineQueue.flush()` when connectivity returns — queued mutations survive full app restarts!

---

## On-Device AI Superpower Kit (`react-native-ultrastore/ai`)

Built for mobile AI apps (RAG, offline assistants, LLM chat):

- **`VectorStore`**: Native MMKV v4 `ArrayBuffer` binary storage (zero Base64 on native, 33% smaller), pre-computed L2 norms, namespace key index, metadata attachment & `filter` predicates, `minScore` threshold, and batch `setVectors()`.
- **`SemanticCache`**: Cache LLM replies by prompt embedding similarity — serve repeat or similar queries in `<2ms` at \$0 API cost, with TTL & LRU eviction.
- **`useUltraStream`**: Frame-throttled React hook for buttery-smooth 20–60fps LLM token streaming.
- **`trimContextWindow`**: Sliding context window supporting **both `maxTokens` budgets and `maxMessages`**, while pinning the system prompt.

```tsx
import {
  VectorStore,
  SemanticCache,
  UltraStreamCache,
  useUltraStream,
  trimContextWindow,
} from 'react-native-ultrastore/ai';

// 1. On-device Semantic Search with native ArrayBuffer persistence & metadata filter
const vectors = new VectorStore<{ category: string; text: string }>(undefined, 'notes');
vectors.setVector('note:1', new Float32Array([0.12, -0.45, 0.89]), {
  category: 'work',
  text: 'Quarterly launch checklist',
});

const matches = vectors.searchSimilar(new Float32Array([0.1, -0.42, 0.85]), 5, {
  minScore: 0.75,
  filter: (meta) => meta?.category === 'work',
});

// 2. Semantic LLM Response Cache (instant $0 repeat answers)
const llmCache = new SemanticCache<string>(undefined, {
  defaultThreshold: 0.92,
  defaultTtl: 24 * 60 * 60 * 1000,
  maxEntries: 200,
});
llmCache.set(promptEmbedding, 'Cached assistant answer', { prompt: 'How do I reset my PIN?' });
const hit = llmCache.get(nextPromptEmbedding); // { score, response, ... } | null

// 3. Smooth 60fps Token Streaming Hook
const streamCache = new UltraStreamCache();
function StreamingBubble({ id }: { id: string }) {
  const { text, isStreaming } = useUltraStream(id, { cache: streamCache, throttleMs: 32 });
  return null;
}

// 4. Token-budget Context Window Trimming
const safeMessages = trimContextWindow(messages, { maxTokens: 4000, preserveSystemPrompt: true });
```

---

## Universal Zero-Config Backends

UltraStore automatically picks the fastest available backend at runtime:

| Environment | Active Backend | Synchronous? | Notes |
| --- | --- | :---: | --- |
| RN New Arch / Dev Build + MMKV v4 | `mmkv-v4` | Yes (JSI/Nitro) | Native `ArrayBuffer`, `recrypt`, `trim`, `path`/`mode` (iOS App Groups / Android Multi-Process), `addOnValueChangedListener` |
| RN + MMKV v3 | `mmkv-v3` | Yes (JSI) | Automatic `new MMKV()` compatibility |
| React Native Web / Browser | `web` | Yes | Namespaced `localStorage` + automatic cross-tab `storage` sync |
| Expo Go (with AsyncStorage) | `async-storage` | Memory mirror | Use `useHydrated()` or `await storage.hydrate()` on launch — zero pre-hydration data loss |
| SSR / Jest / Zero-dep | `memory` | Yes | Instant isolated Map fallback (also selectable via `{ backend: 'memory' }`) |

```tsx
import { useHydrated } from 'react-native-ultrastore';

function RootApp() {
  const ready = useHydrated(); // Instant `true` on MMKV/Web; auto-hydrates on Expo Go
  if (!ready) return null;
  return <Navigation />;
}
```

---

## Tree-Shakeable Subpath Exports

| Import Path | Contents |
| --- | --- |
| `react-native-ultrastore` | Core storage, `createTypedStorage`, hooks (`useUltraStore`, `useUltraStoreSelector`, `useDerived`, `useUltraHistory`, `useHydrated`), batching, migrations, middlewares, `shallowEqual` |
| `react-native-ultrastore/query` | `useUltraQuery`, `useUltraMutation`, `OfflineMutationQueue`, `getQueryData`, `setQueryData`, `invalidateQueries`, `prefetchQuery` |
| `react-native-ultrastore/zustand` | `createUltraZustandStorage` (zero double-JSON) |
| `react-native-ultrastore/tanstack` | `createUltraTanStackPersister`, `createUltraTanStackStorage` |
| `react-native-ultrastore/jotai` | `createUltraJotaiStorage` (with live `subscribe`) |
| `react-native-ultrastore/redux` | `createUltraReduxStorage` (`redux-persist` adapter) |
| `react-native-ultrastore/atom` | `createAtom`, `useUltraAtom` |
| `react-native-ultrastore/ai` | `VectorStore`, `SemanticCache`, `UltraStreamCache`, `useUltraStream`, `trimContextWindow`, `estimateTokens` |

See [API.md](./API.md), [MIGRATION.md](./MIGRATION.md), [BENCHMARKS.md](./BENCHMARKS.md), and AI assistant references ([llms.txt](./llms.txt), [llms-full.txt](./llms-full.txt), [.cursorrules](./.cursorrules)).

---

## License

MIT © [Samad Khalid](https://github.com/SamadK01)
