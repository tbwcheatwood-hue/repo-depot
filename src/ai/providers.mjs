const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const DEFAULT_TEMPERATURE = 0.2;
const DEFAULT_MAX_TOKENS = 1400;

/** @param {any} value */
export function localUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    if (!LOOPBACK.has(url.hostname)) return null;
    if (url.username || url.password) return null;
    return url.href.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

/** @param {string} base */
function openAiBase(base) {
  return base.endsWith('/v1') ? base : base + '/v1';
}

/** @param {any} error */
function message(error) {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return 'The local model timed out.';
  return error instanceof Error && error.message ? error.message : 'The local model request failed.';
}

/** @param {string} provider */
function offline(provider) {
  return provider === 'lmstudio' ? 'LM Studio is not reachable.' : 'Ollama is not reachable.';
}

/** @param {string} provider @param {any} error */
function probeError(provider, error) {
  const text = message(error);
  if (/fetch failed/i.test(text) || error?.cause?.code === 'ECONNREFUSED') return offline(provider);
  return text;
}

/**
 * @param {string} url
 * @param {RequestInit} init
 * @param {number} timeoutMs
 */
async function fetchJson(url, init, timeoutMs = 2_000) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  if (!response.ok) throw new Error('HTTP ' + response.status + ' from ' + new URL(url).host + '.');
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('The local model server returned invalid JSON.');
  }
}

/**
 * Probe LM Studio's OpenAI-compatible model endpoint.
 * @param {any} settings
 */
export async function probeLmStudio(settings) {
  const url = localUrl(settings.lmStudioUrl) ?? localUrl('http://127.0.0.1:1234/v1');
  if (!url) return { reachable: false, url: String(settings.lmStudioUrl ?? ''), models: [], error: 'The LM Studio URL is not a local HTTP URL.' };
  try {
    const body = await fetchJson(openAiBase(url) + '/models');
    const models = Array.isArray(body?.data)
      ? body.data.map(/** @param {any} item */ item => item?.id).filter(/** @param {any} id */ id => typeof id === 'string' && id)
      : [];
    return { reachable: true, url, models };
  } catch (error) {
    return { reachable: false, url, models: [], error: probeError('lmstudio', error) };
  }
}

/**
 * Probe Ollama's native model endpoint.
 * @param {any} settings
 */
export async function probeOllama(settings) {
  const url = localUrl(settings.ollamaUrl) ?? localUrl('http://127.0.0.1:11434');
  if (!url) return { reachable: false, url: String(settings.ollamaUrl ?? ''), models: [], error: 'The Ollama URL is not a local HTTP URL.' };
  try {
    const body = await fetchJson(url + '/api/tags');
    const models = Array.isArray(body?.models)
      ? body.models.map(/** @param {any} item */ item => item?.name ?? item?.model).filter(/** @param {any} id */ id => typeof id === 'string' && id)
      : [];
    return { reachable: true, url, models };
  } catch (error) {
    return { reachable: false, url, models: [], error: probeError('ollama', error) };
  }
}

/** @param {any} settings */
export async function probeProviders(settings) {
  const [lmStudio, ollama] = await Promise.all([probeLmStudio(settings), probeOllama(settings)]);
  const provider = settings.provider === 'ollama' ? 'ollama' : 'lmstudio';
  const activeProbe = provider === 'ollama' ? ollama : lmStudio;
  const configured = typeof settings.model === 'string' ? settings.model : '';
  const model = activeProbe.models.includes(configured)
    ? configured
    : configured && !activeProbe.reachable
      ? configured
      : activeProbe.models[0] ?? '';
  return {
    ok: true,
    provider,
    settings: {
      provider,
      lmStudioUrl: settings.lmStudioUrl,
      ollamaUrl: settings.ollamaUrl,
      model: settings.model,
      temperature: settings.temperature,
      maxTokens: settings.maxTokens,
      maxContext: settings.maxContext
    },
    lmStudio,
    ollama,
    active: { provider, reachable: activeProbe.reachable, model, models: activeProbe.models }
  };
}

/** @param {any} value */
function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

/**
 * @param {any} settings
 * @param {{ model?: string }} [override]
 */
async function resolveActive(settings, override = {}) {
  const provider = settings.provider === 'ollama' ? 'ollama' : 'lmstudio';
  const probe = provider === 'ollama' ? await probeOllama(settings) : await probeLmStudio(settings);
  if (!probe.reachable) throw new Error(probe.error || offline(provider));
  const configured = typeof override.model === 'string' && override.model ? override.model : settings.model;
  const model = probe.models.includes(configured) ? configured : probe.models[0];
  if (!model) throw new Error(provider === 'ollama' ? 'Ollama has no local models loaded.' : 'LM Studio has no models loaded.');
  return { provider, model, url: probe.url };
}

