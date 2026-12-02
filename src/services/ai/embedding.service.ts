/**
 * Embedding Service — generates vector embeddings using Cloudflare
 * Workers AI @cf/baai/bge-base-en-v1.5 model.
 *
 * These embeddings are intended for Cloudflare Vectorize storage to
 * support semantic search over HRMS leave configuration documents.
 *
 * NOTE: Cloudflare Vectorize is only accessible from Cloudflare Workers
 * runtime (not via REST API from a Vercel Next.js app). The embedding
 * generation itself IS accessible via REST API. For now, embeddings are
 * generated and can be stored in the database for similarity search.
 * When a Cloudflare Worker proxy is deployed, vectorize.service.ts can
 * use these embeddings directly.
 */

import { CF_AI_BASE_URL, cfHeaders, CLOUDFLARE_CONFIG } from './cloudflare.config';

export interface EmbeddingResult {
  values: number[];
  text: string;
}

/**
 * Generate an embedding vector for a single text input.
 * Returns a 768-dimensional float array (bge-base-en-v1.5).
 */
export async function generateEmbedding(text: string): Promise<number[] | null> {
  if (!text?.trim()) return null;
  try {
    const url = `${CF_AI_BASE_URL}/${CLOUDFLARE_CONFIG.EMBEDDING_MODEL}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: cfHeaders(),
      body: JSON.stringify({ text: [text.slice(0, 8000)] }), // bge max ~512 tokens
    });

    if (!response.ok) {
      console.error('[embedding.service] API error:', response.status);
      return null;
    }

    const data = await response.json();
    // Cloudflare shape: { result: { data: [{ embedding: [...] }] }, success: true }
    const embedding =
      data?.result?.data?.[0]?.embedding ||
      data?.result?.shape?.[0]?.values ||
      null;

    if (!Array.isArray(embedding) || embedding.length === 0) {
      console.error('[embedding.service] No embedding in response:', JSON.stringify(data).slice(0, 200));
      return null;
    }

    return embedding;
  } catch (err: any) {
    console.error('[embedding.service] Error:', err?.message || err);
    return null;
  }
}

/**
 * Generate embeddings for multiple texts in a single batch.
 */
export async function generateEmbeddings(texts: string[]): Promise<EmbeddingResult[]> {
  const results: EmbeddingResult[] = [];
  for (const text of texts) {
    const values = await generateEmbedding(text);
    if (values) {
      results.push({ values, text });
    }
  }
  return results;
}

/**
 * Compute cosine similarity between two embedding vectors.
 * Used for in-process similarity search when Vectorize is not available.
 */
export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) return 0;
  let dot = 0, magA = 0, magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 0 ? dot / denom : 0;
}
