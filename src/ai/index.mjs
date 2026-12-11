import { readLocalSettings, updateLocalSettings } from '../local-settings.mjs';
import {
  completeText, localUrl, parseJsonOutput, probeProviders, streamText
} from './providers.mjs';

const ROLES = new Set(['system', 'user', 'assistant']);
const MAX_BODY = 2 * 1024 * 1024;

/** @param {any} res @param {any} value @param {number} [status] */
function json(res, value, status = 200) {
  if (res.headersSent || res.writableEnded) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(value));
}

/** @param {any} req @returns {Promise<{ value?: any, error?: string, status?: number }>} */
async function readJson(req) {
  /** @type {Buffer[]} */
  const chunks = [];
  let bytes = 0;
  for await (const chunk of req) {
    bytes += chunk.length;
    if (bytes > MAX_BODY) return { error: 'The request body is too large.', status: 413 };
    chunks.push(chunk);
  }
  if (!chunks.length) return { error: 'A JSON body is required.', status: 400 };
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value)
      ? { value }
      : { error: 'A JSON object is required.', status: 400 };
  } catch {
    return { error: 'Invalid JSON.', status: 400 };
  }
}

/** @param {any} value @returns {string | null} */
function cleanMessages(value) {
  if (!Array.isArray(value) || !value.length || value.length > 64) return null;
  let total = 0;
  /** @type {{ role: string, content: string }[]} */
  const messages = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || !ROLES.has(item.role) || typeof item.content !== 'string') return null;
    const content = item.content.trim();
    if (!content || content.length > 200_000) return null;
    total += content.length;
    if (total > 700_000) return null;
    messages.push({ role: item.role, content });
  }
  return messages.length ? messages : null;
}

/** @param {any} body */
function promptBody(body) {
  const messages = cleanMessages(body?.messages);
  if (!messages) return { error: 'Provide 1-64 messages with system, user or assistant roles.' };
  if (body.temperature != null) {
    const temperature = Number(body.temperature);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) return { error: 'Temperature must be between 0 and 2.' };
  }
  if (body.maxTokens != null) {
    const maxTokens = Number(body.maxTokens);
    if (!Number.isSafeInteger(maxTokens) || maxTokens < 1 || maxTokens > 32_768) return { error: 'maxTokens must be an integer from 1 to 32768.' };
  }
  return { messages };
}

function sseStart(res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders?.();
}

/** @param {any} res @param {string} event @param {any} value */
function sse(res, event, value) {
  if (res.writableEnded || res.destroyed) return false;
  try {
    res.write('event: ' + event + '\ndata: ' + JSON.stringify(value) + '\n\n');
    return true;
  } catch {
    return false;
  }
}

/** @param {any} body @returns {Promise<{ clean?: any, error?: string }>} */
async function cleanConfig(body) {
  const clean = {};
  if (body.provider != null) {
    if (!['lmstudio', 'ollama'].includes(body.provider)) return { error: 'Choose lmstudio or ollama.' };
    clean.provider = body.provider;
  }
  for (const key of ['lmStudioUrl', 'ollamaUrl']) {
    if (body[key] == null) continue;
    const value = localUrl(body[key]);
    if (!value) return { error: key + ' must be a local HTTP URL on 127.0.0.1, localhost or ::1.' };
    clean[key] = value;
  }
  if (body.model != null) {
    if (typeof body.model !== 'string' || body.model.length > 240) return { error: 'The model name is invalid.' };
    clean.model = body.model.trim();
  }
  if (body.temperature != null) {
    const value = Number(body.temperature);
    if (!Number.isFinite(value) || value < 0 || value > 2) return { error: 'Temperature must be between 0 and 2.' };
    clean.temperature = value;
  }
  if (body.maxTokens != null) {
    const value = Number(body.maxTokens);
    if (!Number.isSafeInteger(value) || value < 64 || value > 32_768) return { error: 'maxTokens must be an integer from 64 to 32768.' };
    clean.maxTokens = value;
  }
  if (body.maxContext != null) {
    const value = Number(body.maxContext);
    if (!Number.isSafeInteger(value) || value < 512 || value > 1_000_000) return { error: 'maxContext must be an integer from 512 to 1000000.' };
    clean.maxContext = value;
  }
  return { clean };
}

