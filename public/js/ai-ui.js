import { api, postJSON } from './api.js';
import { state } from './state.js';
import { $, esc, plainText } from './utils.js';
import { copyText, toast } from './ui.js';
import { openFixTab } from './fix-bridge.js';

/** @typedef {{ messages: any[], system?: string, temperature?: number, maxTokens?: number, json?: boolean }} AiRequest */
/** @typedef {{ onMeta?: (meta: any) => void, onDelta?: (delta: any) => void, onDone?: (done: any) => void, signal?: AbortSignal }} AiHandlers */

const PROVIDERS = /** @type {const} */ ({ lmstudio: 'LM Studio', ollama: 'Ollama' });
let initialized = false;
let currentStatus;
let settingsDialog;
let resultDialog;
let panelText = '';
let panelTask;
let panelController;
let panelRunning = false;
let briefState = { key: '', text: '', controller: null, container: null, output: null };

const clip = (/** @type {any} */ value, /** @type {number} */ limit = 12000) => {
  const text = String(value ?? '');
  return text.length > limit ? text.slice(0, limit) + '\n… truncated…' : text;
};
const number = (/** @type {any} */ value) => Number.isFinite(Number(value)) ? Number(value) : 0;
/** @param {any} status */
function providerKey(status = currentStatus) {
  const key = status?.provider ?? status?.active?.provider ?? status?.settings?.provider;
  return key === 'ollama' ? 'ollama' : 'lmstudio';
}

/** @param {string} key */
function providerName(key) {
  return key === 'ollama' ? 'Ollama' : 'LM Studio';
}

/** @param {any} provider */
function modelsOf(provider) {
  return Array.isArray(provider?.models)
    ? provider.models.map(/** @param {any} model */ model => typeof model === 'string' ? model : model?.id ?? model?.name).filter(Boolean)
    : [];
}

/** @param {any} status */
function statusProvider(status, key = providerKey(status)) {
  return status?.[key === 'ollama' ? 'ollama' : 'lmStudio'] ?? {};
}

/** @param {any} status @param {string} key */
function modelsFor(status, key) {
  const models = modelsOf(statusProvider(status, key));
  if (models.length) return models;
  return Array.isArray(status?.active?.models)
    ? status.active.models.map(/** @param {any} model */ model => typeof model === 'string' ? model : model?.id ?? model?.name).filter(Boolean)
    : [];
}

/** @param {any} status */
function activeReachable(status = currentStatus) {
  if (!status || status.error) return false;
  if (typeof status.active?.reachable === 'boolean') return status.active.reachable;
  return statusProvider(status, providerKey(status))?.reachable === true;
}

/** @param {any} status */
function activeModel(status = currentStatus) {
  return status?.active?.model ?? status?.settings?.model ?? modelsOf(statusProvider(status, providerKey(status)))[0] ?? '';
}

/** @param {any} status @param {boolean} [loading] */
export function renderAiPill(status = currentStatus, loading = false) {
  const slot = $('#ai-pill-slot');
  if (!slot) return;
  const key = providerKey(status);
  const reachable = activeReachable(status);
  const models = modelsFor(status, key);
  const model = activeModel(status);
  const label = !status || status.error ? 'AI Offline' : reachable ? providerName(key) : 'AI Offline';
  const stateLabel = !status || status.error ? 'offline' : reachable ? 'online' : 'offline';
  const options = models.length
    ? models.map(item => `<option value="${esc(item)}"${item === model ? ' selected' : ''}>${esc(item)}</option>`).join('')
    : `<option value="">${status?.error ? 'Configure local AI' : 'No model found'}</option>`;
  slot.innerHTML = `<div class="ai-pill" data-state="${stateLabel}">
    <span class="ai-dot" aria-hidden="true"></span>
    <span class="ai-pill-provider">${esc(label)}${loading ? ' · checking' : ''}</span>
    <label class="sr-only" for="ai-model-select">Local AI model</label>
    <select class="ai-model-select" id="ai-model-select" ${!reachable || !models.length ? 'disabled' : ''}>${options}</select>
    <button class="ai-icon-button" type="button" data-ai-action="ai-refresh" title="Probe local AI" aria-label="Probe local AI">↻</button>
    <button class="ai-icon-button" type="button" data-ai-action="ai-settings" title="AI and workspace settings" aria-label="AI and workspace settings">⚙</button>
  </div>`;
}

/** @param {boolean} [refresh] @returns {Promise<any>} */
export async function getAiStatus(refresh = false) {
  state.ai.loading = true;
  try {
    const status = await api('/api/ai/status' + (refresh ? '?refresh=1' : ''));
    currentStatus = status;
    state.ai.status = status;
    return status;
  } catch (error) {
    const result = { error: /** @type {Error} */ (error).message || 'Local AI status is unavailable.' };
    currentStatus = result;
    state.ai.status = result;
    return result;
  } finally {
    state.ai.loading = false;
  }
}

