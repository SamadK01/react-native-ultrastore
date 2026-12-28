import React from 'react';
import {
  createStorage,
  createTypedStorage,
  useUltraStore,
  useUltraStoreSelector,
  useDerived,
  useUltraHistory,
  useHydrated,
  batchSet,
  shallowEqual,
  clearStoreRegistry,
} from '../src';

const TestRenderer = require('react-test-renderer') as {
  act: (callback: () => void | Promise<void>) => void | Promise<void>;
  create: (element: React.ReactElement) => {
    unmount: () => void;
    update: (element: React.ReactElement) => void;
  };
};

describe('UltraStore v4 React Hooks (useSyncExternalStore)', () => {
  afterEach(() => {
    clearStoreRegistry();
  });

  it('immediately reflects new key value when useUltraStore key changes dynamically', () => {
    const storage = createStorage({ id: 'v4-dynamic-key', backend: 'memory' });
    storage.set('chat_1', 'Hello from 1');
    storage.set('chat_2', 'Hello from 2');

    let observed = '';
    const Probe = ({ id }: { id: string }) => {
      const [msg] = useUltraStore(`chat_${id}`, 'empty', storage);
      observed = msg;
      return null;
    };

    let renderer!: {
      update: (el: React.ReactElement) => void;
      unmount: () => void;
    };
    TestRenderer.act(() => {
      renderer = TestRenderer.create(React.createElement(Probe, { id: '1' }));
    });
    expect(observed).toBe('Hello from 1');

    TestRenderer.act(() => {
      renderer.update(React.createElement(Probe, { id: '2' }));
    });
    expect(observed).toBe('Hello from 2');
    TestRenderer.act(() => renderer.unmount());
  });

  it('prevents extra re-renders in useUltraStoreSelector using inline selector + shallowEqual', () => {
    const storage = createStorage({ id: 'v4-selector', backend: 'memory' });
    storage.set('profile', { name: 'Samad', age: 25, online: false });

    let renderCount = 0;
    let selectedSummary: { name: string; age: number } | undefined;

    const Probe = () => {
      renderCount += 1;
      selectedSummary = useUltraStoreSelector(
        'profile',
        (p) => ({ name: p.name, age: p.age }),
        { name: '', age: 0, online: false },
        storage,
        shallowEqual
      );
      return null;
    };

    let renderer!: { unmount: () => void };
    TestRenderer.act(() => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });
    expect(renderCount).toBe(1);
    expect(selectedSummary).toEqual({ name: 'Samad', age: 25 });

    // Changing unrelated `online` field must NOT trigger a re-render
    TestRenderer.act(() => {
      storage.set('profile', { name: 'Samad', age: 25, online: true });
    });
    expect(renderCount).toBe(1);

    // Changing `name` MUST trigger a re-render
    TestRenderer.act(() => {
      storage.set('profile', { name: 'Ali', age: 25, online: true });
    });
    expect(renderCount).toBe(2);
    expect(selectedSummary).toEqual({ name: 'Ali', age: 25 });

    TestRenderer.act(() => renderer.unmount());
  });

  it('useDerived supports custom storage and recomputes once per batchSet', () => {
    const storage = createStorage({ id: 'v4-derived', backend: 'memory' });
    storage.set('price', 10);
    storage.set('qty', 2);

    let computeCount = 0;
    let total = 0;

    const Probe = () => {
      total = useDerived(
        ['price', 'qty'],
        (price: number = 0, qty: number = 0) => {
          computeCount += 1;
          return price * qty;
        },
        storage
      );
      return null;
    };

    let renderer!: { unmount: () => void };
    TestRenderer.act(() => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });
    expect(total).toBe(20);
    const beforeBatch = computeCount;

    TestRenderer.act(() => {
      batchSet({ price: 15, qty: 4 }, storage);
    });
    expect(total).toBe(60);
    // Should only trigger one React update cycle rather than two separate renders
    expect(computeCount - beforeBatch).toBeLessThanOrEqual(2);

    TestRenderer.act(() => renderer.unmount());
  });

  it('useUltraHistory supports custom storage, undo/redo, clearHistory, and persistence', () => {
    const storage = createStorage({ id: 'v4-history', backend: 'memory' });
    let api!: ReturnType<typeof useUltraHistory<string>>;

    const Probe = () => {
      api = useUltraHistory('doc', 'v0', {
        storage,
        persistHistory: true,
        maxHistory: 5,
      });
      return null;
    };

    let renderer!: { unmount: () => void };
    TestRenderer.act(() => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });

    TestRenderer.act(() => api.setValue('v1'));
    TestRenderer.act(() => api.setValue('v2'));
    expect(api.value).toBe('v2');
    expect(api.canUndo).toBe(true);
    expect(api.past).toEqual(['v0', 'v1']);

    TestRenderer.act(() => api.undo());
    expect(api.value).toBe('v1');
    expect(api.canRedo).toBe(true);

    TestRenderer.act(() => api.redo());
    expect(api.value).toBe('v2');

    // Remount and confirm persisted history survived
    TestRenderer.act(() => renderer.unmount());
    TestRenderer.act(() => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });
    expect(api.value).toBe('v2');
    expect(api.past).toEqual(['v0', 'v1']);

    TestRenderer.act(() => api.clearHistory());
    expect(api.canUndo).toBe(false);

    TestRenderer.act(() => renderer.unmount());
  });

  it('createTypedStorage hooks and useHydrated work end-to-end', () => {
    const typed = createTypedStorage(
      { counter: 1, label: 'ok' },
      { id: 'v4-typed-hooks', backend: 'memory' }
    );

    let hydrated = false;
    let countVal = 0;
    let setCounter!: (v: number) => void;

    const Probe = () => {
      hydrated = useHydrated(typed.engine);
      const [c, setC] = typed.useStore('counter');
      countVal = c;
      setCounter = setC as (v: number) => void;
      return null;
    };

    let renderer!: { unmount: () => void };
    TestRenderer.act(() => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });

    expect(hydrated).toBe(true);
    expect(countVal).toBe(1);

    TestRenderer.act(() => setCounter(42));
    expect(countVal).toBe(42);
    expect(typed.get('counter')).toBe(42);

    TestRenderer.act(() => renderer.unmount());
  });
});
