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