/** @param {AiRequest} request @param {AiHandlers} [handlers] @returns {Promise<{ text: string, error?: string, aborted?: boolean }>} */
export async function streamAi(request, handlers = {}) {
  const messages = Array.isArray(request?.messages) ? request.messages : [];
  if (!messages.length) return { text: '', error: 'No AI prompt was provided.' };
  const controller = new AbortController();
  /** @type {ReadableStreamDefaultReader<Uint8Array> | null} */
  let activeReader = null;
  const relay = () => {
    controller.abort();
    void activeReader?.cancel().catch(() => {});
  };
  if (handlers.signal?.aborted) controller.abort();
  handlers.signal?.addEventListener('abort', relay, { once: true });
  let text = '';
  let finished = false;
  try {
    const response = await fetch('/api/ai/stream', {
      method: 'POST',
      headers: { Accept: 'text/event-stream', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...request, messages }),
      signal: controller.signal
    });
    if (!response.ok) {
      let message = 'Local AI request failed.';
      try {
        const body = await response.json();
        if (body?.error) message = body.error;
      } catch { /* keep the generic message */ }
      return { text, error: message };
    }
    if (!response.body) return { text, error: 'The local AI stream was empty.' };
    const reader = response.body.getReader();
    activeReader = reader;
    const decoder = new TextDecoder();
    let buffer = '';
    const dispatch = (block) => {
      let event = 'message';
      const data = [];
      for (const raw of block.split(/\r?\n/)) {
        if (raw.startsWith('event:')) event = raw.slice(6).trim();
        else if (raw.startsWith('data:')) data.push(raw.slice(5).trimStart());
      }
      if (!data.length) return;
      let payload;
      try { payload = JSON.parse(data.join('\n')); } catch { return; }
      if (event === 'meta') handlers.onMeta?.(payload);
      else if (event === 'delta') {
        const chunk = String(payload.text ?? payload.delta ?? '');
        if (chunk) {
          text += chunk;
          handlers.onDelta?.(chunk);
        }
      } else if (event === 'done') {
        finished = true;
        if (typeof payload.text === 'string' && payload.text.length >= text.length) text = payload.text;
        handlers.onDone?.(payload);
      } else if (event === 'error') {
        handlers.onDone?.(payload);
        throw new Error(payload.error || 'Local AI stream failed.');
      }
    };
    while (!finished) {
      const read = await reader.read();
      if (read.done) break;
      buffer += decoder.decode(read.value, { stream: true });
      let split;
      while ((split = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        dispatch(block);
      }
    }
    if (buffer.trim()) dispatch(buffer);
    if (finished && text) return { text };
    if (controller.signal.aborted) return { text, aborted: true };
    return text ? { text } : { text, error: 'The local model returned no text.' };
  } catch (error) {
    if (controller.signal.aborted) return { text, aborted: true };
    return { text, error: /** @type {Error} */ (error).message || 'Local AI request failed.' };
  } finally {
    activeReader = null;
    handlers.signal?.removeEventListener('abort', relay);
  }
}

/** @param {AiRequest} request */
export async function completeAi(request) {
  try {
    return await postJSON('/api/ai/complete', request);
  } catch (error) {
    return { error: /** @type {Error} */ (error).message || 'Local AI request failed.' };
  }
}

function ensureResultPanel() {
  if (resultDialog) return resultDialog;
  resultDialog = document.createElement('dialog');
  resultDialog.id = 'ai-result-dialog';
  resultDialog.className = 'ai-modal ai-result-dialog';
  resultDialog.setAttribute('aria-labelledby', 'ai-result-title');
  resultDialog.innerHTML = `<div class="ai-modal-shell">
    <header class="ai-modal-head"><div><span class="eyebrow">Local AI</span><h2 id="ai-result-title">AI result</h2><p class="muted small" id="ai-result-meta"></p></div><button class="icon-button" type="button" data-ai-panel="close" aria-label="Close AI result">×</button></header>
    <div class="ai-result-status" id="ai-result-status" role="status">Ready.</div>
    <pre class="ai-output" id="ai-result-output" aria-live="polite"></pre>
    <p class="ai-panel-error" id="ai-result-error" role="alert" hidden></p>
    <footer class="ai-modal-foot"><button type="button" data-ai-panel="stop">Stop</button><button type="button" data-ai-panel="retry" disabled>Retry</button><button type="button" data-ai-panel="copy" disabled>Copy</button><button type="button" class="primary" data-ai-panel="configure">Configure local AI</button></footer>
  </div>`;
  document.body.append(resultDialog);
  resultDialog.addEventListener('click', event => {
    const button = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target)).closest('[data-ai-panel]');
    if (!button) return;
    const action = button.dataset.aiPanel;
    if (action === 'close') resultDialog?.close();
    if (action === 'stop') panelController?.abort();
    if (action === 'retry' && panelTask) void runPanelTask(panelTask);
    if (action === 'copy') void copyText(panelText);
    if (action === 'configure') openAiSettings();
  });
  resultDialog.addEventListener('close', () => {
    if (panelRunning) panelController?.abort();
    panelRunning = false;
  });
  resultDialog.addEventListener('keydown', event => event.stopPropagation());
  return resultDialog;
}

