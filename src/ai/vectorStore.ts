/**
 * UltraStore On-Device VectorStore (v4.0)
 * - Native MMKV v4 ArrayBuffer binary storage (zero Base64 on native; automatic Base64 fallback on Web/AsyncStorage)
 * - Pre-computed inverse L2 norms for ~2x faster cosine similarity search
 * - Dedicated namespace key index (no full-database getAllKeys() scan per query)
 * - Metadata attachment, where/predicate filtering, minScore / maxDistance thresholds, batch upserts
 */

import { defaultStorage, StorageEngine } from '../storage';

const isValidVector = (value: unknown): value is Float32Array => {
  if (!(value instanceof Float32Array) || value.length === 0) {
    return false;
  }
  for (let i = 0; i < value.length; i += 1) {
    if (!Number.isFinite(value[i])) {
      return false;
    }
  }
  return true;
};

const isValidKey = (key: string): boolean => key.length > 0;

const computeInvNorm = (v: Float32Array): number => {
  let normSq = 0;
  for (let i = 0; i < v.length; i += 1) {
    const x = v[i];
    normSq += x * x;
  }
  return normSq === 0 ? 0 : 1 / Math.sqrt(normSq);
};

export function float32ArrayToBase64(array: Float32Array): string {
  if (!isValidVector(array)) {
    return '';
  }

  try {
    const bytes = new Uint8Array(
      array.buffer,
      array.byteOffset,
      array.byteLength
    );
    const g = globalThis as Record<string, any>;
    if (typeof g.Buffer !== 'undefined') {
      return g.Buffer.from(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength
      ).toString('base64');
    }

    const CHUNK = 0x8000;
    const parts: string[] = [];
    for (let i = 0; i < bytes.byteLength; i += CHUNK) {
      const sub = bytes.subarray(i, Math.min(i + CHUNK, bytes.byteLength));
      parts.push(String.fromCharCode.apply(null, sub as unknown as number[]));
    }
    const binary = parts.join('');
    if (typeof g.btoa === 'function') {
      return g.btoa(binary);
    }
    return binary;
  } catch {
    return '';
  }
}

export function base64ToFloat32Array(base64: string): Float32Array {
  if (typeof base64 !== 'string' || base64.length === 0) {
    return new Float32Array();
  }

  try {
    const g = globalThis as Record<string, any>;
    let bytes: Uint8Array;

    if (typeof g.Buffer !== 'undefined') {
      const buf = g.Buffer.from(base64, 'base64');
      // Guard against non-base64 garbage strings that Buffer.from silently ignores
      if (
        buf.byteLength === 0 ||
        !/^[A-Za-z0-9+/]*={0,2}$/.test(base64.trim())
      ) {
        return new Float32Array();
      }
      bytes = new Uint8Array(
        buf.buffer,
        buf.byteOffset,
        buf.byteLength
      ).slice();
    } else if (typeof g.atob === 'function') {
      const binary: string = g.atob(base64);
      bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
    } else {
      bytes = new Uint8Array(base64.length);
      for (let i = 0; i < base64.length; i += 1) {
        bytes[i] = base64.charCodeAt(i);
      }
    }

    if (
      bytes.byteLength === 0 ||
      bytes.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0
    ) {
      return new Float32Array();
    }

    return new Float32Array(
      bytes.buffer,
      bytes.byteOffset,
      bytes.byteLength / 4
    );
  } catch {
    return new Float32Array();
  }
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  if (!isValidVector(a) || !isValidVector(b) || a.length !== b.length) {
    return 0;
  }

  const invNormA = computeInvNorm(a);
  const invNormB = computeInvNorm(b);
  if (invNormA === 0 || invNormB === 0) {
    return 0;
  }

  let dot = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
  }
  return dot * invNormA * invNormB;
}

export function euclideanDistance(a: Float32Array, b: Float32Array): number {
  if (!isValidVector(a) || !isValidVector(b) || a.length !== b.length) {
    return Infinity;
  }

  return euclideanDistanceUnchecked(a, b);
}

const euclideanDistanceUnchecked = (
  a: Float32Array,
  b: Float32Array
): number => {
  let squaredDistance = 0;
  for (let i = 0; i < a.length; i += 1) {
    const diff = a[i] - b[i];
    squaredDistance += diff * diff;
  }
  return Math.sqrt(squaredDistance);
};

export interface VectorSearchResult<M = Record<string, any>> {
  key: string;
  score: number;
  vector: Float32Array;
  metadata?: M;
}

export interface VectorDistanceResult<M = Record<string, any>> {
  key: string;
  distance: number;
  vector: Float32Array;
  metadata?: M;
}

