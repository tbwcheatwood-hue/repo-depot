/**
 * Shared JSDoc types. This file has no runtime code.
 * @module types
 */

/**
 * @typedef {Object} GitHubUser
 * @property {string} login
 * @property {number} [id]
 */

/**
 * @typedef {Object} RawRepo
 * @property {number} [id]
 * @property {string} [name]
 * @property {string} [fullName]
 * @property {string} [full_name]
 * @property {string} [html_url]
 * @property {string} [url]
 * @property {string | null} [description]
 * @property {string} [visibility]
 * @property {boolean} [private]
 * @property {boolean} [archived]
 * @property {string} [default_branch]
 * @property {string} [branch]
 * @property {string} [pushed_at]
 * @property {number} [open_issues_count]
 * @property {string | null} [language]
 * @property {{ push?: boolean }} [permissions]
 * @property {boolean} [disabled]
 * @property {boolean} [allow_merge_commit]
 * @property {boolean} [allow_squash_merge]
 * @property {boolean} [allow_rebase_merge]
 */

/**
 * @typedef {Object} RawPullRequest
 * @property {string} [url]
 * @property {string} [html_url]
 * @property {string} [title]
 * @property {number} [number]
 * @property {string} [repo]
 * @property {string} [state]
 * @property {boolean} [draft]
 * @property {{ login?: string } | null} [user]
 * @property {string} [author]
 * @property {string} [updated_at]
 * @property {string} [updatedAt]
 * @property {string} [body]
 * @property {({ name?: string } | string)[]} [labels]
 * @property {number} [additions]
 * @property {number} [deletions]
 * @property {number} [changed_files]
 * @property {boolean} [merged]
 * @property {boolean} [mergeable]
 * @property {{ sha?: string, ref?: string, repo?: { id?: number } }} [head]
 * @property {{ ref?: string, repo?: { id?: number } }} [base]
 */

/**
 * @typedef {RawPullRequest & {
 *   comments?: number,
 *   state_reason?: string | null,
 *   assignees?: ({ login?: string } | string | null)[] | null,
 *   labels?: ({ name?: string } | string | null)[] | null,
 *   milestone?: { title?: string } | null,
 *   pull_request?: unknown
 * }} RawIssue
 */

/**
 * @typedef {Object} RawRun
 * @property {number} [id]
 * @property {number} [workflow_id]
 * @property {string} [name]
 * @property {string} [display_title]
 * @property {string} [title]
 * @property {string} [status]
 * @property {string | null} [conclusion]
 * @property {string} [html_url]
 * @property {string} [head_branch]
 * @property {string} [head_sha]
 * @property {string} [sha]
 * @property {string} [branch]
 * @property {number} [run_attempt]
 * @property {number} [attempt]
 * @property {string} [updated_at]
 * @property {string} [updatedAt]
 * @property {string} [run_started_at]
 * @property {string} [event]
 * @property {{ number?: number, base?: { repo?: { id?: number } } }[]} [pull_requests]
 * @property {{ id?: number }} [head_repository]
 */

/**
 * @typedef {Object} RawStep
 * @property {string} [name]
 * @property {string} [status]
 * @property {string | null} [conclusion]
 */

/**
 * @typedef {Object} RawJob
 * @property {number} [id]
 * @property {string} [name]
 * @property {string} [status]
 * @property {string | null} [conclusion]
 * @property {string} [html_url]
 * @property {RawStep[]} [steps]
 */

/**
 * @typedef {Object} RawCheckRun
 * @property {string} [name]
 * @property {string | null} [conclusion]
 * @property {string} [status]
 * @property {string} [html_url]
 * @property {string} [details_url]
 */

/**
 * @typedef {Object} RawStatus
 * @property {string} [context]
 * @property {string} [name]
 * @property {string} [state]
 * @property {string} [target_url]
 */