/** @param {{ title: string, meta?: string }} input */
function openResultPanel({ title, meta = '' }) {
  const dialog = ensureResultPanel();
  if (!dialog.open) dialog.showModal();
  const titleNode = $('#ai-result-title');
  if (titleNode) titleNode.textContent = title;
  const metaNode = $('#ai-result-meta');
  if (metaNode) metaNode.textContent = meta;
  const output = $('#ai-result-output');
  if (output) output.textContent = '';
  const error = $('#ai-result-error');
  if (error) { error.hidden = true; error.textContent = ''; }
  const status = $('#ai-result-status');
  if (status) status.textContent = 'Ready.';
  return dialog;
}

function setPanelButtons({ running = false, copy = false, retry = false }) {
  const stop = /** @type {HTMLButtonElement | null} */ ($('[data-ai-panel="stop"]'));
  const copyNode = /** @type {HTMLButtonElement | null} */ ($('[data-ai-panel="copy"]'));
  const retryNode = /** @type {HTMLButtonElement | null} */ ($('[data-ai-panel="retry"]'));
  if (stop) stop.disabled = !running;
  if (copyNode) copyNode.disabled = !copy;
  if (retryNode) retryNode.disabled = !retry;
}

function panelError(message) {
  const node = $('#ai-result-error');
  if (!node) return;
  node.textContent = message;
  node.hidden = !message;
}

/** @param {{ title: string, meta?: string, messages: any[], maxTokens?: number, temperature?: number }} config */
async function runPanelTask(config) {
  const status = await getAiStatus();
  if (!activeReachable(status)) {
    openResultPanel(config);
    panelText = '';
    setPanelButtons({ retry: true });
    panelError('Local AI is offline. Start LM Studio or Ollama, then configure a reachable endpoint.');
    const statusNode = $('#ai-result-status');
    if (statusNode) statusNode.textContent = 'Offline.';
    panelTask = config;
    return;
  }
  panelController?.abort();
  const controller = new AbortController();
  panelController = controller;
  panelTask = config;
  panelText = '';
  openResultPanel(config);
  panelRunning = true;
  const output = $('#ai-result-output');
  if (output) output.textContent = '';
  panelError('');
  const statusNode = $('#ai-result-status');
  if (statusNode) statusNode.textContent = 'Thinking with ' + providerName(providerKey(status)) + '…';
  setPanelButtons({ running: true });
  const result = await streamAi({
    messages: config.messages,
    maxTokens: config.maxTokens ?? 1400,
    temperature: config.temperature
  }, {
    signal: controller.signal,
    onDelta: chunk => {
      panelText += String(chunk ?? '');
      if (output) {
        output.textContent = panelText;
        output.scrollTop = output.scrollHeight;
      }
    },
    onDone: payload => {
      if (typeof payload.text === 'string' && payload.text.length >= panelText.length) panelText = payload.text;
    }
  });
  panelRunning = false;
  if (output) output.textContent = panelText;
  if (result.aborted) {
    if (statusNode) statusNode.textContent = 'Stopped.';
    setPanelButtons({ copy: Boolean(panelText), retry: true });
    return;
  }
  if (result.error) {
    panelError(result.error);
    if (statusNode) statusNode.textContent = 'Could not finish.';
    setPanelButtons({ copy: Boolean(panelText), retry: true });
    if (!activeReachable(await getAiStatus())) panelError(result.error + ' Configure a reachable local model and retry.');
    return;
  }
  if (statusNode) statusNode.textContent = 'Done.';
  setPanelButtons({ copy: Boolean(panelText), retry: true });
}

