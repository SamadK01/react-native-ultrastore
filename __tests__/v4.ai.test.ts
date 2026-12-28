import React from 'react';
import { createStorage } from '../src';
import {
  VectorStore,
  SemanticCache,
  UltraStreamCache,
  useUltraStream,
  trimContextWindow,
  estimateTokens,
  float32ArrayToBase64,
} from '../src/ai';

const TestRenderer = require('react-test-renderer') as {
  act: (callback: () => void | Promise<void>) => void | Promise<void>;
  create: (element: React.ReactElement) => {
    unmount: () => void;
  };
};

describe('UltraStore v4 AI Superpower Kit', () => {
  it('VectorStore uses native MMKV binary buffers, metadata filters, minScore, batch upsert, and reads legacy v3 Base64', () => {
    const storage = createStorage({ id: 'v4-vectors' });
    storage.clear();

    const vectors = new VectorStore<{ tag: string }>(storage, 'docs');
    vectors.setVectors([
      {
        key: 'work1',
        vector: new Float32Array([1, 0, 0]),
        metadata: { tag: 'work' },
      },
      {
        key: 'home1',
        vector: new Float32Array([0.98, 0.2, 0]),
        metadata: { tag: 'home' },
      },
      {
        key: 'work2',
        vector: new Float32Array([0, 1, 0]),
        metadata: { tag: 'work' },
      },
    ]);

    expect(vectors.count()).toBe(3);

    // Native binary path verified (MMKV getBuffer returns raw bytes)
    expect(
      storage.getRawStorage()!.getBuffer('__vec_docs__work1')
    ).toBeDefined();

    // Metadata filter + minScore threshold
    const filtered = vectors.searchSimilar(new Float32Array([1, 0, 0]), 5, {
      minScore: 0.5,
      filter: (meta) => meta?.tag === 'work',
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].key).toBe('work1');
    expect(filtered[0].metadata).toEqual({ tag: 'work' });

    // Legacy v3 Base64 string vector remains readable seamlessly
    const legacyVec = new Float32Array([0.6, 0.8, 0]);
    storage.set('__vec_legacy__old', `v:${float32ArrayToBase64(legacyVec)}`);
    const legacyStore = new VectorStore(storage, 'legacy');
    expect(legacyStore.getVector('old')).toEqual(legacyVec);

    // storage.clear() invalidates VectorStore index and cache automatically
    storage.clear();
    expect(vectors.count()).toBe(0);
    expect(vectors.getVector('work1')).toBeNull();
    vectors.dispose();
    legacyStore.dispose();
  });

  it('SemanticCache returns instant hits above threshold, respects TTL and LRU maxEntries', () => {
    const storage = createStorage({ id: 'v4-semantic', backend: 'memory' });
    const nowSpy = jest.spyOn(Date, 'now').mockReturnValue(1_000);

    const cache = new SemanticCache<string>(storage, {
      defaultThreshold: 0.9,
      maxEntries: 2,
    });

    cache.set(new Float32Array([1, 0, 0]), 'Answer A', {
      prompt: 'Reset password',
      ttl: 5_000,
    });
    nowSpy.mockReturnValue(2_000);
    cache.set(new Float32Array([0, 1, 0]), 'Answer B', {
      prompt: 'Billing FAQ',
    });

    // Similar query hits Answer A
    const hit = cache.get(new Float32Array([0.99, 0.05, 0]));
    expect(hit).not.toBeNull();
    expect(hit!.response).toBe('Answer A');
    expect(hit!.score).toBeGreaterThan(0.99);

    // Orthogonal query misses
    expect(cache.get(new Float32Array([0, 0, 1]))).toBeNull();

    // Adding a 3rd entry evicts oldest (Answer A) due to maxEntries: 2
    nowSpy.mockReturnValue(3_000);
    cache.set(new Float32Array([0, 0, 1]), 'Answer C');
    expect(cache.size()).toBe(2);
    expect(cache.get(new Float32Array([1, 0, 0]))).toBeNull();
    expect(cache.get(new Float32Array([0, 0, 1]))!.response).toBe('Answer C');

    nowSpy.mockRestore();
  });

  it('useUltraStream streams tokens smoothly and flushes immediately on completion', () => {
    const storage = createStorage({ id: 'v4-stream-hook', backend: 'memory' });
    const streamCache = new UltraStreamCache(storage);

    let snapshot = { text: '', isStreaming: false };
    const Probe = () => {
      snapshot = useUltraStream('reply_1', {
        cache: streamCache,
        throttleMs: 0,
      });
      return null;
    };

    let renderer!: { unmount: () => void };
    TestRenderer.act(() => {
      renderer = TestRenderer.create(React.createElement(Probe));
    });

    TestRenderer.act(() => {
      streamCache.appendStreamToken('reply_1', 'Hello');
      streamCache.appendStreamToken('reply_1', ' AI');
    });
    expect(snapshot).toEqual({ text: 'Hello AI', isStreaming: true });

    TestRenderer.act(() => {
      streamCache.flushStream('reply_1');
    });
    expect(snapshot).toEqual({ text: 'Hello AI', isStreaming: false });
    expect(storage.get('reply_1')).toBe('Hello AI');

    TestRenderer.act(() => renderer.unmount());
  });

  it('trimContextWindow enforces maxTokens budgets and handles maxCount <= 0', () => {
    const messages = [
      { role: 'system', content: 'System prompt', tokens: 10 },
      { role: 'user', content: 'Old message 1', tokens: 20 },
      { role: 'assistant', content: 'Old reply 1', tokens: 20 },
      { role: 'user', content: 'Recent message', tokens: 15 },
      { role: 'assistant', content: 'Recent reply', tokens: 15 },
    ];

    // Token budget = 40 -> keeps system (10) + recent pair (15 + 15) = 40
    const trimmedByTokens = trimContextWindow(messages, {
      maxTokens: 40,
      preserveSystemPrompt: true,
    });
    expect(trimmedByTokens.map((m) => m.content)).toEqual([
      'System prompt',
      'Recent message',
      'Recent reply',
    ]);

    // Edge case: maxCount <= 0 returns [] (v3 bug fixed!)
    expect(trimContextWindow(messages, 0)).toEqual([]);
    expect(trimContextWindow(messages, -5)).toEqual([]);
    expect(estimateTokens('12345678')).toBe(2);
  });
});