/**
 * @typedef {Object} RawRelease
 * @property {number} [id]
 * @property {string} [tag_name]
 * @property {string} [target_commitish]
 * @property {string} [name]
 * @property {string} [body]
 * @property {boolean} [draft]
 * @property {boolean} [prerelease]
 * @property {string} [html_url]
 * @property {string} [published_at]
 * @property {string} [created_at]
 */

/**
 * @typedef {Object} RawDeploymentNode
 * @property {string | number} [id]
 * @property {string} [commitOid]
 * @property {string} [createdAt]
 * @property {string} [updatedAt]
 * @property {string} [state]
 * @property {string} [latestEnvironment]
 * @property {string} [originalEnvironment]
 * @property {string} [description]
 * @property {string} [task]
 * @property {{ name?: string }} [ref]
 * @property {{ login?: string }} [creator]
 * @property {{ state?: string, description?: string, environmentUrl?: string, logUrl?: string, createdAt?: string } | null} [latestStatus]
 */

/**
 * @typedef {Object} RawReviewComment
 * @property {string} [body]
 * @property {string} [url]
 * @property {{ login?: string }} [author]
 */

/**
 * @typedef {Object} RawReviewThread
 * @property {string} [id]
 * @property {string} [path]
 * @property {number} [line]
 * @property {boolean} [isResolved]
 * @property {boolean} [isOutdated]
 * @property {boolean} [viewerCanReply]
 * @property {{ totalCount?: number, nodes?: RawReviewComment[] }} [comments]
 */

/**
 * @typedef {Object} RawReviewSubmission
 * @property {{ login?: string }} [user]
 * @property {string} [state]
 * @property {string} [body]
 * @property {string} [html_url]
 */

/**
 * @typedef {Object} RawComparisonCommit
 * @property {string} [sha]
 * @property {string} [html_url]
 * @property {string} [title]
 * @property {{ message?: string }} [commit]
 */

/**
 * @typedef {Object} RawComparisonFile
 * @property {string} [filename]
 * @property {string} [path]
 * @property {string} [status]
 * @property {number} [additions]
 * @property {number} [deletions]
 */

/**
 * @typedef {Object} NormalizedRepo
 * @property {number | null} id
 * @property {string} name
 * @property {string} fullName
 * @property {string | null} url
 * @property {string | null} description
 * @property {string | null} visibility
 * @property {boolean} archived
 * @property {string | null} branch
 * @property {string | null} language
 * @property {string | null} pushedAt
 * @property {number | null} openIssues
 */

/**
 * @typedef {Object} NormalizedPullRequest
 * @property {string | null} url
 * @property {string} title
 * @property {number | null} number
 * @property {string} repo
 * @property {string} state
 * @property {boolean} draft
 * @property {string | null} author
 * @property {string | null} updatedAt
 * @property {string[]} labels
 */

/**
 * @typedef {Object} NormalizedIssue
 * @property {string | null} url
 * @property {string} title
 * @property {number | null} number
 * @property {string} repo
 * @property {string} state
 * @property {string | null} author
 * @property {string | null} updatedAt
 * @property {number} comments
 * @property {string | null} reason
 * @property {string[]} assignees
 * @property {string[]} labels
 * @property {string | null} milestone
 */

/**
 * @typedef {Object} NormalizedRun
 * @property {number | null} id
 * @property {string} name
 * @property {number | null} workflow
 * @property {string} title
 * @property {string | null} status
 * @property {string | null} conclusion
 * @property {string | null} html_url
 * @property {string | null} branch
 * @property {string | null} sha
 * @property {number | null} attempt
 * @property {string | null} updatedAt
 * @property {string | null} startedAt
 * @property {string | null} event
 * @property {boolean} canRerun
 */

/**
 * @typedef {Object} NormalizedRelease
 * @property {number | null} id
 * @property {string} tag
 * @property {string | null} target
 * @property {string | null} name
 * @property {string | null} body
 * @property {boolean} draft
 * @property {boolean} prerelease
 * @property {string | null} url
 * @property {string | null} publishedAt
 * @property {string | null} createdAt
 * @property {string} version
 */