function ensureSettings() {
  if (settingsDialog) return settingsDialog;
  settingsDialog = document.createElement('dialog');
  settingsDialog.id = 'ai-settings-dialog';
  settingsDialog.className = 'ai-modal ai-settings-dialog';
  settingsDialog.setAttribute('aria-labelledby', 'ai-settings-title');
  settingsDialog.innerHTML = `<form class="ai-settings-form" id="ai-settings-form">
    <header class="ai-modal-head"><div><span class="eyebrow">Local AI</span><h2 id="ai-settings-title">AI &amp; Workspace Settings</h2><p class="muted small">Local endpoints only. Tokens and settings stay on this machine.</p></div><button class="icon-button" type="button" data-ai-settings-close aria-label="Close settings">×</button></header>
    <div class="ai-settings-status" id="ai-settings-status" role="status">Checking local providers…</div>
    <div class="ai-settings-grid">
      <label for="ai-provider">Provider</label><select id="ai-provider"><option value="lmstudio">LM Studio</option><option value="ollama">Ollama</option></select>
      <label for="ai-lm-url">LM Studio URL</label><input id="ai-lm-url" type="url" placeholder="http://127.0.0.1:1234/v1">
      <label for="ai-ollama-url">Ollama URL</label><input id="ai-ollama-url" type="url" placeholder="http://127.0.0.1:11434">
      <label for="ai-model">Model</label><select id="ai-model"></select>
      <label for="ai-temperature">Temperature</label><input id="ai-temperature" type="number" min="0" max="2" step="0.05" value="0.2">
      <label for="ai-max-tokens">Max tokens</label><input id="ai-max-tokens" type="number" min="64" max="32768" step="1" value="1400">
      <label for="ai-max-context">Max context</label><input id="ai-max-context" type="number" min="512" max="131072" step="1" value="8192">
      <label for="ai-workspace-root">Workspace root</label><input id="ai-workspace-root" type="text" placeholder="/home/you/Projects">
    </div>
    <p class="ai-settings-error" id="ai-settings-error" role="alert" hidden></p>
    <div class="ai-modal-foot"><button type="button" data-ai-settings-test>Test Connection</button><button type="submit" class="primary">Save settings</button></div>
  </form>`;
  document.body.append(settingsDialog);
  settingsDialog.addEventListener('click', event => {
    const close = /** @type {Element} */ (event.target).closest('[data-ai-settings-close]');
    if (close) settingsDialog?.close();
    const test = /** @type {Element} */ (event.target).closest('[data-ai-settings-test]');
    if (test) void testSettingsConnection();
  });
  settingsDialog.querySelector('#ai-provider')?.addEventListener('change', () => fillSettingsModels());
  settingsDialog.querySelector('#ai-settings-form')?.addEventListener('submit', event => {
    event.preventDefault();
    void saveSettings();
  });
  settingsDialog.addEventListener('keydown', event => event.stopPropagation());
  return settingsDialog;
}

function settingsError(message = '') {
  const node = $('#ai-settings-error');
  if (!node) return;
  node.textContent = message;
  node.hidden = !message;
}

function settingsStatusText(status) {
  if (!status || status.error) return 'Local AI is offline. Start LM Studio or Ollama and test the connection.';
  const lm = status.lmStudio ?? {};
  const ollama = status.ollama ?? {};
  return `LM Studio: ${lm.reachable ? 'reachable' : 'offline'} · ${modelsFor(status, 'lmstudio').length} model(s). Ollama: ${ollama.reachable ? 'reachable' : 'offline'} · ${modelsFor(status, 'ollama').length} model(s).`;
}

function fillSettingsModels() {
  const provider = /** @type {HTMLSelectElement | null} */ ($('#ai-provider'))?.value;
  const select = /** @type {HTMLSelectElement | null} */ ($('#ai-model'));
  if (!select) return;
  const status = currentStatus;
  const models = modelsFor(status, provider === 'ollama' ? 'ollama' : 'lmstudio');
  const selected = select.value || activeModel(status);
  select.innerHTML = models.length
    ? models.map(model => `<option value="${esc(model)}"${model === selected ? ' selected' : ''}>${esc(model)}</option>`).join('')
    : '<option value="">No models found</option>';
  if (models.length && !models.includes(select.value)) select.value = models[0];
}

/** @param {any} status */
function fillSettings(status) {
  const settings = status?.settings ?? {};
  const provider = /** @type {HTMLSelectElement | null} */ ($('#ai-provider'));
  if (provider) provider.value = providerKey(status);
  const set = (selector, value) => {
    const node = /** @type {HTMLInputElement | null} */ ($(selector));
    if (node) node.value = value == null ? '' : String(value);
  };
  set('#ai-lm-url', settings.lmStudioUrl ?? status?.lmStudio?.url ?? '');
  set('#ai-ollama-url', settings.ollamaUrl ?? status?.ollama?.url ?? '');
  set('#ai-temperature', settings.temperature ?? 0.2);
  set('#ai-max-tokens', settings.maxTokens ?? 1400);
  set('#ai-max-context', settings.maxContext ?? 8192);
  fillSettingsModels();
  const model = /** @type {HTMLSelectElement | null} */ ($('#ai-model'));
  if (model && settings.model && [...model.options].some(option => option.value === settings.model)) model.value = settings.model;
  const statusNode = $('#ai-settings-status');
  if (statusNode) statusNode.textContent = settingsStatusText(status);
}

async function refreshSettings() {
  const [status, workspace] = await Promise.all([getAiStatus(true), api('/api/git/workspace').catch(() => ({}))]);
  currentStatus = status;
  fillSettings(status);
  const root = /** @type {HTMLInputElement | null} */ ($('#ai-workspace-root'));
  if (root && workspace?.root) root.value = workspace.root;
  return status;
}

