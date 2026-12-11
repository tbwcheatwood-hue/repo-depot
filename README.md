# Repo Depot

Repo Depot is a local GitHub workbench for people who manage more than one repository. Start with a portfolio view of reviews, failing checks, and assigned issues. Then open the pull request, workflow run, release, or deployment that needs attention.

![Repo Depot Today dashboard with a pull request activity chart and review queues](docs/images/today.jpg)

[Quick start](#quick-start) · [Linux desktop install](#linux-desktop-install) · [Workspace tour](#workspace-tour) · [Troubleshooting](#troubleshooting) · [Project layout](#project-layout)

## Quick start

You need **Node.js 22 or later**, **Git**, and the **GitHub CLI**. The app uses Node's standard library and has no package-install step.

```bash
git clone https://github.com/tbwcheatwood-hue/repo-depot.git
cd repo-depot
gh auth status --hostname github.com
```

If you need to sign in, run `gh auth login --hostname github.com`. Then start Repo Depot with your active GitHub login:

```bash
REPO_DEPOT_OWNER="$(gh api --hostname github.com user --jq .login)" ./start.sh
```

Open [http://127.0.0.1:4174](http://127.0.0.1:4174/). Keep the terminal running while you use the app. Press **Ctrl+C** to stop it. The default account is `tbwcheatwood-hue`. Setting `REPO_DEPOT_OWNER` tells the app which active GitHub CLI login it should use.

Repo Depot reads the repositories visible to that account, including personal, collaborator, and organization repositories when GitHub grants access. The sidebar shows whether the connection is live.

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

## Workspace tour

### Today and Repositories

**Today** shows recent pull request activity, direct review requests, assigned issues, and observed CI failures. Click a pull request in the queue to inspect its changes and checks. The Actions panel links from repos with observed PR failures to their recent runs.

**Repositories** offers a searchable grid and list. Filter by visibility or archived status, then open a repository to see its details and jump to Actions, Issues, Releases, or Deployments. Use **Ctrl+K** or **⌘K** to find a repository or paste a PR URL from anywhere in the app.

![Repository grid filtered to public GitHub repositories](docs/images/repositories.jpg)

### Pull requests

Choose a pull request from Today or paste a URL in **Pull requests**. Use **Files** for changed paths and patches, **Checks** for current-head CI results, and **Review** for submitted reviews and inline discussions.

- Submit a comment, approve, or request changes from **Review**. GitHub decides which review outcomes your identity can submit.
- Use **Reply to thread** on an eligible inline conversation.
- Use **Merge pull request**, review the target branch and head commit, and select a supported merge method. Choose the GitHub merge queue when the target branch requires it. GitHub applies its branch protections and repository rules.

![PR inspector showing a changed file and a color-coded patch](docs/images/pull-requests.jpg)

### Actions

Choose a repository under **Actions**. Filter by workflow or result, then open a run to see its attempt, jobs, and steps. **Open job logs** takes you to GitHub. Use **Rerun failed jobs** for an eligible run. The same control appears in the PR **Checks** tab when Repo Depot can associate the run with that PR.

![Actions view showing recent runs and jobs for a failed workflow](docs/images/actions.jpg)

### Issues

The **Issues** dashboard can show open, closed, or all issues across the repository catalog. Narrow to one repository or filter the loaded issues by title, label, repo, or assignee. The repository counts reflect your current filters. Select a repository in the counts panel to inspect its issues, or click an issue title to open GitHub. Use **Load more issues** to extend the results.

![Issues dashboard with filters, issue activity, and repository counts](docs/images/issues.jpg)

### Releases

1. Choose a repository, an older **Base** tag, and a newer **Head** tag. Select **Compare** to see commits, changed files, and how far the tags have diverged.
2. Select **Add comparison to notes** to append a Markdown changelog to the editor. Edit it before saving.
3. Choose an existing tag or enter a new one and select its target commit. Set the release title and mark it as a prerelease if needed.
4. Select **Save draft to GitHub** to continue later, or **Publish release**. The confirmation shows your GitHub identity, the tag, and the exact target commit. Saved drafts can be reopened from **Recent releases**.

![Releases screen comparing two Lingua-Lab tags beside recent releases and the draft editor](docs/images/releases.jpg)

### Deployments

Open **Deployments** to see environments across the catalog, the latest deployment attempt, and the last observed success. Select an environment for a paginated timeline with commits, statuses, and log links. The status comes from GitHub's deployment records.

**Pending approvals** lists reported waiting environments. When GitHub marks your account eligible, select **Review approval** and inspect the environment, workflow run attempt, and commit before submitting a comment and approving. Other protection rules can still apply after your approval.

![Deployments dashboard showing environments and the Road-Dog merge-train history](docs/images/deployments.jpg)

## Data, permissions, and limits

- **Credentials** stay with GitHub CLI. The server binds to `127.0.0.1` for a single trusted local user.
- **Writes** show the active identity and target. Repo Depot rechecks relevant state such as the PR head, workflow attempt, release draft, or pending environment before submitting. GitHub determines whether the action is allowed.
- **Offline reads** can use a dated `data/snapshot.json` when one is available. The snapshot is optional and excluded from Git. Actions and writes require a live connection.
- **Today** uses up to 100 GitHub search results per queue. **Actions** shows up to 50 recent runs per repository. **Issues** loads pages and applies text and assignment filters to the loaded set.
- **Releases** previews up to 100 commits per comparison. GitHub supplies up to 300 changed files. **Deployments** samples up to 50 configured environments and 30 recent deployments per repository for the overview. Its approval scan checks up to 30 waiting runs per repository. Open an environment to page through its history.

### Configuration

| Setting | Purpose |
| --- | --- |
| `REPO_DEPOT_OWNER` | Expected active GitHub CLI login. Defaults to `tbwcheatwood-hue`. |
| `PORT` | Loopback port. Defaults to `4174`. |
| `REPO_DEPOT_SNAPSHOT` | Optional path to a local JSON snapshot for offline reads. |
| `REPO_DEPOT_DEBUG` | Set to `1` to print GitHub portfolio connection errors to the server log. |
| `REPO_DEPOT_DESKTOP_DIR` | Directory for the Linux desktop shortcut. Defaults to the desktop directory reported by `xdg-user-dir`. |
| `XDG_DATA_HOME` / `XDG_STATE_HOME` | Override the installed app directory or launcher state and logs. Defaults are `~/.local/share` and `~/.local/state`. |

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The sidebar shows **snapshot** or **offline** | Run `gh auth status --hostname github.com`. Check that the active login matches `REPO_DEPOT_OWNER`, restart the server if you changed that variable, and click **Refresh**. |
| A repository or action is missing | Check access in GitHub under the same account. Write controls depend on repository permissions, PR state, and deployment protection rules. |
| The desktop shortcut does not open the app | Check `${XDG_STATE_HOME:-$HOME/.local/state}/repo-depot/port-4174.log`. Make sure Node.js is available to the launcher and port 4174 is free or already serving Repo Depot. |
| A request reports stale state | Refresh and review the current commit, run attempt, release draft, or approval target before submitting again. |
| GitHub's response could not be confirmed | Open the linked destination on GitHub and check whether the action completed before retrying. |

## Project layout

| Path | Responsibility |
| --- | --- |
| [`server.mjs`](server.mjs) | Loopback HTTP server, API routes, and request guards |
| [`github.mjs`](github.mjs) | GitHub REST and GraphQL adapters through `gh api` |
| [`public/`](public/) | Browser UI, styles, and feature modules |
| [`start.sh`](start.sh) | Run the server from a checkout |
| [`install.sh`](install.sh) and [`launch.sh`](launch.sh) | Versioned Linux install and desktop launcher |
| [`docs/images/`](docs/images/) | Screenshots from the running app showing public GitHub projects |
