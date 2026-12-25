/**
 * Interviewer Controller — Slim Route Handlers
 *
 * Validates request inputs, delegates to services, and handles error responses.
 * No business logic, no inline prompts, no mock data here.
 *
 * Service layer:
 *   interviewService  → Socratic question generation
 *   compilerService   → Brand kit synthesis
 */

import { generateNextQuestion, generateInterviewBatch, expandRawPitch } from '../services/interviewService.js';
import { compileBrandKit } from '../services/compilerService.js';

// Re-export schemas for backwards compatibility with existing tests
export { questionSchema, batchQuestionSchema, pitchEnhancerSchema } from '../services/interviewService.js';
export { brandKitSchema } from '../services/compilerService.js';

// Re-export domain helpers so existing imports from old controller still work
export { classifyDomain as extractDomain, isFamilyIntent } from '../data/domainConfig.js';

const MAX_PITCH_LENGTH = 2000;
const MAX_HISTORY_TURNS = 50;
const MAX_MESSAGE_LENGTH = 2000;
const MAX_TOTAL_TRANSCRIPT_LENGTH = 16000;
const MAX_QA_PAIRS = 25;
const MAX_COMPILE_TOTAL_LENGTH = 20000;

/**
 * POST /api/interview/expand-pitch
 * Evaluates raw/vague/broken user input and returns 2 distinct, high-conviction concepts.
 */
export async function handleExpandPitch(req, res) {
  try {
    const rawPitch = req.body.rawPitch || req.body.pitch || req.body.initialPitch || '';

    if (!rawPitch || typeof rawPitch !== 'string' || !rawPitch.trim()) {
      return res.status(400).json({ error: 'Invalid request', details: 'rawPitch must be a non-empty string' });
    }

    const trimmedPitch = rawPitch.trim();
    if (trimmedPitch.length > MAX_PITCH_LENGTH) {
      return res.status(400).json({ error: 'Invalid request', details: `rawPitch must be at most ${MAX_PITCH_LENGTH} characters` });
    }

    const result = await expandRawPitch(trimmedPitch);
    if (result && result.isValidPremise === false) {
      return res.status(200).json({
        isValidPremise: false,
        retryMessage: result.retryMessage || "That premise is a bit too fragmented to extract a defensible market angle. Try describing your product or business in a short phrase (e.g., 'An artisanal sourdough bakery' or 'A low-latency database for fintech').",
        concepts: []
      });
    }
    return res.status(200).json({
      isValidPremise: true,
      concepts: (result && result.concepts) ? result.concepts : (Array.isArray(result) ? result : [])
    });
  } catch (error) {
    console.error("CRITICAL AI ENGINE ERROR:", error?.message || error);
    console.error('[interviewerController] Error in handleExpandPitch:', error);
    return res.status(500).json({ error: 'Failed to expand pitch', details: error.message });
  }
}

/**
 * Validates that the history payload is a well-formed array of chat messages.
 * @param {*} history
 * @returns {string|null} Error message or null if valid.
 */
function validateHistory(history, maxTotalChars = MAX_TOTAL_TRANSCRIPT_LENGTH) {
  if (!Array.isArray(history)) return 'history must be an array';
  if (history.length > MAX_HISTORY_TURNS) return `history exceeds maximum length of ${MAX_HISTORY_TURNS} turns`;
  let totalChars = 0;
  for (const msg of history) {
    if (!msg || typeof msg.role !== 'string' || typeof msg.content !== 'string') {
      return 'each history entry must have a string role and content field';
    }
    if (msg.content.length > MAX_MESSAGE_LENGTH) {
      return `each history message must be at most ${MAX_MESSAGE_LENGTH} characters`;
    }
    totalChars += msg.content.length;
    if (totalChars > maxTotalChars) {
      return `total transcript exceeds maximum length of ${maxTotalChars} characters`;
    }
  }
  return null;
}

