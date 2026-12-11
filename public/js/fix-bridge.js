import { go, state } from './state.js';

/**
 * Hand an entity or failure to the Fix view, then switch to it.
 * @param {{ repo?: string, mode?: 'issues' | 'triage' | 'ship', issue?: string, failureContext?: any, autoRun?: boolean, [key: string]: any }} context
 */
export function openFixTab(context = {}) {
  const repo = typeof context.repo === 'string' ? context.repo : '';
  const mode = ['issues', 'triage', 'ship'].includes(context.mode ?? '') ? context.mode : 'issues';
  state.fixContext = { ...context, repo, mode, nonce: Date.now() };
  go('fix', {
    repo,
    mode,
    ...(typeof context.issue === 'string' && context.issue ? { issue: context.issue } : {})
  });
}

/**
 * Resolve the active Fix context from the URL plus any in-memory handoff.
 * @param {URLSearchParams} params
 */
export function fixContextFromParams(params) {
  const previous = state.fixContext ?? {};
  const repo = params.get('repo') || previous.repo || '';
  const requestedMode = params.get('mode') || previous.mode || 'issues';
  const mode = ['issues', 'triage', 'ship'].includes(requestedMode) ? requestedMode : 'issues';
  const issue = params.get('issue') || previous.issue;
  return { ...previous, repo, mode, ...(issue ? { issue } : {}) };
}