export function openAiSettings() {
  ensureSettings();
  const dialog = /** @type {HTMLDialogElement} */ (settingsDialog);
  settingsError('');
  if (!dialog.open) dialog.showModal();
  const statusNode = $('#ai-settings-status');
  if (statusNode) statusNode.textContent = 'Checking local providers…';
  void refreshSettings().catch(error => settingsError(/** @type {Error} */ (error).message));
  $('#ai-provider')?.focus();
}

async function testSettingsConnection() {
  settingsError('');
  const statusNode = $('#ai-settings-status');
  if (statusNode) statusNode.textContent = 'Testing local providers…';
  const status = await getAiStatus(true);
  currentStatus = status;
  fillSettings(status);
  renderAiPill(status);
  if (status.error) settingsError(status.error);
}

async function saveSettings() {
  settingsError('');
  const provider = /** @type {HTMLSelectElement | null} */ ($('#ai-provider'));
  const input = (selector) => /** @type {HTMLInputElement | null} */ ($(selector))?.value ?? '';
  const payload = {
    provider: provider?.value ?? 'lmstudio',
    lmStudioUrl: input('#ai-lm-url').trim(),
    ollamaUrl: input('#ai-ollama-url').trim(),
    model: /** @type {HTMLSelectElement | null} */ ($('#ai-model'))?.value ?? '',
    temperature: Number(input('#ai-temperature')),
    maxTokens: Number(input('#ai-max-tokens')),
    maxContext: Number(input('#ai-max-context'))
  };
  if (!payload.lmStudioUrl || !payload.ollamaUrl) {
    settingsError('Enter both local endpoint URLs.');
    return;
  }
  const result = await postJSON('/api/ai/config', payload).catch(error => ({ error: /** @type {Error} */ (error).message }));
  if (result?.error) {
    settingsError(result.error);
    return;
  }
  const workspace = input('#ai-workspace-root').trim();
  if (workspace) {
    const workspaceResult = await postJSON('/api/git/workspace', { action: 'set-root', root: workspace }).catch(error => ({ error: /** @type {Error} */ (error).message }));
    if (workspaceResult?.error) {
      settingsError('AI settings saved, but the workspace root could not be saved: ' + workspaceResult.error);
      renderAiPill(result.status ?? result);
      return;
    }
  }
  const status = await getAiStatus(true);
  fillSettings(status);
  renderAiPill(status);
  const statusNode = $('#ai-settings-status');
  if (statusNode) statusNode.textContent = 'Saved. ' + settingsStatusText(status);
  toast('Local AI settings saved.', 'success');
}

/** @param {any} pr */
function prPrompt(pr) {
  const files = (pr.files ?? []).slice(0, 18).map(/** @param {any} file */ file =>
    `FILE ${file.path} (+${number(file.additions)} −${number(file.deletions)})\n${clip(file.patch, 5000)}`
  ).join('\n\n');
  const checks = [...(pr.checks ?? []), ...(pr.runs ?? [])].slice(0, 20).map(/** @param {any} check */ check =>
    `${check.name ?? check.context ?? 'check'}: ${check.conclusion ?? check.status ?? check.state ?? 'unknown'}`
  ).join('\n');
  return [
    { role: 'system', content: 'You are a precise senior code reviewer. Return concise Markdown with sections: Summary, Potential Bugs or Regressions, Merge Readiness. Do not invent facts. Focus on actionable risks, tests, and missing edge cases.' },
    { role: 'user', content: `Review this pull request for merge readiness.\n\nRepository: ${pr.repo}\nPR: #${pr.number} ${pr.title}\nAuthor: ${pr.author ?? 'unknown'}\nBase/head: ${pr.base ?? '?'} ← ${pr.head ?? '?'}\nMerge state: ${pr.mergeState ?? 'unknown'}\nBody:\n${clip(plainText(pr.body), 6000)}\n\nChanged files:\n${files || 'No patches available.'}\n\nChecks:\n${checks || 'No checks loaded.'}` }
  ];
}

/** @param {any} detail */
function runPrompt(detail) {
  const jobs = (detail.jobs ?? []).map(/** @param {any} job */ job =>
    `JOB ${job.name}: ${job.conclusion ?? job.status ?? 'unknown'}\n${(job.steps ?? []).map(/** @param {any} step */ step => `- ${step.name}: ${step.conclusion ?? step.status ?? 'unknown'}`).join('\n')}`
  ).join('\n\n');
  const run = detail.run ?? {};
  return [
    { role: 'system', content: 'You diagnose CI failures. Return concise Markdown: Probable Root Cause, Evidence, Next 3 Actions. Use only the supplied run and job facts.' },
    { role: 'user', content: `Diagnose this failed workflow run.\nRepository: ${run.repo ?? detail.repo ?? 'unknown'}\nWorkflow: ${run.name ?? 'unknown'}\nRun: ${run.title ?? run.name ?? 'unknown'}\nBranch: ${run.branch ?? 'unknown'}\nCommit: ${run.sha ?? 'unknown'}\nAttempt: ${run.attempt ?? 'unknown'}\nStatus: ${run.conclusion ?? run.status ?? 'unknown'}\n\nJobs and steps:\n${clip(jobs, 14000) || 'No job details were loaded.'}` }
  ];
}