function validateCompilePayload(payload) {
  if (!payload || (typeof payload !== 'object' && !Array.isArray(payload))) {
    return 'compile payload must be an object or array';
  }
  if (Array.isArray(payload)) {
    return validateHistory(payload, MAX_COMPILE_TOTAL_LENGTH);
  }
  if (payload.initialPitch !== undefined && (typeof payload.initialPitch !== 'string' || payload.initialPitch.length > MAX_PITCH_LENGTH)) {
    return `initialPitch must be a string of at most ${MAX_PITCH_LENGTH} characters`;
  }
  let totalChars = (payload.initialPitch || '').length;
  if (Array.isArray(payload.history)) {
    const err = validateHistory(payload.history, MAX_COMPILE_TOTAL_LENGTH);
    if (err) return err;
    for (const msg of payload.history) {
      totalChars += msg.content.length;
      if (totalChars > MAX_COMPILE_TOTAL_LENGTH) {
        return `compile payload exceeds maximum length of ${MAX_COMPILE_TOTAL_LENGTH} characters`;
      }
    }
  }
  if (Array.isArray(payload.qaPairs)) {
    if (payload.qaPairs.length > MAX_QA_PAIRS) {
      return `qaPairs exceeds maximum length of ${MAX_QA_PAIRS}`;
    }
    for (const pair of payload.qaPairs) {
      if (!pair || typeof pair !== 'object') return 'each qaPair must be an object';
      const q = pair.question === undefined ? '' : String(pair.question);
      const a = pair.answer === undefined ? '' : String(pair.answer);
      if (q.length > MAX_MESSAGE_LENGTH || a.length > MAX_MESSAGE_LENGTH) {
        return `qaPair question and answer must be at most ${MAX_MESSAGE_LENGTH} characters`;
      }
      totalChars += q.length + a.length;
      if (totalChars > MAX_COMPILE_TOTAL_LENGTH) {
        return `compile payload exceeds maximum length of ${MAX_COMPILE_TOTAL_LENGTH} characters`;
      }
    }
  }
  if (payload.answers && typeof payload.answers === 'object') {
    const entries = Array.isArray(payload.answers) ? payload.answers : Object.entries(payload.answers);
    if (entries.length > MAX_QA_PAIRS) {
      return `answers exceeds maximum length of ${MAX_QA_PAIRS}`;
    }
    for (const entry of entries) {
      const text = JSON.stringify(entry);
      if (text.length > MAX_MESSAGE_LENGTH * 2) {
        return 'answer entry exceeds maximum allowed length';
      }
      totalChars += text.length;
      if (totalChars > MAX_COMPILE_TOTAL_LENGTH) {
        return `compile payload exceeds maximum length of ${MAX_COMPILE_TOTAL_LENGTH} characters`;
      }
    }
  }
  return null;
}

/**
 * POST /api/interview/start
 * Generates the full 7-question discovery batch upfront from initial pitch.
 */
export async function handleStartInterview(req, res) {
  try {
    const initialPitch = req.body.initialPitch || req.body.pitch || (Array.isArray(req.body.history) && req.body.history[0]?.content) || '';

    if (!initialPitch || typeof initialPitch !== 'string' || !initialPitch.trim()) {
      return res.status(400).json({ error: 'Invalid request', details: 'initialPitch must be a non-empty string' });
    }

    const trimmedPitch = initialPitch.trim();
    if (trimmedPitch.length > MAX_PITCH_LENGTH) {
      return res.status(400).json({ error: 'Invalid request', details: `initialPitch must be at most ${MAX_PITCH_LENGTH} characters` });
    }

    const questions = await generateInterviewBatch(trimmedPitch);
    return res.status(200).json({ questions });
  } catch (error) {
    console.error("CRITICAL AI ENGINE ERROR:", error?.message || error);
    console.error('[interviewerController] Error in handleStartInterview:', error);
    return res.status(500).json({ error: 'Failed to generate interview batch', details: error.message });
  }
}

/**
 * POST /api/interview/next
 * Evaluates the conversation history and returns the next Socratic question.
 */
export async function handleNextQuestion(req, res) {
  try {
    const { history = [] } = req.body;

    const validationError = validateHistory(history);
    if (validationError) {
      return res.status(400).json({ error: 'Invalid request', details: validationError });
    }

    const result = await generateNextQuestion(history);
    return res.status(200).json(result);
  } catch (error) {
    console.error("CRITICAL AI ENGINE ERROR:", error?.message || error);
    console.error('[interviewerController] Error in handleNextQuestion:', error);
    return res.status(500).json({ error: 'Failed to process interview question', details: error.message });
  }
}

/**
 * POST /api/interview/compile
 * Synthesizes the full conversation transcript or 7 Q&A pairs into a structured Brand Kit.
 */
export async function handleCompileBrandKit(req, res) {
  try {
    const payload = req.body;

    const validationError = validateCompilePayload(payload);
    if (validationError) {
      return res.status(400).json({ error: 'Invalid request', details: validationError });
    }

    // Support both new { qaPairs, initialPitch } / { answers } and legacy { history }
    const result = await compileBrandKit(payload);
    return res.status(200).json(result);
  } catch (error) {
    console.error("CRITICAL AI ENGINE ERROR:", error?.message || error);
    console.error('[interviewerController] Error in handleCompileBrandKit:', error);
    return res.status(500).json({ error: 'Failed to compile brand kit', details: error.message });
  }
}
