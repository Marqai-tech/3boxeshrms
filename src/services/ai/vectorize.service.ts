/**
 * Vectorize Service — interface to Cloudflare Vectorize vector database.
 *
 * ARCHITECTURE NOTE:
 * Cloudflare Vectorize is only accessible from the Cloudflare Workers
 * runtime — it cannot be called via REST API from a Vercel Next.js app.
 *
 * To use Vectorize from this Next.js app, you would need to deploy a
 * Cloudflare Worker that exposes REST endpoints for vector operations
 * (insert, query, delete) and call those endpoints from here.
 *
 * For now, this service provides the interface and falls back to
 * in-process similarity search using embeddings stored in memory.
 * The leaveSync.service.ts handles populating this store.
 *
 * When a Cloudflare Worker proxy is deployed, replace the in-memory
 * implementation with REST calls to the Worker.
 */

import { generateEmbedding, cosineSimilarity, type EmbeddingResult } from './embedding.service';

interface VectorRecord {
  id: string;
  values: number[];
  text: string;
  metadata: {
    companyId: string;
    leaveTypeId?: string;
    policyId?: string;
    ruleId?: string;
    branchId?: string;
    departmentId?: string;
    effectiveDate?: string;
    status: string;
    docType: 'leave_type' | 'policy' | 'rule' | 'mapping';
  };
}

// In-memory vector store (per-instance). In production with multiple
// Vercel instances, use a shared store (Redis or the Cloudflare Worker).
const vectorStore: VectorRecord[] = [];

export interface VectorQueryResult {
  text: string;
  score: number;
  metadata: VectorRecord['metadata'];
}

/**
 * Insert (or replace) a vector record. Uses the id to avoid duplicates.
 */
export async function upsertVector(
  id: string,
  text: string,
  metadata: VectorRecord['metadata'],
): Promise<boolean> {
  const values = await generateEmbedding(text);
  if (!values) return false;

  const existingIdx = vectorStore.findIndex(v => v.id === id);
  const record: VectorRecord = { id, values, text, metadata };
  if (existingIdx >= 0) {
    vectorStore[existingIdx] = record;
  } else {
    vectorStore.push(record);
  }
  return true;
}

/**
 * Delete a vector by id (for removing outdated vectors when policies change).
 */
export async function deleteVector(id: string): Promise<void> {
  const idx = vectorStore.findIndex(v => v.id === id);
  if (idx >= 0) vectorStore.splice(idx, 1);
}

/**
 * Delete all vectors for a given company (for full re-sync).
 */
export async function deleteCompanyVectors(companyId: string): Promise<number> {
  const before = vectorStore.length;
  for (let i = vectorStore.length - 1; i >= 0; i--) {
    if (vectorStore[i].metadata.companyId === companyId) {
      vectorStore.splice(i, 1);
    }
  }
  return before - vectorStore.length;
}

/**
 * Query the vector store: generate an embedding for the query text,
 * compute cosine similarity against all vectors that match the filter
 * (companyId required for tenant isolation), and return the top-K results.
 *
 * SECURITY: companyId is ALWAYS applied as a hard filter — one company's
 * leave policies can NEVER appear in another company's results.
 */
export async function queryVectors(
  queryText: string,
  filters: { companyId: string; leaveTypeId?: string; branchId?: string; departmentId?: string },
  topK: number = 5,
): Promise<VectorQueryResult[]> {
  const queryEmbedding = await generateEmbedding(queryText);
  if (!queryEmbedding) return [];

  const scored: VectorQueryResult[] = [];

  for (const record of vectorStore) {
    // HARD tenant isolation — never skip this
    if (record.metadata.companyId !== filters.companyId) continue;
    // Optional scope filters
    if (filters.leaveTypeId && record.metadata.leaveTypeId && record.metadata.leaveTypeId !== filters.leaveTypeId) continue;
    if (filters.branchId && record.metadata.branchId && record.metadata.branchId !== filters.branchId) continue;
    if (filters.departmentId && record.metadata.departmentId && record.metadata.departmentId !== filters.departmentId) continue;
    // Skip inactive records
    if (record.metadata.status !== 'active') continue;

    const score = cosineSimilarity(queryEmbedding, record.values);
    scored.push({ text: record.text, score, metadata: record.metadata });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

/**
 * Get stats about the vector store (for the sync endpoint).
 */
export function getVectorStoreStats(): { totalVectors: number; companyIds: string[] } {
  const companyIds = [...new Set(vectorStore.map(v => v.metadata.companyId))];
  return { totalVectors: vectorStore.length, companyIds };
}