/**
 * Handle all `/api/ai/*` routes. The caller must invoke this before its JSON
 * 404 fallback and must not write another response when this returns true.
 * @param {any} req
 * @param {any} res
 * @param {URL} url
 */
export async function handleAiRequest(req, res, url) {
  if (!url.pathname.startsWith('/api/ai/')) return false;

  try {
    if (url.pathname === '/api/ai/status') {
      if (req.method !== 'GET') {
        json(res, { error: 'Method not allowed.' }, 405);
        return true;
      }
      const settings = (await readLocalSettings()).ai;
      json(res, await probeProviders(settings));
      return true;
    }

    if (url.pathname === '/api/ai/config') {
      if (req.method !== 'POST') {
        json(res, { error: 'Method not allowed.' }, 405);
        return true;
      }
      if (String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
        json(res, { error: 'JSON required.' }, 415);
        return true;
      }
      const body = await readJson(req);
      if (!body.value) {
        json(res, { error: body.error }, body.status ?? 400);
        return true;
      }
      const { clean, error } = await cleanConfig(body.value);
      if (error) {
        json(res, { error }, 400);
        return true;
      }
      await updateLocalSettings(settings => {
        settings.ai = { ...settings.ai, ...clean };
        return settings;
      });
      const settings = (await readLocalSettings()).ai;
      json(res, { ok: true, status: await probeProviders(settings) });
      return true;
    }

    if (url.pathname === '/api/ai/stream' || url.pathname === '/api/ai/complete') {
      if (req.method !== 'POST') {
        json(res, { error: 'Method not allowed.' }, 405);
        return true;
      }
      if (String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json') {
        json(res, { error: 'JSON required.' }, 415);
        return true;
      }
      const body = await readJson(req);
      if (!body.value) {
        json(res, { error: body.error }, body.status ?? 400);
        return true;
      }
      const prompt = promptBody(body.value);
      if (prompt.error) {
        json(res, { error: prompt.error }, 400);
        return true;
      }
      const settings = (await readLocalSettings()).ai;
      const request = {
        messages: prompt.messages,
        temperature: body.value.temperature,
        maxTokens: body.value.maxTokens,
        json: body.value.json === true
      };

      if (url.pathname === '/api/ai/complete') {
        const controller = new AbortController();
        req.once('aborted', () => controller.abort());
        res.once('close', () => { if (!res.writableEnded) controller.abort(); });
        const result = await completeText(settings, request, controller.signal);
        json(res, {
          text: result.text,
          data: request.json ? parseJsonOutput(result.text) : null,
          provider: result.provider,
          model: result.model,
          ...(result.usage ? { usage: result.usage } : {})
        });
        return true;
      }

      sseStart(res);
      const controller = new AbortController();
      let clientGone = false;
      let finished = false;
      req.once('aborted', () => { clientGone = true; controller.abort(); });
      res.once('close', () => {
        if (!finished) {
          clientGone = true;
          controller.abort();
        }
      });
      let text = '';
      const heartbeat = setInterval(() => {
        if (clientGone || res.writableEnded || res.destroyed) return;
        try { res.write(': ping\n\n'); } catch { /* client disconnected */ }
      }, 15_000);
      try {
        const result = await streamText(settings, request, {
          signal: controller.signal,
          onMeta: meta => { if (!clientGone) sse(res, 'meta', meta); },
          onDelta: delta => {
            if (clientGone) return;
            text += delta;
            sse(res, 'delta', { text: delta });
          }
        });
        if (!clientGone) sse(res, 'done', {
          text,
          provider: result.provider,
          model: result.model,
          ...(result.usage ? { usage: result.usage } : {})
        });
      } catch (error) {
        if (!clientGone) sse(res, 'error', {
          error: controller.signal.aborted
            ? 'The AI request was stopped.'
            : error instanceof Error ? error.message : 'The local model request failed.'
        });
      } finally {
        clearInterval(heartbeat);
        finished = true;
        if (!res.writableEnded && !res.destroyed) res.end();
      }
      return true;
    }

    json(res, { error: 'Page not found.' }, 404);
    return true;
  } catch (error) {
    if (!res.headersSent) {
      json(res, { error: error instanceof Error ? error.message : 'The local AI request failed.' }, 500);
    } else if (!res.writableEnded) {
      res.end();
    }
    return true;
  }
}
