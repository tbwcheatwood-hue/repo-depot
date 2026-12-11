import { getData, state } from '../state.js';
import {
  $, dataDate, empty, esc, item, prItem, safeLink, sourceBanner, tile
} from '../utils.js';

const main = $('#main');

/** @returns {any[]} */
const openPRs = () => (getData()?.github?.prs ?? []).filter(/** @param {any} pr */ pr => pr.state === 'open');

export function renderToday() {
  const data = getData();
  const hub = data.github;
  const prs = openPRs();
  const failures = hub.failures ?? [];
  const reviewRequests = hub.reviewRequests ?? [];
  const review = prs.filter(pr => reviewRequests.includes(pr.url));
  const failing = prs.filter(pr => failures.includes(pr.url));
  const issues = hub.issues ?? [];

  /** @type {Record<string, { title: string, count: number, html: string, empty: string }>} */
  const views = {
    open: { title: 'Open pull requests', count: prs.length, html: prs.map(pr => prItem(pr, failures)).join(''), empty: 'No open pull requests in the loaded set.' },
    checks: { title: 'Observed check failures', count: failing.length, html: failing.map(pr => prItem(pr, failures)).join(''), empty: hub.checksSampled ? 'No failures in the sampled pull requests.' : 'Check coverage is unavailable.' },
    review: { title: 'Review requests', count: review.length, html: review.map(pr => prItem(pr, failures)).join(''), empty: 'No direct review requests in the loaded set.' },
    issues: {
      title: hub.source === 'live' ? 'Assigned issues' : 'Recent issues',
      count: issues.length,
      html: issues.map(issue => safeLink(issue.url)
        ? `<a class="item" href="${esc(issue.url)}" target="_blank" rel="noopener noreferrer"><span class="symbol">◉</span><span><strong>${esc(issue.title)}</strong><small class="muted">${esc(issue.repo)} #${esc(issue.number)}</small></span><span>↗</span></a>`
        : '').join(''),
      empty: 'No issues in the loaded set.'
    }
  };
  const view = views[state.queue] ?? views.open;

  main.innerHTML = `<section class="hero"><div><div class="eyebrow">${esc(new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' }).format(new Date()))}</div><h1>Today</h1><p class="muted">Pull requests, workflow failures, and assigned issues across your GitHub workspace.</p><button class="primary" data-action="jump">Inspect a pull request ↗</button></div>
  <figure class="figure"><figcaption>PRs by last update · 7 days ending ${esc(hub.capturedAt ? new Date(hub.capturedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : 'today')}</figcaption><canvas id="activity" role="img"></canvas></figure></section>
  ${sourceBanner(hub)}
  <section class="metrics" aria-label="Portfolio metrics">
  ${tile('Repositories', hub.repos.length, 'Connected GitHub catalog', '▤', 'page', 'repositories')}
  ${tile('Open pull requests', prs.length, review.length + ' direct review requests', '⑂', 'queue', 'open')}
  ${tile('Observed check failures', hub.checksSampled ? failing.length : null, hub.checksSampled ? hub.checksSampled + ' open PRs sampled' : 'Coverage unavailable', '◔', 'queue', 'checks')}
  ${tile(hub.source === 'live' ? 'Assigned issues' : 'Recent issues', issues.length, 'Open the Issues dashboard', '◉', 'page', 'issues')}</section>
  <div class="columns"><section class="panel"><div class="panel-head"><h2>${esc(view.title)} <span class="muted">${view.count}</span></h2><select id="queue" aria-label="Attention queue">
  ${[['open', 'Open PRs'], ['checks', 'Check failures'], ['review', 'Review requests'], ['issues', hub.source === 'live' ? 'Assigned issues' : 'Recent issues']].map(([key, text]) => `<option value="${key}"${key === state.queue ? ' selected' : ''}>${esc(text)}</option>`).join('')}</select></div>
  ${view.html || empty(view.empty)}</section>
  <section class="panel"><div class="panel-head"><h2>GitHub Actions</h2><button data-action="page" data-value="actions">Open Actions</button></div>
  <div class="panel-inner"><h3>Repos with observed PR failures</h3><p class="muted">Jump to recent runs for a repository.</p></div>
  ${[...new Set(failing.map(pr => pr.repo))].map(repo => item({ title: repo.split('/')[1], meta: failing.filter(pr => pr.repo === repo).length + ' PRs with observed failures', icon: '▷', action: 'actions-repo', value: repo })).join('') || empty('No repositories with observed failures in the loaded set.')}
</section></div>`;
  drawActivity();
}

export function drawActivity() {
  const canvas = $('#activity');
  if (!(canvas instanceof HTMLCanvasElement)) return;
  const data = getData();
  if (!data?.github) return;
  const dates = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(data.github.capturedAt ?? Date.now());
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() - 6 + i);
    return date;
  });
  const totals = dates.map(date => (data.github.prs ?? []).filter(/** @param {any} pr */ pr => pr.updatedAt && new Date(pr.updatedAt).toDateString() === date.toDateString()).length);
  const dayLabels = dates.map(date => date.toLocaleDateString(undefined, { weekday: 'short' }));
  canvas.setAttribute('aria-label', 'PRs by last update: ' + dayLabels.map((day, i) => day + ' ' + totals[i]).join(', '));
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  const scale = devicePixelRatio || 1;
  canvas.width = w * scale;
  canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(scale, scale);
  const gap = 10;
  const step = w / totals.length;
  const max = Math.max(1, ...totals);
  ctx.font = '11px system-ui';
  ctx.textAlign = 'center';
  totals.forEach((value, i) => {
    const x = i * step + gap / 2;
    const bar = Math.max(3, value / max * (h - 39));
    const col = Math.max(1, step - gap);
    ctx.fillStyle = '#303c28'; ctx.fillRect(x, 12, col, h - 33);
    ctx.fillStyle = i === 6 ? '#d2ed8a' : '#91ad63'; ctx.fillRect(x, h - 21 - bar, col, bar);
    ctx.fillStyle = '#e2ecce';
    ctx.fillText(String(value), x + col / 2, Math.max(10, h - 26 - bar));
    ctx.fillText(dayLabels[i], x + col / 2, h - 4);
  });
}
