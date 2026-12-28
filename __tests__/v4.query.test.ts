import React from 'react';
import { createStorage } from '../src';
import {
  useUltraQuery,
  useUltraMutation,
  OfflineMutationQueue,
  setQueryData,
  getQueryData,
  invalidateQueries,
  prefetchQuery,
} from '../src/query';

const TestRenderer = require('react-test-renderer') as {
  act: (callback: () => void | Promise<void>) => void | Promise<void>;
  create: (element: React.ReactElement) => {
    unmount: () => void;
    update: (element: React.ReactElement) => void;
  };
};

describe('UltraStore v4 Query, Mutation & Offline Queue', () => {
  it('deduplicates concurrent requests across components and syncs results live', async () => {
    const storage = createStorage({ id: 'v4-query-dedupe', backend: 'memory' });
    let resolveFetch!: (val: { name: string }) => void;
    const fetcher = jest.fn(
      () =>
        new Promise<{ name: string }>((resolve) => {
          resolveFetch = resolve;
        })
    );

    let dataA: { name: string } | undefined;
    let dataB: { name: string } | undefined;

    const CompA = () => {
      dataA = useUltraQuery('shared_user', fetcher, { storage }).data;
      return null;
    };
    const CompB = () => {
      dataB = useUltraQuery('shared_user', fetcher, { storage }).data;
      return null;
    };

    let renderer!: { unmount: () => void };
    await TestRenderer.act(async () => {
      renderer = TestRenderer.create(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(CompA),
          React.createElement(CompB)
        )
      );
    });

    expect(fetcher).toHaveBeenCalledTimes(1);

    await TestRenderer.act(async () => {
      resolveFetch({ name: 'Samad' });
    });

    expect(dataA).toEqual({ name: 'Samad' });
    expect(dataB).toEqual({ name: 'Samad' });
    expect(getQueryData('shared_user', storage)).toEqual({ name: 'Samad' });

    TestRenderer.act(() => renderer.unmount());
  });

  it('switches immediately to cached data when queryKey changes (no stale previous-key bug)', async () => {
    const storage = createStorage({ id: 'v4-query-switch', backend: 'memory' });
    setQueryData('user_1', 'Alice', storage);
    setQueryData('user_2', 'Bob', storage);

    let currentData: string | undefined;
    const fetcher = jest.fn(async () => 'Network');

    const Probe = ({ id }: { id: string }) => {
      currentData = useUltraQuery(id, fetcher, {
        storage,
        staleTime: 60_000,
      }).data;
      return null;
    };

    let renderer!: {
      update: (el: React.ReactElement) => void;
      unmount: () => void;
    };
    await TestRenderer.act(async () => {
      renderer = TestRenderer.create(
        React.createElement(Probe, { id: 'user_1' })
      );
    });
    expect(currentData).toBe('Alice');

    await TestRenderer.act(async () => {
      renderer.update(React.createElement(Probe, { id: 'user_2' }));
    });
    expect(currentData).toBe('Bob');
    expect(fetcher).not.toHaveBeenCalled();

    TestRenderer.act(() => renderer.unmount());
  });

  it('supports retry, prefetchQuery, select, and invalidateQueries', async () => {
    const storage = createStorage({ id: 'v4-query-retry', backend: 'memory' });
    let attempts = 0;
    const result = await prefetchQuery(
      'flaky',
      async () => {
        attempts += 1;
        if (attempts < 2) {
          throw new Error('temporary error');
        }
        return { value: 123 };
      },
      { storage, retry: 2, retryDelay: 5 }
    );

    expect(attempts).toBe(2);
    expect(result).toEqual({ value: 123 });
    expect(getQueryData('flaky', storage)).toEqual({ value: 123 });

    invalidateQueries('flaky', storage);
    expect(getQueryData('flaky', storage)).toBeUndefined();
  });

  it('useUltraMutation handles optimistic updates, rollback on error, and offline queuing', async () => {
    const storage = createStorage({ id: 'v4-mutation', backend: 'memory' });
    const queue = new OfflineMutationQueue(storage);
    setQueryData('todos', ['item1'], storage);

    let mutation!: ReturnType<
      typeof useUltraMutation<string, string, string[]>
    >;

    const Probe = () => {
      mutation = useUltraMutation<string, string, string[]>(
        async (title) => {
          if (title === 'fail') {
            throw new Error('Validation failed');
          }
          if (title === 'offline') {
            throw new Error('Network request failed');
          }
          return `saved:${title}`;
        },
        {
          storage,
          onMutate: (title) => {
            const prev = getQueryData<string[]>('todos', storage) || [];
            setQueryData('todos', [...prev, title], storage);
            return prev;
          },
          onError: (_err, _vars, prev) => {
            if (prev) {
              setQueryData('todos', prev, storage);
            }
          },
          offlineQueue: {
            queue,
            type: 'addTodo',
          },
        }
      );
      return null;
    };

    let renderer!: { unmount: () => void };
    TestRenderer.act(() => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });

    // 1. Validation error rolls back optimistic cache
    await TestRenderer.act(async () => {
      await expect(mutation.mutateAsync('fail')).rejects.toThrow(
        'Validation failed'
      );
    });
    expect(getQueryData('todos', storage)).toEqual(['item1']);

    // 2. Network error automatically persists into OfflineMutationQueue
    await TestRenderer.act(async () => {
      await mutation.mutateAsync('offline');
    });
    expect(mutation.isQueued).toBe(true);
    expect(queue.size()).toBe(1);

    // 3. Replaying queue with a new OfflineMutationQueue instance (simulating app restart)
    const replayed: string[] = [];
    const restartedQueue = new OfflineMutationQueue(storage);
    restartedQueue.registerHandler<string>('addTodo', async (payload) => {
      replayed.push(payload);
    });

    const summary = await restartedQueue.flush();
    expect(summary).toEqual({
      processed: 1,
      succeeded: 1,
      failed: 0,
      remaining: 0,
    });
    expect(replayed).toEqual(['offline']);

    TestRenderer.act(() => renderer.unmount());
  });
});