export interface VectorSearchOptions<M = Record<string, any>> {
  /** Minimum cosine similarity score threshold (results below this are skipped) */
  minScore?: number;
  /** Filter candidates by metadata or key before scoring */
  filter?: (metadata: M | undefined, key: string) => boolean;
}

export interface VectorDistanceOptions<M = Record<string, any>> {
  /** Maximum Euclidean distance threshold (results above this are skipped) */
  maxDistance?: number;
  /** Filter candidates by metadata or key before scoring */
  filter?: (metadata: M | undefined, key: string) => boolean;
}

export interface VectorBatchEntry<M = Record<string, any>> {
  key: string;
  vector: Float32Array;
  metadata?: M;
}

interface CachedVectorEntry<M> {
  vector: Float32Array;
  invNorm: number;
  metadata?: M;
  hasLoadedMeta: boolean;
}

export class VectorStore<M = Record<string, any>> {
  private readonly storage: StorageEngine;
  private readonly prefix: string;
  private readonly metaPrefix: string;
  private readonly indexKey: string;
  private readonly vectorCache = new Map<string, CachedVectorEntry<M>>();
  private keyIndex: Set<string> | null = null;
  private indexUnsub: (() => void) | null = null;

  constructor(
    storage: StorageEngine = defaultStorage,
    namespace: string = 'vectors'
  ) {
    const ns = namespace || 'vectors';
    this.storage = storage;
    this.prefix = `__vec_${ns}__`;
    this.metaPrefix = `__vecmeta_${ns}__`;
    this.indexKey = `__vecidx_${ns}__`;
  }

  /**
   * Detach internal storage listeners and clear decoded memory cache.
   */
  dispose(): void {
    if (this.indexUnsub) {
      this.indexUnsub();
      this.indexUnsub = null;
    }
    this.vectorCache.clear();
    this.keyIndex = null;
  }

  /**
   * Store a Float32Array embedding (with optional metadata).
   * Uses native MMKV v4 ArrayBuffer when available, avoiding Base64 overhead.
   */
  setVector(key: string, vector: Float32Array, metadata?: M): void {
    if (!isValidKey(key) || !isValidVector(vector)) {
      return;
    }

    const ownedVector = new Float32Array(vector);
    const bytes = new Uint8Array(
      ownedVector.buffer,
      ownedVector.byteOffset,
      ownedVector.byteLength
    );

    this.storage.setBuffer(`${this.prefix}${key}`, bytes);

    if (metadata !== undefined) {
      this.storage.set(`${this.metaPrefix}${key}`, metadata);
    } else if (this.storage.has(`${this.metaPrefix}${key}`)) {
      this.storage.delete(`${this.metaPrefix}${key}`);
    }

    const index = this.ensureKeyIndex();
    if (!index.has(key)) {
      index.add(key);
      this.persistKeyIndex(index);
    }

    this.vectorCache.set(key, {
      vector: ownedVector,
      invNorm: computeInvNorm(ownedVector),
      metadata,
      hasLoadedMeta: true,
    });
  }

  /**
   * Batch insert multiple vectors and persist the namespace index once.
   */
  setVectors(entries: ReadonlyArray<VectorBatchEntry<M>>): void {
    if (entries.length === 0) {
      return;
    }

    const index = this.ensureKeyIndex();
    let indexChanged = false;

    for (let i = 0; i < entries.length; i += 1) {
      const { key, vector, metadata } = entries[i];
      if (!isValidKey(key) || !isValidVector(vector)) {
        continue;
      }

      const ownedVector = new Float32Array(vector);
      const bytes = new Uint8Array(
        ownedVector.buffer,
        ownedVector.byteOffset,
        ownedVector.byteLength
      );
      this.storage.setBuffer(`${this.prefix}${key}`, bytes);

      if (metadata !== undefined) {
        this.storage.set(`${this.metaPrefix}${key}`, metadata);
      }

      if (!index.has(key)) {
        index.add(key);
        indexChanged = true;
      }

      this.vectorCache.set(key, {
        vector: ownedVector,
        invNorm: computeInvNorm(ownedVector),
        metadata,
        hasLoadedMeta: true,
      });
    }

    if (indexChanged) {
      this.persistKeyIndex(index);
    }
  }

  getVector(key: string): Float32Array | null {
    if (!isValidKey(key)) {
      return null;
    }

    const entry = this.getCachedEntry(key);
    return entry ? new Float32Array(entry.vector) : null;
  }

