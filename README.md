# Repo Depot

Repo Depot is a local GitHub workbench for people who manage more than one repository. Start with a triage dashboard for reviews, failing checks, and assigned issues. Then open the pull request, workflow run, release, or deployment that needs attention in a right-hand drawer without leaving the queue.

![Repo Depot Today dashboard with a KPI strip and triage queues](docs/images/today.jpg)

[Quick start](#quick-start) · [Local AI and Fix](#local-ai-and-fix) · [Architecture](#architecture) · [Linux desktop install](#linux-desktop-install) · [systemd user service](#systemd-user-service) · [Docker](#docker) · [Workspace tour](#workspace-tour) · [Troubleshooting](#troubleshooting)

## Quick start

You need **Node.js 22 or later** and **Git**. The app uses only Node.js built-ins and native browser modules. There is no install step and no runtime package.

```bash
git clone https://github.com/tbwcheatwood-hue/repo-depot.git
cd repo-depot
export REPO_DEPOT_OWNER="$(gh api --hostname github.com user --jq .login)"
./start.sh
```

Open [http://127.0.0.1:4174](http://127.0.0.1:4174/). Keep the terminal running while you use the app. Press **Ctrl+C** to stop it. Repo Depot detects the active GitHub CLI account.

Repo Depot needs a GitHub token. It reads `GITHUB_TOKEN` or `GH_TOKEN` first. If neither is set, it asks the GitHub CLI for the active token with `gh auth token`. The GitHub CLI is therefore optional when you provide a token:

```bash
export GITHUB_TOKEN="$(gh auth token --hostname github.com)"
./start.sh
```

The token must belong to `REPO_DEPOT_OWNER`. The token stays in the server process; the browser never receives it. Repo Depot reads the repositories visible to that account, including personal, collaborator, and organization repositories when GitHub grants access. The sidebar shows whether the connection is live.

Run the test suite with Node's built-in runner. The suite needs no package install:

```bash
npm test
# equivalent to: node --test test/**/*.test.mjs
```

## Local AI and Fix

The **Fix** tab works with a model that runs on this machine. LM Studio and Ollama are both supported. Start one of them before you open the tab:

- LM Studio at `http://127.0.0.1:1234/v1`, or
- Ollama at `http://127.0.0.1:11434`.

Open the gear beside the **LM Studio** / **Ollama** pill in the top bar. Choose the provider, endpoint, and model. The app probes both providers on demand, so either can be used without a restart. Settings and the local workspace root are stored in `.repo-depot.local.json` in the checkout. This file is gitignored and never leaves the machine.

The default workspace root is the parent folder of `repo-depot`. Repo Depot scans that folder for Git repositories and maps them to GitHub `owner/repo` entries by their `origin` remote. Open **Fix** to link a folder that is outside the workspace, clone a mapped repository, or change the root in **AI & Workspace Settings**.

**Fix** has three modes:

- **Fix Issues** loads an open issue (or a pasted error log), sends selected file contents and the working-tree diff to the local model, streams a diagnosis, and shows the proposed files or patch before you apply it. **Revert** restores the pre-apply contents of the last proposal in the current session. It refuses if a proposed file was edited after apply. **Run Check** runs a bounded, allowlisted command such as `npm test` and shows its output.
- **Triage This Repo** combines open issues and pull requests, failing workflow runs, the latest release, and local branch state into a prioritized plan. Its handoffs open the issue in **Fix Issues** or the branch in **Commit, Merge & Push**.
- **Commit, Merge & Push** stages the checked files, creates a commit with an AI-assisted message, optionally merges into the selected target branch, and optionally pushes. It reports each step and offers **Abort Merge** after a conflict.

The same local model powers the **AI Daily Brief** on Today and the AI actions in Repositories, Issues, Pull Requests, Actions, Releases, and Deployments. All Git commands run with argument arrays, and every file read or write is confined to the resolved repository root. Nothing is sent to a remote AI service.

## Architecture

The server is split into a small HTTP bootstrap, a route handler, a static-file layer, and focused GitHub modules. `github.mjs` remains as a thin compatibility barrel.

| Path | Responsibility |
| --- | --- |
| `server.mjs` | Process bootstrap, signal handling, graceful shutdown |
| `src/server/app.mjs` | API route table, request guards, refresh and deployment cache |
| `src/server/static.mjs` | Static files under `public/` with strict path-traversal checks |
| `src/github/client.mjs` | Fetch wrapper: auth, timeout, retry/backoff, rate-limit headers, pagination, GraphQL |
| `src/github/cache.mjs` | Bounded in-memory TTL and ETag cache |
| `src/github/normalizers.mjs` | Pure payload-to-domain transforms with nullable-field defaults |
| `src/github/repos.mjs`, `pulls.mjs`, `issues.mjs`, `actions.mjs`, `releases.mjs`, `deployments.mjs` | Domain fetchers |
| `src/github/portfolio.mjs` | Today payload with snapshot/offline fallback |
| `src/github/mutations.mjs` | Reviews, replies, merges, reruns, releases, deployment approvals |
| `src/github/errors.mjs` | Public-safe error mapping |
| `src/ai/` | Local LM Studio and Ollama client, SSE streaming, provider probing, settings |
| `src/git/` | Workspace discovery, status, contained writes, checks, and the commit/merge/push pipeline |
| `src/local-settings.mjs` | Serialized local settings file for AI and workspace configuration |
| `github.mjs` | Compatibility barrel for existing imports |
| `public/js/app.js` | Browser entry module, routing, keyboard workflow and refresh |
| `public/js/api.js`, `state.js`, `utils.js` | Fetch wrapper, shared state, escaping and formatting helpers |
| `public/js/ui.js`, `palette.js`, `drawer.js` | Preferences and toasts, command palette, entity drawers |
| `public/js/views/` | One module per view: Today, Repositories, Pull requests, Issues, Actions, Releases, Deployments, Fix |
| `public/js/ai-ui.js` | Top-bar AI pill, settings dialog, streaming result panel, and AI actions for the existing views |
| `public/js/fix-bridge.js` | Cross-view handoff into the Fix tab |
| `public/js/dialogs.js` | Review, merge, rerun, release and deployment approval dialogs |
| `types.mjs`, `jsconfig.json` | Shared JSDoc types and lightweight JavaScript type checking |
| `test/` | `node:test` suite for normalizers, cache, and the HTTP server |
| `deploy/repo-depot.service` | `systemd --user` unit template |
| `Dockerfile`, `.dockerignore` | Non-root container image with a healthcheck |

The frontend uses native ES modules and is served directly from `public/`. There is no bundler and no build step.

### Endpoints

- `GET /api/health` returns the app name, revision, uptime in seconds, and the last observed GitHub rate-limit status.
- `GET|POST /api/dashboard` returns the portfolio payload; `POST` forces a refresh.
- `GET /api/pr`, `/api/issue`, `/api/actions`, `/api/issues`, `/api/releases`, `/api/compare-tags`, `/api/deployments`, `/api/deployment-history`, `/api/deployment-approvals`.
- `GET /api/ai/status`, `POST /api/ai/config`, `POST /api/ai/stream` (SSE), and `POST /api/ai/complete`.
- `GET /api/git/workspace`, `/api/git/status`, `/api/git/file`; `POST /api/git/workspace`, `/api/git/apply`, `/api/git/run-check`, `/api/git/commit-merge-push`, `/api/git/abort-merge`.
- `POST /api/write/{review,reply,rerun,merge,release-draft,release-publish,deployment-approve}`.

All errors are JSON `{ "error": "..." }` with an HTTP status. Stack traces are never sent to the browser.

## Linux desktop install

Run `./install.sh` from a Git checkout. The installer reads the checked-out **commit** and installs a versioned copy of the app under `${XDG_DATA_HOME:-$HOME/.local/share}/repo-depot`. It creates a **Repo Depot** application-menu entry and a desktop shortcut.

Open **Repo Depot** from the desktop or application menu. The launcher starts the local server if needed and opens the dashboard in your default browser. The installer requires `tar` and `xdg-user-dir`. The launcher uses `curl`, `flock`, `setsid`, and `xdg-open`.

If you use another GitHub login, set `REPO_DEPOT_OWNER` in the environment for your desktop session. You can also start the installed launcher directly:

```bash
REPO_DEPOT_OWNER="$(gh api --hostname github.com user --jq .login)" \
  "${XDG_DATA_HOME:-$HOME/.local/share}/repo-depot/current/launch.sh"
```

### Update an installed copy

```bash
git pull --ff-only
./install.sh
```

Open the shortcut again to start the newly installed version. If a development server started with `./start.sh` still occupies port 4174, stop it first. Use `launch.sh --start-only` to start or verify the installed server without opening a browser.

## systemd user service

The unit template runs the checkout directly and restarts the process after a failure.

```bash
mkdir -p ~/.config/repo-depot ~/.config/systemd/user
cp .env.example ~/.config/repo-depot/env
chmod 600 ~/.config/repo-depot/env
${EDITOR:-nano} ~/.config/repo-depot/env        # set GITHUB_TOKEN and REPO_DEPOT_OWNER
cp deploy/repo-depot.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now repo-depot.service
systemctl --user status repo-depot.service
journalctl --user -u repo-depot.service -f
```

The template assumes the checkout is `~/repo-depot`. Change `WorkingDirectory` and the `ExecStart` path when yours is elsewhere. `EnvironmentFile` supports `KEY=value` lines and comments. The service runs as your user, so the token stays in your user session.

Stop or restart it with:

```bash
systemctl --user restart repo-depot.service
systemctl --user stop repo-depot.service
```

## Docker

The image runs as the non-root `node` user and binds to `0.0.0.0` inside the container only.

```bash
docker build -t repo-depot .
docker run --rm -p 127.0.0.1:4174:4174 \
  --env-file .env \
  -e REPO_DEPOT_HOST=0.0.0.0 \
  repo-depot
```

Open [http://127.0.0.1:4174](http://127.0.0.1:4174/). The healthcheck calls `/api/health`. The server still accepts only loopback `Host` headers, so publish the port to your own machine. To use an offline snapshot, mount it read-only:

```bash
docker run --rm -p 127.0.0.1:4174:4174 --env-file .env \
  -e REPO_DEPOT_HOST=0.0.0.0 \
  -v "$PWD/data:/app/data:ro" repo-depot
```

## Workspace tour

### Today and Repositories

**Today** is the triage start page. Its KPI strip summarizes open pull requests, review requests, failing checks, stale work, and assigned issues. Below it, the review queue, CI failures, issues, and recently shipped work open in a drawer, so you can inspect one item and return to the queue.

**Repositories** offers a searchable grid or compact table. Filter by visibility, activity, or archived status, and use the density control to fit more rows. Open a repository for its description, counts, clone URL, and shortcuts to Actions, Issues, Releases, or Deployments. Use **Ctrl+K** or **⌘K** to find a repository or paste a PR URL from anywhere in the app.

![Repository grid with repository cards and filters](docs/images/repositories.jpg)

### Pull requests

Choose a pull request from Today or paste a URL in **Pull requests**. The right-hand inspector has **Overview**, **Files**, **Checks**, and **Review** tabs for changed paths and patches, current-head CI results, submitted reviews, and inline discussions. The queue stays visible, so you can move to another pull request with **j** and **k**.

- Submit a comment, approve, or request changes from **Review**. GitHub decides which review outcomes your identity can submit.
- Use **Reply to thread** on an eligible inline conversation.
- Use **Merge pull request**, review the target branch and head commit, and select a supported merge method. Choose the GitHub merge queue when the target branch requires it. GitHub applies its branch protections and repository rules.

![Pull request inspector with changed files and a color-coded patch](docs/images/pull-requests.jpg)

### Actions

Choose a repository under **Actions**. Filter by workflow or result, then open a run to see its attempt, jobs, and steps. **Open job logs** takes you to GitHub. Use **Rerun failed jobs** for an eligible run. The same control appears in the PR **Checks** tab when Repo Depot can associate the run with that PR.

![Actions view showing recent workflow runs](docs/images/actions.jpg)

### Issues

The **Issues** view can show open, closed, or all issues across the repository catalog. Narrow to one repository or filter the loaded issues by title, label, repo, or assignee. The repository counts reflect your current filters. Open an issue for its metadata, labels, assignees, and a copyable link; **Open on GitHub** goes to the full discussion. Use **Load more issues** to extend the results.

![Issues view with filters, issue list, and repository counts](docs/images/issues.jpg)

### Releases

1. Choose a repository, an older **Base** tag, and a newer **Head** tag. Select **Compare** to see commits, changed files, and how far the tags have diverged.
2. Select **Add comparison to notes** to append a Markdown changelog to the editor. Edit it before saving.
3. Choose an existing tag or enter a new one and select its target commit. Set the release title and mark it as a prerelease if needed.
4. Select **Save draft to GitHub** to continue later, or **Publish release**. The confirmation shows your GitHub identity, the tag, and the exact target commit. Saved drafts can be reopened from **Recent releases**.

![Releases screen with tag comparison, recent releases, and the draft editor](docs/images/releases.jpg)

### Deployments

Open **Deployments** to see the environment matrix across the catalog, the latest deployment attempt, and the last observed success. Select an environment for a paginated timeline with commits, statuses, and log links. The status comes from GitHub's deployment records.

**Pending approvals** lists reported waiting environments. When GitHub marks your account eligible, select **Review approval** and inspect the environment, workflow run attempt, and commit before submitting a comment and approving. Other protection rules can still apply after your approval.

![Deployments dashboard showing the environment matrix and deployment history](docs/images/deployments.jpg)

### Fix

Open **Fix** from the left rail or press **8**. The context bar shows the selected repository, local path, branch, dirty-file count, and active local model. Use **Fix Issues** to diagnose a bug, **Triage This Repo** for a prioritized plan, or **Commit, Merge & Push** to ship reviewed changes. Every action streams its output and has a **Stop** control. A model that is still loading can take up to three minutes on the first request; the UI stays responsive and lets you cancel.

### Keyboard and appearance

Press **Ctrl+K** or **⌘K** for the command palette, or **?** for the shortcut list. Use **1**–**8** to switch views, **/** to focus search, **j** and **k** to move through rows, **Enter** to open one, **r** to refresh, and **Esc** to close a drawer or dialog. The three themes (**Copper & Amber**, **Lavender & Olive**, **Neutral Slate**) and the density setting persist in local storage. Reduced-motion preferences are respected.

## Configuration

Copy `.env.example` and set the values you need. Repo Depot does not read `.env` by itself; use your shell (`set -a; . ./.env; set +a`), `systemd` `EnvironmentFile`, or `docker --env-file`.

| Setting | Purpose |
| --- | --- |
| `REPO_DEPOT_OWNER` | Optional expected GitHub login. Defaults to the active GitHub CLI account. |
| `PORT` | Loopback port. Defaults to `4174`. |
| `REPO_DEPOT_HOST` | Bind address. Defaults to `127.0.0.1`; use `0.0.0.0` only in a container. |
| `GITHUB_TOKEN` / `GH_TOKEN` | GitHub token. When absent, the server asks `gh auth token`. |
| `GITHUB_API_URL` | API base URL. Defaults to `https://api.github.com`. |
| `REPO_DEPOT_SNAPSHOT` | Optional path to a local JSON snapshot for offline reads. |
| `REPO_DEPOT_DEBUG` | Set to `1` to print portfolio connection errors to the server log. |
| `AI_PROVIDER` | Initial local AI provider: `lmstudio` or `ollama`. |
| `LM_STUDIO_URL` | LM Studio endpoint. Defaults to `http://127.0.0.1:1234/v1`. |
| `OLLAMA_URL` | Ollama endpoint. Defaults to `http://127.0.0.1:11434`. |
| `AI_MODEL` | Initial model name. Defaults to the first model the active provider reports. |
| `REPO_DEPOT_WORKSPACE` | Initial local workspace root. Defaults to the checkout's parent folder. |
| `REPO_DEPOT_REQUEST_TIMEOUT_MS` | Per-request timeout. Defaults to `15000`. |
| `REPO_DEPOT_HTTP_RETRIES` | Retries for transient network and `5xx` failures. Defaults to `2`. |
| `REPO_DEPOT_CACHE_TTL_MS` | GET cache lifetime. Defaults to `10000`. |
| `REPO_DEPOT_CACHE_MAX_ENTRIES` | Maximum cached responses. Defaults to `500`. |
| `REPO_DEPOT_DESKTOP_DIR` | Desktop shortcut directory for `install.sh`. |
| `XDG_DATA_HOME` / `XDG_STATE_HOME` | Installed app directory and launcher state/logs. |

## Data, permissions, and limits

- **Credentials** stay in the server process. The server binds to `127.0.0.1` for a single trusted local user. The browser receives no token.
- **Writes** show the active identity and target. Repo Depot rechecks relevant state such as the PR head, workflow attempt, release draft, or pending environment before submitting. GitHub determines whether the action is allowed.
- **Offline reads** can use a dated `data/snapshot.json` when one is available. The snapshot is optional and excluded from Git. Actions and writes require a live connection.
- **Today** uses up to 100 GitHub search results per queue, loads deployments across the catalog, and loads releases for the most active repository. **Actions** shows up to 50 recent runs per repository. **Issues** loads pages and applies text and assignment filters to the loaded set.
- **Releases** previews up to 100 commits per comparison. GitHub supplies up to 300 changed files. **Deployments** samples up to 50 configured environments and 30 recent deployments per repository. Its approval scan checks up to 30 waiting runs per repository. Open an environment to page through its history.
- **Caching** uses ETags. A `304 Not Modified` response reuses the cached body and does not count against the GitHub rate limit. The cache has a fixed entry limit.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The sidebar shows **snapshot** or **offline** | Check that `GITHUB_TOKEN` is valid and belongs to `REPO_DEPOT_OWNER`. Run `gh auth status --hostname github.com` when using the CLI token. Restart the server after changing the environment. |
| The server reports 403 `Local requests only` | Open the app through `127.0.0.1` or `localhost`, not a LAN address. |
| A repository or action is missing | Check access in GitHub under the same account. Write controls depend on repository permissions, PR state, and deployment protection rules. |
| The desktop shortcut does not open the app | Check `${XDG_STATE_HOME:-$HOME/.local/state}/repo-depot/port-4174.log`. Make sure Node.js is available to the launcher and port 4174 is free or already serving Repo Depot. |
| The top bar shows **Offline** or **Configure Local AI** | Start LM Studio or Ollama, open **AI & Workspace Settings**, and select **Test Connection**. Check the endpoint and model name. |
| The local model returns no text | Choose a model that supports chat completions, not an embedding-only model. Reasoning models can use many tokens before they answer; increase **Max tokens** or select a smaller instruct model. |
| **Fix** says a repository is not linked | Set the workspace root in **AI & Workspace Settings**, link the local folder, or clone the repository into the workspace. |
| A Git check or ship action is rejected | Check the branch name, unresolved merge, selected files, and the allowlisted check command. Use **Abort Merge** to recover from a conflict. |
| A request reports stale state | Refresh and review the current commit, run attempt, release draft, or approval target before submitting again. |
| GitHub's response could not be confirmed | Open the linked destination on GitHub and check whether the action completed before retrying. |
| A test fails only on one Node version | Use Node.js 22 or later. The test script uses the built-in glob support in `node --test`. |

## Project layout

| Path | Responsibility |
| --- | --- |
| [`server.mjs`](server.mjs) | Process bootstrap, graceful shutdown |
| [`src/server/`](src/server/) | HTTP routes, static file serving, path-traversal guards |
| [`src/github/`](src/github/) | GitHub client, cache, normalizers, domain fetchers, writes |
| [`github.mjs`](github.mjs) | Compatibility barrel |
| [`public/`](public/) | Browser UI, styles, native ES modules |
| [`test/`](test/) | Zero-dependency `node:test` suite |
| [`deploy/repo-depot.service`](deploy/repo-depot.service) | `systemd --user` unit template |
| [`Dockerfile`](Dockerfile) | Non-root container image |
| [`start.sh`](start.sh) | Run the server from a checkout |
| [`install.sh`](install.sh) and [`launch.sh`](launch.sh) | Versioned Linux install and desktop launcher |
| [`docs/images/`](docs/images/) | Screenshots from the running app |
