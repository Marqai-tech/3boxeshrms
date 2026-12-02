/**
 * Llama Service — calls Cloudflare Workers AI REST API to run the
 * @cf/meta/llama-3-8b-instruct model for leave-related Q&A.
 *
 * The model is used in a Retrieval-Augmented Generation (RAG) pattern:
 * the caller provides retrieved HRMS context (leave types, policies,
 * rules, employee balances) as part of the system prompt, and Llama
 * generates a natural-language answer grounded in that context.
 */

import { CF_AI_BASE_URL, cfHeaders, CLOUDFLARE_CONFIG } from './cloudflare.config';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface LlamaResponse {
  reply: string;
  source: 'llama' | 'fallback';
  error?: string;
}

/**
 * Call the Cloudflare Llama model with a conversation.
 * Returns the model's text response.
 *
 * @param messages — the conversation messages (system + user + assistant history)
 * @param options — temperature, max_tokens
 */
export async function callLlama(
  messages: ChatMessage[],
  options: { temperature?: number; max_tokens?: number } = {},
): Promise<LlamaResponse> {
  const { temperature = 0.4, max_tokens = 800 } = options;

  try {
    const url = `${CF_AI_BASE_URL}/${CLOUDFLARE_CONFIG.LLM_MODEL}`;
    const response = await fetch(url, {
      method: 'POST',
      headers: cfHeaders(),
      body: JSON.stringify({
        messages,
        temperature,
        max_tokens,
        stream: false,
      }),
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      console.error('[llama.service] Cloudflare API error:', response.status, errText);
      return { reply: '', source: 'fallback', error: `Cloudflare API ${response.status}` };
    }

    const data = await response.json();

    // Cloudflare Workers AI response shape:
    // { result: { response: "..." }, success: true, errors: [], messages: [] }
    // OR for chat models: { result: { response: "..." } }
    const reply =
      data?.result?.response ||
      data?.result?.choices?.[0]?.message?.content ||
      data?.response ||
      '';

    if (!reply) {
      console.error('[llama.service] Empty response from Cloudflare:', JSON.stringify(data).slice(0, 200));
      return { reply: '', source: 'fallback', error: 'Empty Llama response' };
    }

    return { reply: reply.trim(), source: 'llama' };
  } catch (err: any) {
    console.error('[llama.service] Fetch error:', err?.message || err);
    return { reply: '', source: 'fallback', error: err?.message || 'Network error' };
  }
}
