export {
  VectorStore,
  searchSimilarVectors,
  cosineSimilarity,
  euclideanDistance,
  float32ArrayToBase64,
  base64ToFloat32Array,
} from './vectorStore';
export type {
  VectorSearchResult,
  VectorDistanceResult,
  VectorSearchOptions,
  VectorDistanceOptions,
  VectorBatchEntry,
} from './vectorStore';

export { SemanticCache } from './semanticCache';
export type {
  SemanticCacheOptions,
  SemanticCacheSetOptions,
  SemanticCacheGetOptions,
  SemanticCacheHit,
} from './semanticCache';

export { UltraStreamCache, defaultStreamCache } from './streamCache';
export { useUltraStream } from './useUltraStream';
export type {
  UseUltraStreamOptions,
  UseUltraStreamResult,
} from './useUltraStream';

export { trimContextWindow, estimateTokens } from './contextWindow';
export type { ChatMessage, TrimContextOptions } from './contextWindow';
