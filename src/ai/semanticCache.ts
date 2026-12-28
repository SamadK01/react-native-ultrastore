/**
 * SemanticCache (v4.0)
 * Embedding-based on-device LLM response cache with TTL & LRU eviction.
 * Serve instant (<2ms), $0 responses when users ask semantically similar prompts.
 */

import { defaultStorage, type StorageEngine } from '../storage';
import { VectorStore } from './vectorStore';

export interface SemanticCacheOptions {
  /** Storage namespace. Default: 'semantic_cache' */
  namespace?: string;
  /** Minimum cosine similarity (0..1) required for a cache hit. Default: 0.92 */
  defaultThreshold?: number;
  /** Default time-to-live in ms (undefined = no expiry) */
  defaultTtl?: number;
  /** Maximum cached entries before oldest entries are evicted. Default: 200 */
  maxEntries?: number;
}

export interface SemanticCacheSetOptions<M = Record<string, any>> {
  key?: string;
  prompt?: string;
  ttl?: number;
  metadata?: M;
}

export interface SemanticCacheGetOptions<M = Record<string, any>> {
  /** Override similarity threshold for this lookup */
  threshold?: number;
  /** Filter cached entries by custom metadata */
  filter?: (metadata: M | undefined, key: string) => boolean;
}

export interface SemanticCacheHit<T = string, M = Record<string, any>> {
  key: string;
  score: number;
  response: T;
  prompt?: string;
  metadata?: M;
  createdAt: number;
}

interface StoredSemanticEntry<T, M> {
  response: T;
  prompt?: string;
  metadata?: M;
  createdAt: number;
  expiresAt?: number;
}

let semanticIdCounter = 0;

export class SemanticCache<T = string, M = Record<string, any>> {
  private readonly vectors: VectorStore<StoredSemanticEntry<T, M>>;
  private readonly defaultThreshold: number;
  private readonly defaultTtl?: number;
  private readonly maxEntries: number;

  constructor(
    storage: StorageEngine = defaultStorage,
    options: SemanticCacheOptions = {}
  ) {
    this.vectors = new VectorStore<StoredSemanticEntry<T, M>>(
      storage,
      options.namespace || 'semantic_cache'
    );
    this.defaultThreshold = options.defaultThreshold ?? 0.92;
    this.defaultTtl = options.defaultTtl;
    this.maxEntries = Math.max(1, options.maxEntries ?? 200);
  }

  /**
   * Cache an AI response indexed by its prompt embedding vector.
   */
  set(
    embedding: Float32Array,
    response: T,
    options: SemanticCacheSetOptions<M> = {}
  ): string {
    const key =
      options.key ||
      `sc_${Date.now()}_${++semanticIdCounter}_${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const ttl = options.ttl ?? this.defaultTtl;
    const expiresAt =
      ttl !== undefined && Number.isFinite(ttl) && ttl > 0
        ? now + ttl
        : undefined;

    const entry: StoredSemanticEntry<T, M> = {
      response,
      createdAt: now,
      ...(options.prompt !== undefined ? { prompt: options.prompt } : {}),
      ...(options.metadata !== undefined ? { metadata: options.metadata } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
    };

    this.vectors.setVector(key, embedding, entry);
    this.evictIfNeeded();
    return key;
  }

  /**
   * Find the best semantically matching cached response above the similarity threshold.
   */
  get(
    queryEmbedding: Float32Array,
    options: SemanticCacheGetOptions<M> = {}
  ): SemanticCacheHit<T, M> | null {
    const threshold = options.threshold ?? this.defaultThreshold;
    const now = Date.now();
    const expiredKeys: string[] = [];

    const matches = this.vectors.searchSimilar(queryEmbedding, 5, {
      minScore: threshold,
      filter: (meta, key) => {
        if (!meta) {
          return false;
        }
        if (meta.expiresAt !== undefined && now > meta.expiresAt) {
          expiredKeys.push(key);
          return false;
        }
        if (options.filter) {
          return options.filter(meta.metadata, key);
        }
        return true;
      },
    });

    for (let i = 0; i < expiredKeys.length; i += 1) {
      this.vectors.deleteVector(expiredKeys[i]);
    }

    if (matches.length === 0) {
      return null;
    }

    const best = matches[0];
    const meta = best.metadata!;
    return {
      key: best.key,
      score: best.score,
      response: meta.response,
      prompt: meta.prompt,
      metadata: meta.metadata,
      createdAt: meta.createdAt,
    };
  }

  delete(key: string): void {
    this.vectors.deleteVector(key);
  }

  clear(): void {
    this.vectors.clear();
  }

  size(): number {
    return this.vectors.count();
  }

  private evictIfNeeded(): void {
    const keys = this.vectors.listKeys();
    if (keys.length <= this.maxEntries) {
      return;
    }

    const now = Date.now();
    const candidates: Array<{ key: string; createdAt: number }> = [];

    for (let i = 0; i < keys.length; i += 1) {
      const key = keys[i];
      const meta = this.vectors.getMetadata(key);
      if (!meta || (meta.expiresAt !== undefined && now > meta.expiresAt)) {
        this.vectors.deleteVector(key);
      } else {
        candidates.push({ key, createdAt: meta.createdAt });
      }
    }

    const overflow = candidates.length - this.maxEntries;
    if (overflow > 0) {
      candidates.sort((a, b) => a.createdAt - b.createdAt);
      for (let i = 0; i < overflow; i += 1) {
        this.vectors.deleteVector(candidates[i].key);
      }
    }
  }
}
