// Authenticated app-UI endpoints (`http.request.authed`) under
// /api/plugin-ui/github-bridge/* — the dashboard PRs & CI widget's feed.

import { getSetting, readToken, httpRequest, storePut, storeGet, storeList, listCards } from "./host";
import { MappingStore } from "./mapping";
import { CardInfo, PrDeps, getPrs } from "./prs";

const API = "/api/plugin-ui/github-bridge";

export function jsonResponse(status: number, value: unknown): string {
  return JSON.stringify({
    verdict: "allow",
    payload: {
      status,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(value),
    },
  });
}

function hostStore(): MappingStore {
  return {
    put: (collection, key, value) => storePut(collection, key, value),
    get: (collection, key) => storeGet(collection, key),
    list: (collection) => storeList(collection),
  };
}

function hostDeps(): PrDeps {
  return {
    store: hostStore(),
    config: () => {
      const token = readToken();
      if ("error" in token) return null;
      return {
        token: token.token,
        repo: String(getSetting("repo") ?? ""),
        apiBase: String(getSetting("github_api_base") ?? "https://api.github.com"),
      };
    },
    http: (req) => httpRequest({ ...req, timeout_secs: 15 }),
    cards: () => {
      const out = new Map<string, CardInfo>();
      for (const c of listCards({})) {
        if (c && typeof c.id === "string") {
          out.set(c.id, { title: c.title ?? null, project_id: c.project_id ?? null });
        }
      }
      return out;
    },
    now: () => Date.now(),
  };
}

/// Route one authed request. `deps` is injectable for tests.
export function serveAuthed(payload: any, deps: () => PrDeps = hostDeps): string {
  const method = typeof payload?.method === "string" ? payload.method.toUpperCase() : "";
  const path = typeof payload?.path === "string" ? payload.path : "";
  try {
    if (method === "GET" && path === `${API}/prs`) {
      return jsonResponse(200, getPrs(deps(), false));
    }
    if (method === "POST" && path === `${API}/refresh`) {
      return jsonResponse(200, getPrs(deps(), true));
    }
  } catch (e) {
    return jsonResponse(500, { error: e instanceof Error ? e.message : String(e) });
  }
  return jsonResponse(404, { error: "not found" });
}
