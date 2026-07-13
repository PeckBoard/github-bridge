import { describe, it, expect } from "vitest";
import {
  GithubConfig,
  GithubIssue,
  apiUrl,
  authHeaders,
  listIssuesUrl,
  issueUrl,
  issueCommentsUrl,
  rateLimitUrl,
  cardDescription,
  cardTitle,
  completionComment,
  prLinkComment,
  syncComment,
} from "../src/github";

const cfg: GithubConfig = {
  token: "ghp_test123",
  repo: "acme/my-app",
  apiBase: "https://api.github.com",
};

const issue: GithubIssue = {
  number: 42,
  title: "Fix the bug",
  body: "Something is broken",
  state: "open",
  html_url: "https://github.com/acme/my-app/issues/42",
};

describe("apiUrl", () => {
  it("appends path to base", () => {
    expect(apiUrl(cfg, "/rate_limit")).toBe("https://api.github.com/rate_limit");
  });

  it("strips trailing slash from base", () => {
    const c = { ...cfg, apiBase: "https://api.github.com/" };
    expect(apiUrl(c, "/rate_limit")).toBe("https://api.github.com/rate_limit");
  });

  it("works with custom base (for tests)", () => {
    const c = { ...cfg, apiBase: "http://127.0.0.1:9999" };
    expect(apiUrl(c, "/repos/acme/my-app/issues")).toBe(
      "http://127.0.0.1:9999/repos/acme/my-app/issues"
    );
  });
});

describe("authHeaders", () => {
  it("includes Bearer token", () => {
    const h = authHeaders(cfg);
    expect(h["Authorization"]).toBe("Bearer ghp_test123");
  });

  it("includes Accept header", () => {
    const h = authHeaders(cfg);
    expect(h["Accept"]).toBe("application/vnd.github+json");
  });
});

describe("listIssuesUrl", () => {
  it("includes state param", () => {
    const url = listIssuesUrl(cfg, "open", "");
    expect(url).toContain("state=open");
  });

  it("includes labels when given", () => {
    const url = listIssuesUrl(cfg, "open", "peckboard,bug");
    expect(url).toContain("labels=peckboard");
  });

  it("omits labels param when empty", () => {
    const url = listIssuesUrl(cfg, "open", "");
    expect(url).not.toContain("labels=");
  });
});

describe("issueUrl", () => {
  it("builds the right URL", () => {
    expect(issueUrl(cfg, 42)).toBe(
      "https://api.github.com/repos/acme/my-app/issues/42"
    );
  });
});

describe("issueCommentsUrl", () => {
  it("builds the comments URL", () => {
    expect(issueCommentsUrl(cfg, 42)).toBe(
      "https://api.github.com/repos/acme/my-app/issues/42/comments"
    );
  });
});

describe("rateLimitUrl", () => {
  it("builds rate_limit URL", () => {
    expect(rateLimitUrl(cfg)).toBe("https://api.github.com/rate_limit");
  });
});

describe("cardTitle", () => {
  it("formats as #<n> <title>", () => {
    expect(cardTitle(issue)).toBe("#42 Fix the bug");
  });
});

describe("cardDescription", () => {
  it("includes issue body and link", () => {
    const desc = cardDescription(issue);
    expect(desc).toContain("Something is broken");
    expect(desc).toContain("GitHub issue #42");
    expect(desc).toContain(issue.html_url);
  });

  it("uses only link when body is null", () => {
    const noBody: GithubIssue = { ...issue, body: null };
    const desc = cardDescription(noBody);
    expect(desc).not.toContain("null");
    expect(desc).toContain("GitHub issue #42");
  });

  it("uses only link when body is empty", () => {
    const emptyBody: GithubIssue = { ...issue, body: "" };
    const desc = cardDescription(emptyBody);
    expect(desc).not.toContain("\n\n---\n"); // no separator for empty body
    expect(desc).toContain("GitHub issue #42");
  });
});

describe("completionComment", () => {
  it("mentions the step", () => {
    expect(completionComment("done")).toContain("done");
    expect(completionComment("wont_do")).toContain("wont_do");
  });
});

describe("prLinkComment", () => {
  it("mentions PR number and repo", () => {
    const c = prLinkComment(101, "acme/my-app");
    expect(c).toContain("101");
    expect(c).toContain("acme/my-app");
  });
});

describe("syncComment", () => {
  it("mentions the step", () => {
    expect(syncComment("in_progress")).toContain("in_progress");
  });
});
