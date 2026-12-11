export function portfolioScreens({ $, api, data, route, go, render, header, sourceBanner, empty, esc, tag, link, dataDate, openReleaseWrite }) {
  const main = $('#main');
  const option = (value, heading, selected) => `<option value="${esc(value)}"${value === selected ? ' selected' : ''}>${esc(heading)}</option>`;
  const repos = (selected, all = false) => (all ? option('', 'All repositories', selected) : '') +
    data().github.repos.map(repo => option(repo.fullName, repo.fullName, selected)).join('');
  let issues;
  let issueSearch = '', issueAssignment = 'all';
  let release;
  const releaseViews = new Map();

  function issueFilters(params) {
    return { repo: params.get('repo') ?? '', state: ['open', 'closed', 'all'].includes(params.get('state')) ? params.get('state') : 'open' };
  }
  async function fetchIssues(view, page) {
    view.loading = true;
    view.error = '';
    const query = new URLSearchParams({ ...view.filters, page });
    if (!view.filters.repo) query.delete('repo');
    const result = await api('/api/issues?' + query).catch(() => ({ error: 'Could not load issues.' }));
    if (view !== issues) return;
    view.loading = false;
    if (result.error) view.error = result.error;
    else {
      view.items = [...new Map([...view.items, ...result.issues].map(issue => [issue.url, issue])).values()];
      view.more = result.more;
      view.page = result.page;
    }
    if (route().page === 'issues') renderIssueResults();
  }
  function renderIssues(params) {
    const filters = issueFilters(params);
    if (!issues || issues.filters.repo !== filters.repo || issues.filters.state !== filters.state) {
      issues = { filters, page: 0, items: [], more: false };
      void fetchIssues(issues, 1);
    }
    main.innerHTML = header('Issues', 'Track open and closed issues across your GitHub portfolio.') + sourceBanner() +
      `<div class="toolbar spacer"><select id="issue-repo" aria-label="Issue repository">${repos(filters.repo, true)}</select>
      <select id="issue-state" aria-label="Issue state">${['open', 'closed', 'all'].map(state => option(state, state === 'all' ? 'All states' : state[0].toUpperCase() + state.slice(1), filters.state)).join('')}</select>
      <select id="issue-assignment" aria-label="Issue assignment">${[['all','All assignees'],['mine','Assigned to me'],['none','Unassigned']].map(([value,title]) => option(value,title,issueAssignment)).join('')}</select>
      <input id="issue-search" placeholder="Filter loaded issues by title, label, or repo" aria-label="Filter loaded issues" value="${esc(issueSearch)}"></div><div id="issue-results"></div>`;
    renderIssueResults();
  }
  function renderIssueResults() {
    const container = $('#issue-results');
    if (!container || !issues) return;
    const matches = issues.items.filter(issue => {
      const search = issueSearch.trim().toLowerCase();
      return (issueAssignment === 'all' || (issueAssignment === 'mine'
        ? issue.assignees.some(user => user.toLowerCase() === data().github.owner.toLowerCase()) : !issue.assignees.length)) &&
        [issue.title, issue.repo, ...issue.labels, ...issue.assignees, String(issue.number)].some(text => text.toLowerCase().includes(search));
    });
    const counts = new Map();
    for (const issue of matches) counts.set(issue.repo, (counts.get(issue.repo) ?? 0) + 1);
    const top = [...counts].sort((a,b) => b[1] - a[1]).slice(0,8);
    container.innerHTML = `<div class="issue-metrics"><div class="panel metric-block"><span>Matching loaded issues</span><strong>${matches.length}</strong></div>
      <div class="panel metric-block"><span>Repositories represented</span><strong>${counts.size}</strong></div>
      <div class="panel metric-block"><span>Open in the current view</span><strong>${matches.filter(issue => issue.state === 'open').length}</strong></div></div>
      <div class="columns"><section class="panel"><div class="panel-head"><h2>Issue activity</h2><span class="muted">${issues.items.length} issues loaded</span></div>
      ${matches.map(issue => `<article class="issue-row"><span class="symbol" aria-hidden="true">◉</span><div>
        <h3>${link(issue.url,issue.title) || esc(issue.title)}</h3><small class="muted">${esc(issue.repo)} #${issue.number} · ${esc(dataDate(issue.updatedAt))} · ${issue.comments} comments</small>
        <div class="tags">${tag(issue.state,issue.state === 'open' ? 'good' : '')}${issue.labels.map(label => tag(label)).join('')}${issue.milestone ? tag(issue.milestone) : ''}</div>
        <small class="muted">${issue.assignees.length ? esc(issue.assignees.join(', ')) : 'Unassigned'}</small>
      </div></article>`).join('') || (!issues.loading ? empty('No matching issues in the loaded results.') : '')}
      ${issues.error ? empty(issues.error) : ''}${issues.loading ? empty('Loading issues…') : ''}
      ${!issues.loading && (issues.more || issues.error) ? '<div class="panel-inner"><button data-action="issues-more">Load more issues</button></div>' : ''}
      </section><section class="panel"><div class="panel-head"><h2>Issues by repository</h2></div>
      ${top.map(([name,count]) => `<button class="issue-count" data-action="issues-repo" data-value="${esc(name)}"><span>${esc(name)}</span><meter aria-label="${esc(name)} issue count" min="0" max="${top[0][1]}" value="${count}"></meter><span>${count}</span></button>`).join('') || empty('Repository counts appear as issues load.')}
      </section></div>`;
  }

  function freshDraft(catalog) {
    const branch = catalog.branches.find(branch => branch.name === catalog.defaultBranch) ?? catalog.branches[0];
    return { mode: catalog.tags.length ? 'existing' : 'new', tag: catalog.tags[0]?.name ?? '', branch: branch?.name ?? '',
      title: '', body: '', prerelease: false };
  }
  function editDraft(catalog, existing) {
    const branch = catalog.branches.find(branch => branch.name === existing.target || branch.sha === existing.target);
    const knownTag = catalog.tags.some(tag => tag.name === existing.tag);
    return { id: existing.id, version: existing.version, mode: knownTag ? 'existing' : 'new', tag: existing.tag,
      branch: branch?.name ?? (existing.target ? 'saved' : ''), savedTarget: existing.target, title: existing.name ?? existing.tag,
      body: existing.body ?? '', prerelease: existing.prerelease };
  }
  async function fetchReleases(view) {
    view.loading = true;
    const result = await api('/api/releases?' + new URLSearchParams({ repo: view.repo })).catch(() => ({ error: 'Could not load releases.' }));
    view.loading = false;
    view.catalog = result;
    if (!result.error) {
      view.form ??= freshDraft(result);
      view.head ??= result.tags[0]?.name ?? '';
      view.base ??= result.tags[1]?.name ?? '';
    }
    if (view === release && route().page === 'releases') render();
  }
  function renderReleases(params) {
    const repo = params.get('repo') || data().github.repos.find(item => item.name === 'Temu_Borg')?.fullName || data().github.repos[0]?.fullName;
    if (repo && release?.repo !== repo) {
      release = releaseViews.get(repo) ?? { repo };
      releaseViews.set(repo, release);
      if (!release.catalog && !release.loading) void fetchReleases(release);
    }
    const view = release;
    const catalog = view?.catalog;
    main.innerHTML = header('Releases', 'Compare Git tags and prepare a GitHub release.') + sourceBanner() +
      `<div class="toolbar spacer"><label for="release-repo">Repository</label><select id="release-repo">${repos(repo)}</select></div>` +
      (!repo ? empty('Connect GitHub to browse releases.') : !catalog ? empty('Loading tags and releases…') :
        catalog.error ? empty(catalog.error) : `<div class="release-grid"><div>
          ${renderComparison(view)}${renderDraft(view)}</div><aside class="panel"><div class="panel-head"><h2>Recent releases</h2>${tag(catalog.releases.length + ' loaded')}</div>
          ${catalog.releases.map(existing => `<article class="release-row"><h3>${link(existing.url,existing.name || existing.tag) || esc(existing.name || existing.tag)}</h3>
            <div class="tags">${tag(existing.tag)}${tag(existing.draft ? 'Draft' : existing.prerelease ? 'Prerelease' : 'Published', existing.draft ? '' : 'good')}</div>
            <small class="muted">${esc(dataDate(existing.publishedAt ?? existing.createdAt))}</small>
            ${existing.draft && catalog.canWrite ? `<div><button data-action="release-edit" data-value="${existing.id}">Edit draft</button></div>` : ''}
          </article>`).join('') || empty('No GitHub releases for this repository.')}</aside></div>`);
  }
  function renderComparison(view) {
    const result = view.comparison;
    const tags = view.catalog.tags;
    return `<section class="panel"><div class="panel-head"><h2>Compare tags</h2></div><div class="panel-inner">
      ${tags.length < 2 ? empty('At least two Git tags are required for comparison.') :
        `<form id="compare-form" class="toolbar"><label for="compare-base">Base</label><select id="compare-base">${option('', 'Select base tag', view.base)}${tags.map(tag => option(tag.name,tag.name,view.base)).join('')}</select>
        <label for="compare-head">Head</label><select id="compare-head">${option('', 'Select head tag',view.head)}${tags.map(tag => option(tag.name,tag.name,view.head)).join('')}</select>
        <button class="primary"${view.comparing ? ' disabled' : ''}>${view.comparing ? 'Comparing…' : 'Compare'}</button></form>`}
      ${result?.error ? empty(result.error) : result ? `<div class="tags">${tag(result.status)}${tag(result.ahead + ' ahead')}${tag(result.behind + ' behind')}${tag(result.files.length + (result.files.length === 300 ? '+ files' : ' files'))}</div>
        <p>${link(result.url,'Full comparison on GitHub')}</p>
        <details class="file"><summary>Commits · ${result.commits.length} of ${result.total} shown</summary><ul class="comparison-list">${result.commits.map(commit => `<li>${link(commit.url,commit.sha.slice(0,8))} ${esc(commit.title)}</li>`).join('')}</ul></details>
        <details class="file"><summary>Changed files · ${result.files.length} shown</summary><ul class="comparison-list">${result.files.map(file => `<li><code>${esc(file.path)}</code> ${tag(file.status)} ${tag('+'+file.additions+' −'+file.deletions)}</li>`).join('')}</ul></details>
        ${view.catalog.canWrite ? '<button data-action="release-add-notes">Add comparison to notes</button>' : ''}` : ''}
      </div></section>`;
  }
  function renderDraft(view) {
    const { catalog, form } = view;
    if (!catalog.canWrite) return '';
    const savedSha = /^[a-f0-9]{40}$/i.test(form.savedTarget ?? '') ? form.savedTarget : null;
    const savedMissing = form.savedTarget && !catalog.branches.some(branch => branch.name === form.savedTarget || branch.sha === form.savedTarget);
    return `<section class="panel spacer"><div class="panel-head"><h2>${form.id ? 'Edit GitHub draft' : 'Draft a release'}</h2>
      ${form.id ? '<button data-action="release-new">New draft</button>' : ''}</div><form class="panel-inner editor" id="release-form">
      <label for="release-title">Title</label><input id="release-title" data-draft="title" maxlength="256" required value="${esc(form.title)}" placeholder="Release title">
      <div class="release-fields"><div><label for="tag-mode">Tag source</label><select id="tag-mode">
        ${catalog.tags.length ? option('existing','Existing tag',form.mode) : ''}${option('new','Create a tag',form.mode)}</select></div>
      ${form.mode === 'existing' ? `<div><label for="release-tag">Tag</label><select id="release-tag" data-draft="tag" required>${catalog.tags.map(tag => option(tag.name,tag.name,form.tag)).join('')}</select></div>` :
        `<div><label for="release-tag">New tag name</label><input id="release-tag" data-draft="tag" required maxlength="240" value="${esc(form.tag)}" placeholder="v1.2.0"></div>
        <div><label for="release-target">Target commit</label><select id="release-target" data-draft="branch" required>${option('','Select a branch or commit',form.branch)}${catalog.branches.map(branch => option(branch.name,branch.name + ' · ' + branch.sha.slice(0,8),form.branch)).join('')}
        ${savedMissing && savedSha ? option('saved','Saved commit · ' + savedSha.slice(0,8),form.branch) : ''}</select></div>`}</div>
      <label for="release-notes">Release notes · Markdown</label><textarea id="release-notes" data-draft="body" rows="11" maxlength="50000" placeholder="What changed?">${esc(form.body)}</textarea>
      <label class="check-label"><input type="checkbox" data-draft="prerelease"${form.prerelease ? ' checked' : ''}> Mark as prerelease</label>
      <div class="toolbar spacer"><button name="intent" value="release-draft">Save draft to GitHub</button><button class="primary" name="intent" value="release-publish">Publish release</button></div></form></section>`;
  }
  function change(event) {
    const input = event.target;
    if (input.id === 'issue-repo' || input.id === 'issue-state') go('issues', { repo: $('#issue-repo').value, state: $('#issue-state').value });
    if (input.id === 'issue-assignment') { issueAssignment = input.value; renderIssueResults(); }
    if (input.id === 'release-repo') go('releases', { repo: input.value });
    if (input.id === 'compare-base' || input.id === 'compare-head') {
      release.base = $('#compare-base').value;
      release.head = $('#compare-head').value;
      release.comparison = null;
      release.comparing = false;
      release.compareRequest = null;
      render();
      $('#' + input.id)?.focus();
    }
    if (input.id === 'tag-mode') {
      const form = release.form;
      form.mode = input.value;
      form.tag = input.value === 'existing' ? release.catalog.tags[0]?.name ?? '' : '';
      if (!release.catalog.branches.some(branch => branch.name === form.branch)) {
        form.branch = freshDraft(release.catalog).branch;
      }
      render();
      $('#tag-mode')?.focus();
    }
  }
  function input(event) {
    const node = event.target;
    if (node.id === 'issue-search') { issueSearch = node.value; renderIssueResults(); }
    if (node.dataset.draft && release?.form) release.form[node.dataset.draft] = node.type === 'checkbox' ? node.checked : node.value;
    if (node.id === 'release-tag') node.setCustomValidity('');
  }
  function click(action, value) {
    if (action === 'issues-more' && issues && !issues.loading) void fetchIssues(issues, issues.page + 1);
    if (action === 'issues-repo') go('issues', { repo: value, state: issues?.filters.state ?? 'open' });
    if (action === 'release-repo') go('releases', { repo: value });
    if (action === 'release-edit') {
      const existing = release?.catalog.releases.find(item => String(item.id) === value && item.draft);
      if (existing) {
        if (release.form.body && !window.confirm('Replace the notes currently in the editor with this saved draft?')) return;
        release.form = editDraft(release.catalog, existing);
        render();
        $('#release-title')?.focus();
      }
    }
    if (action === 'release-new') {
      if (release.form.body && !window.confirm('Start a new release draft in the editor?')) return;
      release.form = freshDraft(release.catalog);
      render();
    }
    if (action === 'release-add-notes' && release?.comparison?.commits) {
      const { comparison, form } = release;
      const bullets = comparison.commits.map(commit => '- ' + commit.title + ' (' + commit.sha.slice(0,8) + ')');
      if (comparison.total > comparison.commits.length) bullets.push('- Additional commits are in the full comparison.');
      const notes = ['## Changes from ' + comparison.base + ' to ' + comparison.head, '', ...bullets,
        '', '[Full comparison](' + comparison.url + ')'].join('\n');
      const combined = [form.body.trimEnd(), notes].filter(Boolean).join('\n\n');
      if (combined.length > 50000) {
        window.alert('Trim your release notes before adding the comparison.');
        return;
      }
      form.body = combined;
      if (form.mode === 'existing' && !form.id) form.tag = comparison.head;
      if (!form.title) form.title = comparison.head;
      render();
      $('#release-notes')?.focus();
    }
  }
  async function compare(view) {
    if (view.comparing) return;
    view.comparison = null;
    view.comparing = true;
    const request = Symbol();
    view.compareRequest = request;
    render();
    const { repo, base, head } = view;
    const result = await api('/api/compare-tags?' + new URLSearchParams({ repo, base, head })).catch(() => ({ error: 'Could not compare tags.' }));
    if (request !== view.compareRequest) return;
    view.comparing = false;
    view.comparison = result;
    if (view === release && route().page === 'releases') render();
  }
  function submit(event) {
    if (event.target.id === 'compare-form') {
      event.preventDefault();
      void compare(release);
    }
    if (event.target.id === 'release-form') {
      event.preventDefault();
      const { catalog, form, repo } = release;
      const action = event.submitter?.value ?? 'release-draft';
      const sha = form.mode === 'existing' ? catalog.tags.find(tag => tag.name === form.tag)?.sha :
        form.branch === 'saved' ? form.savedTarget : catalog.branches.find(branch => branch.name === form.branch)?.sha;
      if (!sha) {
        $('#release-tag').setCustomValidity('Choose a Git tag or a target commit.');
        $('#release-tag').reportValidity();
        return;
      }
      openReleaseWrite(action, { actor: catalog.viewer, repo, title: form.title, body: form.body, tag: form.tag.trim(),
        tagMode: form.mode, sha, prerelease: form.prerelease, id: form.id, version: form.version });
    }
  }
  async function saved(result) {
    if (!release || route().page !== 'releases') return;
    const view = release;
    view.form = result.release.draft ? editDraft(view.catalog, result.release) : freshDraft(view.catalog);
    await fetchReleases(view);
    if (view.catalog.error) return;
    if (result.release.draft && view.form.id === result.release.id &&
        view.form.mode === 'new' && view.catalog.tags.some(tag => tag.name === view.form.tag)) {
      view.form.mode = 'existing';
    }
    render();
  }
  function refresh() {
    issues = undefined;
    if (release) void fetchReleases(release);
  }
  return { renderIssues, renderReleases, change, input, click, submit, saved, refresh };
}
