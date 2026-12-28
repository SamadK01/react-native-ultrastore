import { createStorage } from '../src';
import { createUltraZustandStorage } from '../src/zustand';
import {
  createUltraTanStackPersister,
  createUltraTanStackStorage,
} from '../src/adapters/tanstack';
import { createUltraJotaiStorage } from '../src/adapters/jotai';
import { createUltraReduxStorage } from '../src/adapters/redux';

describe('UltraStore v4 Ecosystem Adapters', () => {
  it('Zustand adapter avoids double JSON parse/stringify and reads legacy v3 objects', () => {
    const storage = createStorage({ id: 'v4-zustand', backend: 'memory' });
    const adapter = createUltraZustandStorage(storage);

    const payload = JSON.stringify({ state: { count: 7 }, version: 0 });
    adapter.setItem('app-store', payload);

    // Must be persisted as raw string (not re-parsed into an object)
    expect(typeof storage.get('app-store')).toBe('string');
    expect(adapter.getItem('app-store')).toBe(payload);

    // Legacy v3 compatibility: if an object was saved directly, still returns JSON string
    storage.set('legacy-store', { state: { legacy: true }, version: 0 });
    expect(adapter.getItem('legacy-store')).toBe(
      JSON.stringify({ state: { legacy: true }, version: 0 })
    );

    adapter.removeItem('app-store');
    expect(adapter.getItem('app-store')).toBeNull();
  });

  it('TanStack Query persister & sync storage persist, restore, respect TTL, and remove', () => {
    const storage = createStorage({ id: 'v4-tanstack', backend: 'memory' });
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000);

    const persister = createUltraTanStackPersister<{ queries: string[] }>({
      storage,
      ttl: 10_000,
    });

    persister.persistClient({ queries: ['users', 'posts'] });
    expect(persister.restoreClient()).toEqual({ queries: ['users', 'posts'] });

    // Expired TTL returns undefined
    nowSpy.mockReturnValue(15_000);
    expect(persister.restoreClient()).toBeUndefined();

    // Sync storage helper
    const syncStorage = createUltraTanStackStorage(storage);
    syncStorage.setItem('q', '{"ok":true}');
    expect(syncStorage.getItem('q')).toBe('{"ok":true}');
    syncStorage.removeItem('q');
    expect(syncStorage.getItem('q')).toBeNull();

    nowSpy.mockRestore();
  });

  it('Jotai adapter supports getItem, setItem, removeItem, and live subscribe', () => {
    const storage = createStorage({ id: 'v4-jotai', backend: 'memory' });
    const jotaiStorage = createUltraJotaiStorage<string>(storage);

    expect(jotaiStorage.getItem('theme', 'light')).toBe('light');

    const cb = jest.fn();
    const unsub = jotaiStorage.subscribe('theme', cb, 'light');

    jotaiStorage.setItem('theme', 'dark');
    expect(jotaiStorage.getItem('theme', 'light')).toBe('dark');
    expect(cb).toHaveBeenCalledWith('dark');

    jotaiStorage.removeItem('theme');
    expect(cb).toHaveBeenCalledWith('light');
    unsub();
  });

  it('Redux Persist adapter resolves getItem, setItem, removeItem via Promises', async () => {
    const storage = createStorage({ id: 'v4-redux', backend: 'memory' });
    const reduxStorage = createUltraReduxStorage(storage);

    await reduxStorage.setItem('persist:root', '{"auth":"ok"}');
    await expect(reduxStorage.getItem('persist:root')).resolves.toBe(
      '{"auth":"ok"}'
    );

    await reduxStorage.removeItem('persist:root');
    await expect(reduxStorage.getItem('persist:root')).resolves.toBeNull();
  });
});