/**
 * @param {any} body
 * @param {any} settings
 */
function requestOptions(body, settings) {
  return {
    temperature: Math.min(2, Math.max(0, finiteNumber(body.temperature, finiteNumber(settings.temperature, DEFAULT_TEMPERATURE)))),
    maxTokens: Math.max(1, Math.round(finiteNumber(body.maxTokens, finiteNumber(settings.maxTokens, DEFAULT_MAX_TOKENS))))
  };
}

/**
 * @param {any[]} messages
 * @param {any} settings
 */
function trimMessages(messages, settings) {
  const limit = Math.max(2_000, finiteNumber(settings.maxContext, 8192) * 3);
  const kept = [];
  let used = 0;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const item = messages[index];
    const content = String(item.content ?? '');
    const slice = content.length > 120_000 ? content.slice(0, 120_000) + '\n[truncated]' : content;
    if (kept.length && used + slice.length > limit) break;
    kept.unshift({ role: item.role, content: slice });
    used += slice.length;
  }
  return kept.length ? kept : [{ role: 'user', content: String(messages.at(-1)?.content ?? '') }];
}

/** @param {string} url @param {any} payload @param {AbortSignal} signal @param {number} timeout */
async function postJson(url, payload, signal, timeout = 180_000) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)])
  });
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 300).replace(/\s+/g, ' ').trim();
    throw new Error('The local model returned HTTP ' + response.status + (detail ? ': ' + detail : '.'));
  }
  return response;
}

/** @param {any} body */
function openAiPayload(body, model, options, stream) {
  return {
    model,
    messages: body.messages.map(/** @param {any} item */ item => ({ role: item.role, content: item.content })),
    temperature: options.temperature,
    max_tokens: options.maxTokens,
    stream
  };
}

/** @param {any} body */
function ollamaPayload(body, model, options, stream) {
  return {
    model,
    messages: body.messages.map(/** @param {any} item */ item => ({ role: item.role, content: item.content })),
    stream,
    options: { temperature: options.temperature, num_predict: options.maxTokens }
  };
}

/**
 * Non-streaming completion through the active provider.
 * @param {any} settings
 * @param {any} body
 * @param {AbortSignal} signal
 */
export async function completeText(settings, body, signal) {
  const active = await resolveActive(settings);
  const options = requestOptions(body, settings);
  const messages = trimMessages(body.messages, settings);
  const payload = { ...body, messages };

  if (active.provider === 'lmstudio') {
    const response = await postJson(openAiBase(active.url) + '/chat/completions', openAiPayload(payload, active.model, options, false), signal);
    const data = await response.json();
    return {
      text: String(data?.choices?.[0]?.message?.content ?? ''),
      provider: active.provider,
      model: active.model,
      usage: data?.usage
    };
  }

  let data;
  try {
    const response = await postJson(active.url + '/api/chat', ollamaPayload(payload, active.model, options, false), signal);
    data = await response.json();
    return {
      text: String(data?.message?.content ?? ''),
      provider: active.provider,
      model: active.model,
      usage: data?.prompt_eval_count == null ? undefined : {
        prompt_tokens: data.prompt_eval_count,
        completion_tokens: data.eval_count
      }
    };
  } catch (nativeError) {
    try {
      const fallbackBase = active.url.endsWith('/v1') ? active.url : active.url + '/v1';
      const response = await postJson(fallbackBase + '/chat/completions', openAiPayload(payload, active.model, options, false), signal);
      data = await response.json();
      return { text: String(data?.choices?.[0]?.message?.content ?? ''), provider: active.provider, model: active.model, usage: data?.usage };
    } catch {
      throw nativeError;
    }
  }
}

/**
 * Create a timed stream fetch. The connection may take 10s; each body chunk
 * resets the 120s idle timer. Client aborts propagate immediately.
 * @param {string} url
 * @param {any} payload
 * @param {AbortSignal} outer
 */
async function openStream(url, payload, outer) {
  const controller = new AbortController();
  let finished = false;
  const abort = () => { if (!finished) controller.abort(); };
  if (outer.aborted) abort();
  else outer.addEventListener('abort', abort, { once: true });
  // LM Studio and Ollama may load a model on first use; allow a slow cold start.
  let timer = setTimeout(() => controller.abort(new Error('The local model connection timed out.')), 180_000);
  const touch = () => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error('The local model stopped responding.')), 120_000);
  };
  const cleanup = () => {
    finished = true;
    clearTimeout(timer);
    outer.removeEventListener('abort', abort);
  };
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error('The local model stopped responding.')), 120_000);
    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 300).replace(/\s+/g, ' ').trim();
      throw new Error('The local model returned HTTP ' + response.status + (detail ? ': ' + detail : '.'));
    }
    return { response, touch, cleanup };
  } catch (error) {
    cleanup();
    throw error;
  }
}

