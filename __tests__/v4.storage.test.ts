import {
  createStorage,
  createTypedStorage,
  Store,
  createValidatorMiddleware,
  clearStoreRegistry,
} from '../src';

describe('UltraStore v4 Core Storage & Typed Schema', () => {
  afterEach(() => {
    clearStoreRegistry();
  });

  it('supports per-key TTL expiration, getTTL(), has(), and pruneExpired()', () => {
    const storage = createStorage({ id: 'v4-ttl' });
    storage.clear();

    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(10_000);
    storage.set('otp', '9999', { ttl: 5_000 });
    storage.set('permanent', 'keep');

    expect(storage.get('otp')).toBe('9999');
    expect(storage.has('otp')).toBe(true);
    expect(storage.getTTL('otp')).toBe(5_000);
    expect(storage.getTTL('permanent')).toBeNull();

    // Advance past expiration
    nowSpy.mockReturnValue(16_000);
    expect(storage.has('otp')).toBe(false);
    expect(storage.get('otp')).toBeUndefined();
    expect(storage.get('permanent')).toBe('keep');

    // Prune expired sweep
    nowSpy.mockReturnValue(20_000);
    storage.set('a', 1, { ttl: 100 });
    storage.set('b', 2, { ttl: 100 });
    nowSpy.mockReturnValue(20_500);
    expect(storage.pruneExpired()).toBe(2);
    expect(storage.getAllKeys()).toEqual(['permanent']);

    // Non-positive TTL deletes immediately
    storage.set('permanent', 'gone', { ttl: 0 });
    expect(storage.has('permanent')).toBe(false);

    nowSpy.mockRestore();
  });

  it('stores and retrieves native binary ArrayBuffer via setBuffer/getBuffer', () => {
    const storage = createStorage({ id: 'v4-binary' });
    storage.clear();

    expect(storage.getBackend()).toBe('mmkv-v4');
    expect(storage.supportsNativeBuffer()).toBe(true);

    const payload = new Uint8Array([10, 20, 30, 40, 255]);
    storage.setBuffer('bin', payload);

    // Mutating caller buffer must not mutate persisted buffer
    payload[0] = 0;

    const restored = storage.getBuffer('bin');
    expect(restored).toBeInstanceOf(Uint8Array);
    expect(Array.from(restored!)).toEqual([10, 20, 30, 40, 255]);
  });

  it('skips redundant storage.get() on set() when no onBeforeSet middleware exists', () => {
    const storage = createStorage({ id: 'v4-fast-write' });
    storage.clear();
    const raw = storage.getRawStorage()!;
    raw.getString.mockClear();

    storage.set('fast', 'hello');
    expect(raw.getString).not.toHaveBeenCalled();

    // Chained middlewares receive transformed value from previous middleware
    const detach1 = storage.use({
      onBeforeSet: (_k, val) => `${val}_1`,
    });
    const detach2 = storage.use({
      onBeforeSet: (_k, val) => `${val}_2`,
    });

    storage.set('chained', 'start');
    expect(storage.get('chained')).toBe('start_1_2');

    detach1();
    detach2();
  });

  it('supports recrypt, trim, getStats, and external native MMKV value-change sync', () => {
    const storage = createStorage({
      id: 'v4-native-ops',
      encryptionKey: 'key-1',
    });
    storage.clear();

    const listener = jest.fn();
    storage.onChange('shared', listener);

    // Self write emits once (not twice from native listener)
    storage.set('shared', 'from-js');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('from-js');

    // External native write (e.g. iOS Widget writing directly to MMKV) notifies JS listeners
    listener.mockClear();
    storage.getRawStorage()!.set('shared', 's:from-widget');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith('from-widget');

    expect(storage.recrypt('key-2')).toBe(true);
    storage.trim();

    const stats = storage.getStats();
    expect(stats.backend).toBe('mmkv-v4');
    expect(stats.encrypted).toBe(true);
    expect(stats.keyCount).toBe(1);
    expect(stats.sizeBytes).toBeGreaterThan(0);

    storage.destroy();
  });

  it('does NOT mutate disk on Store construction and preserves state on validation failure', () => {
    const storage = createStorage({ id: 'v4-store-pure' });
    storage.clear();

    const store = new Store('token', 'default-val', storage);
    expect(store.getValue()).toBe('default-val');
    // Crucial fix: read-only Store construction must NOT write default to disk
    expect(storage.has('token')).toBe(false);

    storage.use(
      createValidatorMiddleware({
        token: (val) => (val !== 'bad' ? true : 'Invalid token'),
      })
    );

    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => store.setValue('bad')).toThrow('Invalid token');
    expect(store.getValue()).toBe('default-val');
    errSpy.mockRestore();

    store.setValue('good');
    expect(store.getValue()).toBe('good');
    expect(storage.get('token')).toBe('good');
    store.dispose();
  });

  it('supports memory backend and custom storage drivers', () => {
    const mem = createStorage({ id: 'mem-test', backend: 'memory' });
    expect(mem.getBackend()).toBe('memory');
    mem.set('k', 42);
    expect(mem.get('k')).toBe(42);
    mem.setBuffer('b', new Uint8Array([1, 2, 3]));
    expect(Array.from(mem.getBuffer('b')!)).toEqual([1, 2, 3]);

    const backing = new Map<string, string>();
    const custom = createStorage({
      id: 'custom-test',
      driver: {
        getString: (k) => backing.get(k),
        set: (k, v) => backing.set(k, String(v)),
        remove: (k) => backing.delete(k),
        contains: (k) => backing.has(k),
        clearAll: () => backing.clear(),
        getAllKeys: () => Array.from(backing.keys()),
      },
    });
    expect(custom.getBackend()).toBe('custom');
    custom.set('hello', 'world');
    expect(custom.get('hello')).toBe('world');
  });

  it('createTypedStorage provides full defaults, setMany, TTL, reset, and onChange', () => {
    const appStore = createTypedStorage(
      {
        theme: 'light' as 'light' | 'dark',
        count: 0,
        user: null as { name: string } | null,
      },
      { id: 'v4-typed', backend: 'memory' }
    );

    expect(appStore.get('theme')).toBe('light');
    expect(appStore.has('theme')).toBe(false);

    const listener = jest.fn();
    const unsub = appStore.onChange('theme', listener);

    appStore.setMany({ theme: 'dark', count: 5 });
    expect(appStore.get('theme')).toBe('dark');
    expect(appStore.get('count')).toBe(5);
    expect(listener).toHaveBeenCalledWith('dark');

    appStore.reset('theme');
    expect(appStore.get('theme')).toBe('light');

    appStore.set('count', 99);
    appStore.resetAll();
    expect(appStore.get('count')).toBe(0);

    unsub();
  });
});
