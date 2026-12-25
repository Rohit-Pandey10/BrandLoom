import Groq from 'groq-sdk';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

const groq = process.env.GROQ_API_KEY ? new Groq({ apiKey: process.env.GROQ_API_KEY }) : null;
const gemini = process.env.GEMINI_API_KEY ? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY }) : null;

/**
 * Returns true if at least one LLM provider is configured.
 */
export function isLlmConfigured() {
  const provider = (process.env.LLM_PROVIDER || 'groq').split('#')[0].replace(/['"]/g, '').trim().toLowerCase();
  if (provider === 'groq' && groq) return true;
  return Boolean(groq || gemini);
}

export const getLlmClient = isLlmConfigured;

// Priority list for Groq models with graceful fallback
const GROQ_CANDIDATE_MODELS = [
  process.env.GROQ_MODEL,
  'llama-3.3-70b-versatile',
  'llama-3.1-8b-instant'
].filter(Boolean);

// Timeout budgets stay safely under Vercel's 30s function maxDuration
const GROQ_TIMEOUT_MS = 12_000;
const GEMINI_TIMEOUT_MS = 18_000;
const TOTAL_DEADLINE_MS = 22_000;

function withTimeout(promise, ms, label) {
  let timerId;
  const timeoutPromise = new Promise((_, reject) => {
    timerId = setTimeout(() => {
      const err = new Error(`TIMEOUT: ${label} exceeded ${ms}ms`);
      err.code = 'ETIMEDOUT';
      reject(err);
    }, ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => clearTimeout(timerId));
}

/**
 * Generates structured JSON using Groq as primary with automatic fallback to Gemini.
 *
 * @param {Object} options
 * @param {string} options.systemInstruction
 * @param {string} options.prompt
 * @param {Object} options.schema
 * @returns {Promise<Object>}
 */
export async function generateStructuredJson({ systemInstruction, prompt, schema }) {
  const provider = (process.env.LLM_PROVIDER || 'groq').split('#')[0].replace(/['"]/g, '').trim().toLowerCase();
  const startedAt = Date.now();

  // Primary: Try Groq if selected and configured
  if (provider === 'groq' && groq) {
    for (let i = 0; i < GROQ_CANDIDATE_MODELS.length; i++) {
      const remainingMs = TOTAL_DEADLINE_MS - (Date.now() - startedAt);
      if (remainingMs <= 1000) {
        console.warn('[LLM Client] Deadline budget exhausted before Groq retry.');
        break;
      }

      const groqModel = GROQ_CANDIDATE_MODELS[i];
      try {
        console.log(`[LLM Client] Dispatching request to Groq (${groqModel})...`);
        const timeoutMs = Math.min(GROQ_TIMEOUT_MS, remainingMs);
        const response = await withTimeout(
          groq.chat.completions.create({
            model: groqModel,
            messages: [
              {
                role: 'system',
                content: `${systemInstruction}\n\nSTRICT JSON ENFORCEMENT:\nYou must return ONLY a raw JSON object matching this schema. Do not include markdown code blocks, backticks, or commentary.\nSchema:\n${JSON.stringify(schema)}`
              },
              { role: 'user', content: prompt }
            ],
            response_format: { type: 'json_object' },
            temperature: 0.6
          }),
          timeoutMs,
          `Groq ${groqModel}`
        );

        const raw = response.choices[0]?.message?.content || '{}';
        return JSON.parse(raw);
      } catch (err) {
        console.warn(`[LLM Client] Groq model ${groqModel} failed:`, err?.message || err);
        if (i < GROQ_CANDIDATE_MODELS.length - 1) {
          // Failover to next candidate model
          continue;
        }
        console.warn('[LLM Client] All Groq candidate models exhausted. Falling back to Gemini...');
        break;
      }
    }
  }

  // Fallback: Gemini (@google/genai)
  if (gemini) {
    const remainingMs = TOTAL_DEADLINE_MS - (Date.now() - startedAt);
    if (remainingMs <= 1000) {
      throw new Error('LLM deadline budget exhausted before Gemini fallback.');
    }
    console.log('[LLM Client] Dispatching request to Gemini SDK...');
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const response = await withTimeout(
      gemini.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: schema,
          temperature: 0.6
        }
      }),
      Math.min(GEMINI_TIMEOUT_MS, remainingMs),
      `Gemini ${model}`
    );

    const text = response.text?.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim() || '{}';
    return JSON.parse(text);
  }

  throw new Error('No functional LLM provider available (both Groq and Gemini failed or missing keys).');
}

export default {
  generateStructuredJson,
  isLlmConfigured,
  getLlmClient
};
