// card.step.after hook: auto-close GitHub issues when a card reaches a
// terminal step (done / wont_do) and auto_close_on_done is enabled.

import { getSetting, readToken, httpRequest, storePut, storeGet, storeList } from "./host";
import {
  MAPPINGS_COLLECTION,
  Mapping,
  MappingStore,
  findMappingByCard,
  putMapping,
} from "./mapping";
import {
  GithubConfig,
  issueUrl,
  issueCommentsUrl,
  authHeaders,
  completionComment,
} from "./github";
import { isTerminalStep } from "./tools";

function hostStore(): MappingStore {
  return {
    put: (collection, key, value) => storePut(collection, key, value),
    get: (collection, key) => storeGet(collection, key),
    list: (collection) => storeList(collection),
  };
}

export function handleCardStepAfter(payload: any): void {
  const terminal: boolean = payload?.terminal === true;
  if (!terminal) return;

  const cardId: string = typeof payload?.card_id === "string" ? payload.card_id : "";
  if (!cardId) return;

  const autoClose = getSetting("auto_close_on_done");
  if (autoClose === false) return;

  const store = hostStore();
  const mapping = findMappingByCard(store, cardId);
  if (!mapping) return;

  // Idempotent: don't close again if already recorded as closed.
  if (mapping.state === "closed") return;

  const token = readToken();
  if ("error" in token) {
    console.error(`github-bridge hook: ${token.error}`);
    return;
  }
  const repo = getSetting("repo");
  const apiBase = getSetting("github_api_base") ?? "https://api.github.com";
  if (!repo) return;

  const cfg: GithubConfig = {
    token: token.token,
    repo: String(repo),
    apiBase: String(apiBase),
  };

  const step: string = typeof payload?.new_step === "string" ? payload.new_step : "done";
  const issueNumber = mapping.issue_number;

  // Post completion comment
  try {
    const resp = httpRequest({
      url: issueCommentsUrl(cfg, issueNumber),
      method: "POST",
      headers: authHeaders(cfg),
      body: JSON.stringify({ body: completionComment(step) }),
    });
    if (resp.status < 200 || resp.status >= 300) {
      console.error(`github-bridge hook: comment failed: HTTP ${resp.status}`);
    }
  } catch (e) {
    console.error(`github-bridge hook: comment error: ${e}`);
  }

  // Close issue
  try {
    const resp = httpRequest({
      url: issueUrl(cfg, issueNumber),
      method: "PATCH",
      headers: authHeaders(cfg),
      body: JSON.stringify({ state: "closed" }),
    });
    if (resp.status < 200 || resp.status >= 300) {
      console.error(`github-bridge hook: close failed: HTTP ${resp.status}`);
    } else {
      putMapping(store, { ...mapping, state: "closed" });
    }
  } catch (e) {
    console.error(`github-bridge hook: close error: ${e}`);
  }
}