/** @param {any} issue @param {any[]} comments */
function issuePrompt(issue, comments = []) {
  return [
    { role: 'system', content: 'You triage GitHub issues. Return concise Markdown with: Severity, Probable Root Cause, Suggested Labels, First Checks. Do not invent code details that are not in the issue.' },
    { role: 'user', content: `Triage this issue.\nRepository: ${issue.repo}\nIssue: #${issue.number} ${issue.title}\nAuthor: ${issue.author ?? 'unknown'}\nLabels: ${(issue.labels ?? []).join(', ') || 'none'}\nBody:\n${clip(plainText(issue.body), 10000)}\n\nComments:\n${comments.map(/** @param {any} comment */ comment => `- ${comment.author ?? 'unknown'}: ${clip(plainText(comment.body), 1600)}`).join('\n') || 'No comments loaded.'}` }
  ];
}

/** @param {string} text */
function briefPrompt(text) {
  return [
    { role: 'system', content: 'You are a pragmatic engineering lead. Write a short Markdown daily brief with 3 to 5 bullet actions. Prioritize failing CI, review requests, stale work, and open issues. Do not invent facts.' },
    { role: 'user', content: text }
  ];
}

function dailyBriefContext() {
  const hub = state.data?.github ?? {};
  const prs = (hub.prs ?? []).filter(/** @param {any} pr */ pr => pr.state === 'open');
  const failures = hub.failures ?? [];
  const issues = hub.issues ?? [];
  const stale = prs.filter(/** @param {any} pr */ pr => pr.updatedAt && Date.now() - new Date(pr.updatedAt).getTime() > 7 * 86_400_000);
  const lines = [
    `Open pull requests: ${prs.length}`,
    `Review requests: ${(hub.reviewRequests ?? []).length}`,
    `Observed CI failures: ${failures.length}`,
    `Stale pull requests: ${stale.length}`,
    `Issues loaded: ${issues.length}`,
    '',
    'Attention queue:',
    ...(prs.length ? prs.slice(0, 8).map(/** @param {any} pr */ pr => `- ${pr.repo} #${pr.number} ${pr.title}${failures.includes(pr.url) ? ' [CI failure]' : ''}`) : ['- None']),
    '',
    'Open issues:',
    ...(issues.length ? issues.slice(0, 5).map(/** @param {any} issue */ issue => `- ${issue.repo} #${issue.number} ${issue.title}`) : ['- None'])
  ];
  return lines.join('\n');
}

/** @param {HTMLElement | null} container */
export function mountDailyBrief(container) {
  if (!container) return;
  if (briefState.container && briefState.container !== container) briefState.controller?.abort();
  briefState.container = container;
  const key = state.data?.github?.capturedAt ?? 'live';
  if (briefState.key !== key) {
    briefState.key = key;
    briefState.text = '';
  }
  container.innerHTML = `<section class="panel ai-brief">
    <div class="panel-head"><div><h2>AI Daily Brief</h2><span class="muted">Local model · built from the loaded portfolio</span></div><div class="header-actions"><button type="button" data-ai-action="ai-brief-start">${briefState.text ? 'Regenerate' : 'Generate brief'}</button><button type="button" data-ai-action="ai-brief-stop" disabled>Stop</button></div></div>
    <div class="panel-inner"><p class="ai-brief-output" id="ai-brief-output" aria-live="polite">${briefState.text ? esc(briefState.text) : 'Generate a short action plan for the loaded pull requests, CI failures, and issues.'}</p>
    <div class="header-actions ai-brief-foot"><button type="button" class="ghost" data-ai-action="ai-brief-copy"${briefState.text ? '' : ' disabled'}>Copy brief</button><button type="button" class="ghost" data-ai-action="ai-settings">Local AI settings</button></div></div>
  </section>`;
  briefState.output = container.querySelector('#ai-brief-output');
}

