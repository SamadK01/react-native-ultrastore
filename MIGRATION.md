# Migration Guide — Upgrading to v4.0

UltraStore v4.0 is designed as a **drop-in upgrade** from v3.x. All existing v3 APIs, storage prefixes (`s:`, `n:`, `b:`, `j:`), Zustand payloads, and v3 Base64 vectors continue working seamlessly.

## 1. Upgrade Package

```bash
npm install react-native-ultrastore@latest
```

All native dependencies (`react-native-mmkv`, `react-native-nitro-modules`, `@react-native-async-storage/async-storage`) are now **optional** peer dependencies.

## 2. Notable Behavioral Improvements from v3

- **Read-only hooks no longer mutate disk**: `useUltraStore('key', defaultVal)` and `useUltraStoreValue('key', defaultVal)` no longer immediately write `defaultVal` to disk if the key does not exist yet. Persisted values are written only when `setValue` / `storage.set` is called. This eliminates pre-hydration data overwrites in Expo Go.
- **Lazy default storage**: Importing `react-native-ultrastore` no longer initializes MMKV or AsyncStorage until the first storage call.
- **Expo Config Plugin**: Now discovered automatically via root `app.plugin.js`:
  ```json
  {
    "expo": {
      "plugins": [
        ["react-native-ultrastore", { "enableNewArchitecture": true, "iosAppGroup": "group.com.yourapp" }]
      ]
    }
  }
  ```
- **Expo Go hydration**: Use the new `useHydrated()` hook instead of wiring manual `useEffect` + `storage.hydrate()`:
  ```tsx
  const hydrated = useHydrated();
  if (!hydrated) return null;
  ```
- **Zustand adapter**: Existing v3 object payloads are read seamlessly, while all new writes use the raw-string fast path (no double JSON parse/stringify).
- **VectorStore binary storage**: Existing v3 `v:<base64>` vectors are automatically decoded on read, while new writes on MMKV v4 use native `ArrayBuffer` buffers directly.

## 3. Adopting v4 Superpowers

### Switch to `createTypedStorage` for zero-boilerplate type safety

```ts
import { createTypedStorage } from 'react-native-ultrastore';

export const store = createTypedStorage({
  theme: 'light' as 'light' | 'dark',
  token: null as string | null,
});

// Before (v3)
// const [theme, setTheme] = useUltraStore<'light' | 'dark'>('theme', 'light');

// After (v4)
const [theme, setTheme] = store.useStore('theme');
```

### Add TanStack Query / Jotai / Redux persistence in 2 lines

- TanStack Query: `import { createUltraTanStackPersister } from 'react-native-ultrastore/tanstack'`
- Jotai: `import { createUltraJotaiStorage } from 'react-native-ultrastore/jotai'`
- Redux Persist: `import { createUltraReduxStorage } from 'react-native-ultrastore/redux'`
