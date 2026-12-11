# Repo Depot

Repo Depot is a local GitHub workbench for tracking repositories, reviewing pull requests, and managing workflow runs.

## Run

Requires Node.js 22 or later and the GitHub CLI. The app has no package install step.

```bash
gh auth status
./start.sh
```

Open [Repo Depot](http://127.0.0.1:4174). Keep the terminal running while using the app. Stop it with Ctrl+C. If GitHub CLI needs authentication, use `gh auth login --hostname github.com`, then click **Refresh**.

### Install the Linux launcher

From a Git checkout, run `./install.sh`. It installs the checked-out commit under `${XDG_DATA_HOME:-$HOME/.local/share}/repo-depot` and creates **Repo Depot** in the application menu and on the desktop. The shortcut starts or reuses the local server and opens the dashboard in your default browser. The installer requires Git, tar, and `xdg-user-dir`. The shortcut uses curl, flock, setsid, and `xdg-open`.

To update an installed copy, run `git pull --ff-only` followed by `./install.sh`, then open the shortcut. If a development server started with `./start.sh` is already using port 4174, stop it before launching the installed copy.

The app uses the active GitHub CLI account. It starts with `tbwcheatwood-hue` as the expected login. Set `REPO_DEPOT_OWNER` to use another account or `PORT` to change the local port. Credentials stay with GitHub CLI. Repository and PR access follows the active account's permissions. The service binds to loopback and is intended for a single trusted user on the machine.

## Workspace

- **Today** shows recent PR activity, direct review requests, assigned issues, and observed check failures. Searches cover the most recent 100 results per queue.
- **Repositories** offers a searchable grid and table, repository details, and links to Actions and open work.
- **Pull requests** supports pasted GitHub links, changed files, patches, current-head checks, submitted reviews, and review threads. Submit a comment, approve, request changes, reply to an existing thread, and choose a supported merge method. GitHub enforces repository rules. Choose the merge queue option for PRs that require it.
- **Actions** shows up to 50 recent runs per repository. Filter by workflow or status, open a run to see jobs and steps, and follow job log links. Rerun failed jobs from Actions or the PR Checks tab where GitHub reports an associated workflow run. Third-party checks are available through their GitHub links.
- **Issues** brings issues from the accessible repo catalog into one dashboard. Choose open, closed, or all issues and narrow to a repository. Search, assignment filters, and repository counts work over the loaded pages. Use **Load more issues** to extend the results.
- **Releases** compares two Git tags, shows commits and changed files, and can append a Markdown changelog to an editable draft. Save to GitHub, reopen a draft, or publish a release or prerelease. Publish against an existing tag, or create a new tag at the displayed target commit. GitHub supplies up to 300 changed files, and Repo Depot previews up to 100 commits per comparison.
- **Deployments** shows configured environments, latest reported attempts, last observed successes, and paginated deployment history. The portfolio snapshot checks up to 50 configured environments and 30 recent deployments per repository. Status comes from GitHub and does not probe the running application. Pending approvals come from up to 30 waiting Actions runs per repository. When GitHub marks you eligible, review the exact environment, commit, and run attempt and submit an approval comment.

Each write displays the GitHub identity and target before submission. Reviews and merges recheck the reviewed commit, and reruns recheck the run attempt. Repo Depot reports GitHub's result and refreshes after a successful action.

A local `data/snapshot.json` is optional and excluded from Git. If present, it supplies dated repository and PR reads while GitHub is unavailable. Actions and writes require a live connection.