  getMetadata(key: string): M | undefined {
    if (!isValidKey(key)) {
      return undefined;
    }
    const cached = this.vectorCache.get(key);
    if (cached && cached.hasLoadedMeta) {
      return cached.metadata;
    }
    const meta = this.storage.get<M>(`${this.metaPrefix}${key}`);
    if (cached) {
      cached.metadata = meta;
      cached.hasLoadedMeta = true;
    }
    return meta;
  }

  deleteVector(key: string): void {
    if (!isValidKey(key)) {
      return;
    }

    this.vectorCache.delete(key);
    this.storage.delete(`${this.prefix}${key}`);
    this.storage.delete(`${this.metaPrefix}${key}`);

    const index = this.ensureKeyIndex();
    if (index.delete(key)) {
      this.persistKeyIndex(index);
    }
  }

  /**
   * Release decoded in-memory vector cache without deleting persisted vectors.
   */
  clearCache(): void {
    this.vectorCache.clear();
  }

  /**
   * Delete all vectors and metadata in this namespace.
   */
  clear(): void {
    const keys = this.listKeys();
    for (let i = 0; i < keys.length; i += 1) {
      this.storage.delete(`${this.prefix}${keys[i]}`);
      this.storage.delete(`${this.metaPrefix}${keys[i]}`);
    }
    this.storage.delete(this.indexKey);
    this.vectorCache.clear();
    this.keyIndex = new Set();
  }

  /**
   * Number of vectors stored in this namespace.
   */
  count(): number {
    return this.ensureKeyIndex().size;
  }

  /**
   * List all vector keys in this namespace.
   */
  listKeys(): string[] {
    return Array.from(this.ensureKeyIndex());
  }

  /**
   * Top-K cosine similarity search using pre-computed inverse norms.
   */
  searchSimilar(
    queryVector: Float32Array,
    topK: number = 5,
    options: VectorSearchOptions<M> = {}
  ): VectorSearchResult<M>[] {
    if (!isValidVector(queryVector)) {
      return [];
    }

    const limit = normalizeTopK(topK);
    if (limit === 0) {
      return [];
    }

    const { minScore, filter } = options;
    const queryInvNorm = computeInvNorm(queryVector);
    const queryLen = queryVector.length;
    const results: VectorSearchResult<M>[] = [];

    for (const key of this.ensureKeyIndex()) {
      const entry = this.getCachedEntry(key);
      if (!entry || entry.vector.length !== queryLen) {
        continue;
      }

      if (filter) {
        const meta = this.getEntryMetadata(key, entry);
        if (!filter(meta, key)) {
          continue;
        }
      }

      let score = 0;
      if (queryInvNorm !== 0 && entry.invNorm !== 0) {
        const vec = entry.vector;
        let dot = 0;
        for (let i = 0; i < queryLen; i += 1) {
          dot += queryVector[i] * vec[i];
        }
        score = dot * queryInvNorm * entry.invNorm;
      }

      if (minScore !== undefined && score < minScore) {
        continue;
      }

      const meta = this.getEntryMetadata(key, entry);
      insertByScore(
        results,
        {
          key,
          score,
          vector: entry.vector,
          ...(meta !== undefined ? { metadata: meta } : {}),
        },
        limit
      );
    }

    return results.map((item) => ({
      ...item,
      vector: new Float32Array(item.vector),
    }));
  }

  /**
   * Top-K nearest neighbors by Euclidean distance.
   */
  searchNearest(
    queryVector: Float32Array,
    topK: number = 5,
    options: VectorDistanceOptions<M> = {}
  ): VectorDistanceResult<M>[] {
    if (!isValidVector(queryVector)) {
      return [];
    }

    const limit = normalizeTopK(topK);
    if (limit === 0) {
      return [];
    }

    const { maxDistance, filter } = options;
    const queryLen = queryVector.length;
    const results: VectorDistanceResult<M>[] = [];

    for (const key of this.ensureKeyIndex()) {
      const entry = this.getCachedEntry(key);
      if (!entry || entry.vector.length !== queryLen) {
        continue;
      }

      if (filter) {
        const meta = this.getEntryMetadata(key, entry);
        if (!filter(meta, key)) {
          continue;
        }
      }

      const distance = euclideanDistanceUnchecked(queryVector, entry.vector);
      if (maxDistance !== undefined && distance > maxDistance) {
        continue;
      }

      const meta = this.getEntryMetadata(key, entry);
      insertByDistance(
        results,
        {
          key,
          distance,
          vector: entry.vector,
          ...(meta !== undefined ? { metadata: meta } : {}),
        },
        limit
      );
    }

    return results.map((item) => ({
      ...item,
      vector: new Float32Array(item.vector),
    }));
  }