async function startDailyBrief() {
  const output = briefState.output;
  if (!output) return;
  const status = await getAiStatus();
  if (!activeReachable(status)) {
    output.textContent = 'Local AI is offline. Start LM Studio or Ollama, then configure a reachable endpoint.';
    toast('Local AI is offline. Open AI settings to configure it.', 'error');
    return;
  }
  briefState.controller?.abort();
  const controller = new AbortController();
  briefState.controller = controller;
  briefState.text = '';
  // Reasoning models can think for a while before their first visible token.
  output.textContent = 'Thinking locally…';
  output.classList.add('ai-thinking');
  const stop = /** @type {HTMLButtonElement | null} */ ($('[data-ai-action="ai-brief-stop"]'));
  if (stop) stop.disabled = false;
  const result = await streamAi({ messages: briefPrompt(dailyBriefContext()), maxTokens: 700, temperature: 0.2 }, {
    signal: controller.signal,
    onDelta: chunk => {
      if (!briefState.container?.isConnected) {
        controller.abort();
        return;
      }
      briefState.text += String(chunk ?? '');
      if (briefState.output) {
        briefState.output.classList.remove('ai-thinking');
        briefState.output.textContent = briefState.text;
      }
    }
  });
  output.classList.remove('ai-thinking');
  if (briefState.controller === controller) briefState.controller = null;
  if (stop) stop.disabled = true;
  if (result.aborted) {
    if (output) output.textContent = briefState.text || 'Stopped.';
    return;
  }
  if (result.error) {
    if (output) output.textContent = result.error;
    return;
  }
  briefState.text = result.text || briefState.text;
  if (output) output.textContent = briefState.text || 'The local model returned no brief.';
}

/** @param {string} url */
async function issueDetail(url) {
  const result = await api('/api/issue?url=' + encodeURIComponent(url)).catch(() => null);
  if (result && !result.error) return result;
  return null;
}

async function triageIssue(url, repo) {
  const detail = await issueDetail(url);
  const issue = detail?.issue ?? state.data?.github?.issues?.find(/** @param {any} item */ item => item.url === url) ?? { url, repo, title: 'Issue', number: '', labels: [] };
  const comments = detail?.comments ?? detail?.issue?.commentsList ?? [];
  await runPanelTask({
    title: 'AI issue triage',
    meta: `${issue.repo ?? repo ?? 'Repository'} · #${issue.number ?? ''}`,
    messages: issuePrompt(issue, comments),
    maxTokens: 1000
  });
}

async function reviewPR() {
  let pr = state.selection;
  if (!pr || pr.error) {
    if (!state.selectionURL) return;
    pr = await api('/api/pr?url=' + encodeURIComponent(state.selectionURL)).catch(() => null);
  }
  if (!pr || pr.error) {
    toast('Load a pull request before asking for a review.', 'error');
    return;
  }
  await runPanelTask({
    title: 'AI code review',
    meta: `${pr.repo} · #${pr.number} · ${pr.files?.length ?? 0} changed file(s)`,
    messages: prPrompt(pr),
    maxTokens: 1500
  });
}

async function diagnoseRun(repo, runId) {
  let detail = state.actionsState?.detail;
  if (!detail || String(detail.run?.id) !== String(runId)) {
    detail = await api('/api/actions?' + new URLSearchParams({ repo, id: runId })).catch(() => null);
  }
  if (!detail || detail.error) {
    toast('Could not load this workflow run.', 'error');
    return;
  }
  await runPanelTask({
    title: 'AI failure diagnosis',
    meta: `${repo} · ${detail.run?.name ?? 'workflow'} · attempt ${detail.run?.attempt ?? '—'}`,
    messages: runPrompt({ ...detail, repo }),
    maxTokens: 1200
  });
}

async function explainDeployment(repo, environment) {
  const history = await api('/api/deployment-history?' + new URLSearchParams({ repo, environment })).catch(() => null);
  if (!history || history.error) {
    toast(history?.error ?? 'Could not load deployment history.', 'error');
    return;
  }
  const rows = (history.deployments ?? []).slice(0, 12);
  const latest = rows[0];
  await runPanelTask({
    title: 'Deployment explanation',
    meta: `${repo} · ${environment}`,
    maxTokens: 900,
    messages: [
      { role: 'system', content: 'Explain the current deployment state from the supplied GitHub deployment records. Return concise Markdown with Current State, Risks, and Next Checks. Do not invent logs or causes.' },
      { role: 'user', content: `Repository: ${repo}\nEnvironment: ${environment}\nLatest: ${latest ? `${latest.state} · ${latest.sha?.slice(0, 12) ?? 'unknown commit'} · ${latest.ref ?? 'unknown ref'} · ${latest.actor ?? 'unknown actor'}` : 'No deployments observed'}\n\nRecent history:\n${rows.map(/** @param {any} row */ row => `- ${row.state} · ${row.sha?.slice(0, 10) ?? 'unknown'} · ${row.updatedAt ?? 'unknown time'}${row.description ? ' · ' + row.description : ''}`).join('\n') || 'None.'}` }
    ]
  });
}

