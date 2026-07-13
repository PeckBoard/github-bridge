// GitHub REST API helpers — URL builders and request payload constructors.
// Pure functions; no host calls. Injectable via the GithubClient interface.

export interface GithubConfig {
  token: string;
  repo: string;
  apiBase: string;
}

export interface GithubIssue {
  number: number;
  title: string;
  body: string | null;
  state: string;
  html_url: string;
}

export interface GithubRateLimit {
  remaining: number;
  limit: number;
  reset: number;
}

export function apiUrl(cfg: GithubConfig, path: string): string {
  const base = cfg.apiBase.replace(/\/+$/, "");
  return `${base}${path}`;
}

export function authHeaders(cfg: GithubConfig): Record<string, string> {
  return {
    Authorization: `Bearer ${cfg.token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json",
  };
}

export function listIssuesUrl(
  cfg: GithubConfig,
  state: string,
  labels: string
): string {
  const params = new URLSearchParams({ state, per_page: "100" });
  if (labels) params.set("labels", labels);
  return apiUrl(cfg, `/repos/${cfg.repo}/issues`) + "?" + params.toString();
}

export function issueUrl(cfg: GithubConfig, issueNumber: number): string {
  return apiUrl(cfg, `/repos/${cfg.repo}/issues/${issueNumber}`);
}

export function issueCommentsUrl(cfg: GithubConfig, issueNumber: number): string {
  return apiUrl(cfg, `/repos/${cfg.repo}/issues/${issueNumber}/comments`);
}

export function rateLimitUrl(cfg: GithubConfig): string {
  return apiUrl(cfg, "/rate_limit");
}

export function cardDescription(issue: GithubIssue): string {
  const body = issue.body?.trim() ?? "";
  const link = `[GitHub issue #${issue.number}](${issue.html_url})`;
  return body ? `${body}\n\n---\n${link}` : link;
}

export function cardTitle(issue: GithubIssue): string {
  return `#${issue.number} ${issue.title}`;
}

export function completionComment(step: string): string {
  return `Completed in PeckBoard (step: ${step}).`;
}

export function prLinkComment(prNumber: number, repo: string): string {
  return `Linked PeckBoard card to PR #${prNumber} in ${repo}.`;
}

export function syncComment(step: string): string {
  return `PeckBoard card step: **${step}**.`;
}