  private ensureKeyIndex(): Set<string> {
    if (!this.indexUnsub) {
      this.indexUnsub = this.storage.onChange(this.indexKey, (val) => {
        if (val === undefined) {
          this.vectorCache.clear();
          this.keyIndex = null;
        }
      });
    }

    if (this.keyIndex) {
      return this.keyIndex;
    }

    const saved = this.storage.get<unknown>(this.indexKey);
    if (Array.isArray(saved)) {
      this.keyIndex = new Set(
        saved.filter((k): k is string => typeof k === 'string' && k.length > 0)
      );
      return this.keyIndex;
    }

    // One-time scan fallback for v3 data or externally written keys
    const scanned = new Set<string>();
    try {
      const allKeys = this.storage.getAllKeys();
      for (let i = 0; i < allKeys.length; i += 1) {
        const rawKey = allKeys[i];
        if (rawKey.startsWith(this.prefix)) {
          scanned.add(rawKey.slice(this.prefix.length));
        }
      }
    } catch {
      // Ignore storage read errors
    }

    this.keyIndex = scanned;
    if (scanned.size > 0) {
      this.persistKeyIndex(scanned);
    }
    return this.keyIndex;
  }

  private persistKeyIndex(index: Set<string>): void {
    this.storage.set(this.indexKey, Array.from(index));
  }

  private getEntryMetadata(
    key: string,
    entry: CachedVectorEntry<M>
  ): M | undefined {
    if (!entry.hasLoadedMeta) {
      entry.metadata = this.storage.get<M>(`${this.metaPrefix}${key}`);
      entry.hasLoadedMeta = true;
    }
    return entry.metadata;
  }

  private getCachedEntry(key: string): CachedVectorEntry<M> | null {
    const cached = this.vectorCache.get(key);
    if (cached) {
      return cached;
    }

    const fullKey = `${this.prefix}${key}`;

    // 1. Try native binary ArrayBuffer path (v4)
    try {
      const rawBytes = this.storage.getBuffer(fullKey);
      if (
        rawBytes &&
        rawBytes.byteLength > 0 &&
        rawBytes.byteLength % Float32Array.BYTES_PER_ELEMENT === 0
      ) {
        const aligned =
          rawBytes.byteOffset % 4 === 0 ? rawBytes : rawBytes.slice();
        const vector = new Float32Array(
          aligned.buffer,
          aligned.byteOffset,
          aligned.byteLength / 4
        );
        if (isValidVector(vector)) {
          const entry: CachedVectorEntry<M> = {
            vector,
            invNorm: computeInvNorm(vector),
            hasLoadedMeta: false,
          };
          this.vectorCache.set(key, entry);
          return entry;
        }
      }
    } catch {
      // Fall through to legacy Base64 path
    }

    // 2. Legacy v3 Base64 string fallback (`v:<base64>`)
    try {
      const raw = this.storage.get<string>(fullKey);
      if (typeof raw !== 'string' || raw.length === 0) {
        return null;
      }
      const vector = base64ToFloat32Array(
        raw.startsWith('v:') ? raw.slice(2) : raw
      );
      if (!isValidVector(vector)) {
        return null;
      }
      const entry: CachedVectorEntry<M> = {
        vector,
        invNorm: computeInvNorm(vector),
        hasLoadedMeta: false,
      };
      this.vectorCache.set(key, entry);
      return entry;
    } catch {
      return null;
    }
  }
}

const normalizeTopK = (topK: number): number => {
  if (!Number.isFinite(topK)) {
    return 0;
  }
  return Math.max(0, Math.floor(topK));
};

const insertByScore = <M>(
  results: VectorSearchResult<M>[],
  result: VectorSearchResult<M>,
  limit: number
): void => {
  let index = results.length;
  while (index > 0 && results[index - 1].score < result.score) {
    index -= 1;
  }
  results.splice(index, 0, result);
  if (results.length > limit) {
    results.pop();
  }
};

const insertByDistance = <M>(
  results: VectorDistanceResult<M>[],
  result: VectorDistanceResult<M>,
  limit: number
): void => {
  let index = results.length;
  while (index > 0 && results[index - 1].distance > result.distance) {
    index -= 1;
  }
  results.splice(index, 0, result);
  if (results.length > limit) {
    results.pop();
  }
};

export function searchSimilarVectors<M = Record<string, any>>(
  queryVector: Float32Array,
  topK: number = 5,
  storage: StorageEngine = defaultStorage,
  namespace: string = 'vectors',
  options?: VectorSearchOptions<M>
): VectorSearchResult<M>[] {
  return new VectorStore<M>(storage, namespace).searchSimilar(
    queryVector,
    topK,
    options
  );
}