async function draftReleaseNotes(repo, tag, baseInput) {
  const catalog = await api('/api/releases?' + new URLSearchParams({ repo })).catch(() => null);
  if (!catalog || catalog.error) {
    toast(catalog?.error ?? 'Could not load releases.', 'error');
    return;
  }
  const tags = catalog.tags ?? [];
  const head = tag || tags[0]?.name;
  const index = tags.findIndex(/** @param {any} item */ item => item.name === head);
  const base = baseInput || tags[index + 1]?.name || tags[1]?.name;
  if (!head || !base || head === base) {
    toast('At least two tags are needed to draft release notes.', 'error');
    return;
  }
  const comparison = await api('/api/compare-tags?' + new URLSearchParams({ repo, base, head })).catch(() => null);
  if (!comparison || comparison.error) {
    toast(comparison?.error ?? 'Could not compare tags.', 'error');
    return;
  }
  const existing = (catalog.releases ?? []).find(/** @param {any} release */ release => release.tag === head);
  const commits = (comparison.commits ?? []).map(/** @param {any} commit */ commit => `- ${commit.title} (${String(commit.sha).slice(0, 8)})`).join('\n');
  await runPanelTask({
    title: 'Draft release notes',
    meta: `${repo} · ${base} → ${head}`,
    maxTokens: 1200,
    messages: [
      { role: 'system', content: 'Write copy-ready GitHub release notes in Markdown. Use a short summary, grouped changes, and a testing or upgrade note only when the supplied commits support it. Do not invent changes.' },
      { role: 'user', content: `Repository: ${repo}\nPrevious tag: ${base}\nRelease tag: ${head}\nExisting notes:\n${clip(plainText(existing?.body), 6000) || 'None.'}\n\nCommits in this comparison:\n${clip(commits, 16000)}\n\nChanged files:\n${(comparison.files ?? []).slice(0, 80).map(/** @param {any} file */ file => `- ${file.path} (${file.status}, +${file.additions}/-${file.deletions})`).join('\n') || 'None loaded.'}` }
    ]
  });
}

/** @param {HTMLElement} button */
async function handleAiAction(button) {
  const action = button.dataset.aiAction;
  const repo = button.dataset.repo ?? '';
  if (action === 'ai-settings' || action === 'ai-configure' || action === 'settings') { openAiSettings(); return; }
  if (action === 'ai-refresh') {
    const status = await getAiStatus(true);
    renderAiPill(status);
    return;
  }
  if (action === 'ai-triage-repo') {
    openFixTab({ repo, mode: 'triage', autoRun: true });
    return;
  }
  if (action === 'ai-issue-triage') {
    await triageIssue(button.dataset.issue ?? '', repo);
    return;
  }
  if (action === 'ai-issue-fix') {
    openFixTab({ repo, mode: 'issues', issue: button.dataset.issue, autoRun: true });
    return;
  }
  if (action === 'ai-pr-review') { await reviewPR(); return; }
  if (action === 'ai-run-diagnose') {
    await diagnoseRun(repo, button.dataset.run ?? '');
    return;
  }
  if (action === 'ai-run-fix') {
    const detail = state.actionsState?.detail;
    openFixTab({
      repo, mode: 'issues', autoRun: true,
      failureContext: {
        repo, runId: button.dataset.run, runName: button.dataset.name ?? detail?.run?.name,
        conclusion: detail?.run?.conclusion, branch: detail?.run?.branch, sha: detail?.run?.sha
      }
    });
    return;
  }
  if (action === 'ai-deployment-explain') {
    await explainDeployment(repo, button.dataset.environment ?? '');
    return;
  }
  if (action === 'ai-release-notes') {
    await draftReleaseNotes(repo, button.dataset.tag, button.dataset.base);
    return;
  }
  if (action === 'ai-brief-start') { await startDailyBrief(); return; }
  if (action === 'ai-brief-stop') {
    briefState.controller?.abort();
    briefState.controller = null;
    const stop = /** @type {HTMLButtonElement | null} */ ($('[data-ai-action="ai-brief-stop"]'));
    if (stop) stop.disabled = true;
    return;
  }
  if (action === 'ai-brief-copy') {
    if (briefState.text) await copyText(briefState.text);
  }
}

function installDelegation() {
  document.addEventListener('click', event => {
    const button = /** @type {HTMLElement | null} */ (/** @type {Element} */ (event.target)).closest('[data-ai-action]');
    if (!button) return;
    event.preventDefault();
    event.stopPropagation();
    void handleAiAction(button);
  }, true);
  document.addEventListener('change', event => {
    const target = /** @type {HTMLSelectElement} */ (event.target);
    if (!target?.classList?.contains('ai-model-select')) return;
    if (!target.value) return;
    const settings = currentStatus?.settings ?? {};
    void postJSON('/api/ai/config', { ...settings, model: target.value }).then(async result => {
      if (result?.error) toast(result.error, 'error');
      const status = await getAiStatus(true);
      renderAiPill(status);
    }).catch(error => toast(/** @type {Error} */ (error).message, 'error'));
  });
  // The dialogs stop their own keydown events before they reach the app's
  // global shortcut handler, so typing and native Escape still work.
}

export async function initAiUi() {
  if (initialized) return;
  initialized = true;
  installDelegation();
  ensureResultPanel();
  ensureSettings();
  renderAiPill(undefined, true);
  const status = await getAiStatus();
  renderAiPill(status);
}

// Keep a stable status reference for other modules that inspect the cache.
export function aiStatusSnapshot() {
  return currentStatus;
}