/**
 * @typedef {Object} NormalizedDeployment
 * @property {string | null} id
 * @property {string | null} sha
 * @property {string | null} ref
 * @property {string | null} actor
 * @property {string | null} environment
 * @property {string} state
 * @property {string | null} description
 * @property {string | null} task
 * @property {string | null} url
 * @property {string | null} logs
 * @property {string} createdAt
 * @property {string | null} updatedAt
 */

/**
 * @typedef {Object} Portfolio
 * @property {string} owner
 * @property {string} [viewer]
 * @property {'live' | 'snapshot' | 'offline'} source
 * @property {string | null} [capturedAt]
 * @property {NormalizedRepo[]} repos
 * @property {NormalizedPullRequest[]} prs
 * @property {NormalizedIssue[]} issues
 * @property {string[]} reviewRequests
 * @property {{ url: string | null, state: string }[]} [checkSummary]
 * @property {Record<string, any>} [details]
 * @property {string[]} [failures]
 * @property {number} [checksSampled]
 */

/**
 * @typedef {Object} DashboardPayload
 * @property {Portfolio} github
 */

/**
 * @typedef {Object} RateLimitStatus
 * @property {number | null} remaining
 * @property {number | null} reset
 * @property {number | null} retryAfter
 * @property {number} updatedAt
 * @property {boolean} limited
 * @property {boolean} unknown
 */

/**
 * @typedef {Object} HealthPayload
 * @property {string} app
 * @property {string} revision
 * @property {number} uptime
 * @property {RateLimitStatus} rateLimit
 */

/**
 * @typedef {Object} ApiError
 * @property {string} error
 */

/**
 * @typedef {Object} DeploymentEnvironment
 * @property {string} name
 * @property {NormalizedDeployment | undefined} latest
 * @property {NormalizedDeployment | undefined} successful
 */

/**
 * @typedef {Object} DeploymentOverview
 * @property {{ repo: string, unavailable?: boolean, limited?: boolean, environments: DeploymentEnvironment[] }[]} repos
 */

/**
 * @typedef {Object} DeploymentHistory
 * @property {NormalizedDeployment[]} deployments
 * @property {number} total
 * @property {string | null} cursor
 */

/**
 * @typedef {Object} DeploymentApproval
 * @property {string} repo
 * @property {number} run
 * @property {string} title
 * @property {number} attempt
 * @property {string} sha
 * @property {string | null} branch
 * @property {string | null} url
 * @property {string} id
 * @property {string} environment
 * @property {boolean} canApprove
 * @property {number | null} waitMinutes
 * @property {string | null} waitStartedAt
 */

/**
 * @typedef {Object} ReleaseInfo
 * @property {string} repo
 * @property {string} viewer
 * @property {boolean} canWrite
 * @property {string} defaultBranch
 * @property {{ name: string, sha: string | null }[]} tags
 * @property {{ name: string, sha: string | null }[]} branches
 * @property {NormalizedRelease[]} releases
 */

/**
 * @typedef {Object} ActionsCatalog
 * @property {string} repo
 * @property {string} viewer
 * @property {boolean} canWrite
 * @property {{ id: number | null, name: string, state: string, url: string | null }[]} workflows
 * @property {NormalizedRun[]} runs
 */

/**
 * @typedef {Object} IssuesPayload
 * @property {NormalizedIssue[]} issues
 * @property {boolean} more
 * @property {number} page
 */

/**
 * @typedef {Object} WriteResult
 * @property {string} message
 * @property {string | null} [url]
 * @property {NormalizedRelease} [release]
 */

/**
 * @typedef {Object} ReviewThread
 * @property {string | null} id
 * @property {string} path
 * @property {number | null} line
 * @property {boolean} isResolved
 * @property {boolean} isOutdated
 * @property {boolean} viewerCanReply
 * @property {{ totalCount: number, nodes: { body: string, url: string | null, author: string | null }[] }} comments
 */

export {};