/** @param {ReadableStream<Uint8Array> | null} stream */
async function* lines(stream) {
  if (!stream) return;
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of stream) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      if (line) yield line;
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) yield buffer;
}

/**
 * Stream normalized text deltas through the active provider.
 * @param {any} settings
 * @param {any} body
 * @param {{ signal: AbortSignal, onMeta: (meta: any) => void, onDelta: (text: string, usage?: any) => void }} handlers
 */
export async function streamText(settings, body, handlers) {
  const active = await resolveActive(settings);
  const options = requestOptions(body, settings);
  const messages = trimMessages(body.messages, settings);
  const payload = { ...body, messages };
  let emitted = false;
  const emit = (/** @type {string} */ text) => {
    if (!text) return;
    emitted = true;
    handlers.onDelta(text);
  };
  handlers.onMeta({ provider: active.provider, model: active.model });

  if (active.provider === 'lmstudio') {
    const opened = await openStream(openAiBase(active.url) + '/chat/completions', openAiPayload(payload, active.model, options, true), handlers.signal);
    let usage;
    try {
      for await (const line of lines(opened.response.body)) {
        opened.touch();
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        let event;
        try { event = JSON.parse(raw); } catch { continue; }
        if (event?.error) throw new Error(String(event.error?.message ?? event.error));
        const text = event?.choices?.[0]?.delta?.content;
        if (typeof text === 'string' && text) emit(text);
        else if (Array.isArray(text)) {
          const joined = text.map(/** @param {any} part */ part => typeof part === 'string' ? part : part?.text ?? '').join('');
          emit(joined);
        }
        if (event?.usage) usage = event.usage;
      }
    } finally {
      opened.cleanup();
    }
    return { provider: active.provider, model: active.model, usage };
  }

  try {
    const opened = await openStream(active.url + '/api/chat', ollamaPayload(payload, active.model, options, true), handlers.signal);
    let usage;
    try {
      for await (const line of lines(opened.response.body)) {
        opened.touch();
        if (!line.trim()) continue;
        let event;
        try { event = JSON.parse(line); } catch { continue; }
        if (event?.error) throw new Error(String(event.error?.message ?? event.error));
        const text = event?.message?.content;
        if (typeof text === 'string' && text) emit(text);
        if (event?.done === true) {
          usage = event.prompt_eval_count == null ? undefined : {
            prompt_tokens: event.prompt_eval_count,
            completion_tokens: event.eval_count
          };
        }
      }
    } finally {
      opened.cleanup();
    }
    return { provider: active.provider, model: active.model, usage };
  } catch (nativeError) {
    if (handlers.signal.aborted || emitted) throw nativeError;
    const fallbackBase = active.url.endsWith('/v1') ? active.url : active.url + '/v1';
    const opened = await openStream(fallbackBase + '/chat/completions', openAiPayload(payload, active.model, options, true), handlers.signal);
    let usage;
    try {
      for await (const line of lines(opened.response.body)) {
        opened.touch();
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;
        let event;
        try { event = JSON.parse(raw); } catch { continue; }
        if (event?.error) throw new Error(String(event.error?.message ?? event.error));
        const text = event?.choices?.[0]?.delta?.content;
        if (typeof text === 'string' && text) emit(text);
        if (event?.usage) usage = event.usage;
      }
    } finally {
      opened.cleanup();
    }
    return { provider: active.provider, model: active.model, usage };
  }
}

/** Extract the first JSON object or array from a model response. @param {string} text */
export function parseJsonOutput(text) {
  const source = String(text ?? '').trim();
  if (!source) return null;
  const fenced = source.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]?.trim();
  const candidates = [fenced, source].filter(Boolean);
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate);
    } catch {
      const starts = [candidate.indexOf('{'), candidate.indexOf('[')].filter(index => index >= 0).sort((a, b) => a - b);
      for (const start of starts) {
        for (let end = candidate.length; end > start; end -= 1) {
          const char = candidate[end - 1];
          if (char !== '}' && char !== ']') continue;
          try {
            return JSON.parse(candidate.slice(start, end));
          } catch {
            // Try a shorter closing bracket.
          }
        }
      }
    }
  }
  return null;
}

export { LOOPBACK };
