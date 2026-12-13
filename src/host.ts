// The Peckboard host functions this plugin calls, through the component SDK.
// `hostCall` throws `HostError` on a denial (`denied: …`), a failed operation
// or an `{"error": …}` reply. Calls stay inside functions so the pure modules
// load under vitest (tests install fakes with `setHostFunctionsForTesting`).

import { getSetting as sdkGetSetting, hostCall, httpRequest as sdkHttpRequest } from "peckboard-plugin-sdk";

/// One of this plugin's settings; `null` when unset (capability `settings`;
/// `github_token` additionally needs `secrets`). Throws `HostError` when the
/// grant does not cover it.
export function getSetting(key: string): any {
  return sdkGetSetting(key);
}

/// The GitHub token, or an error message when it is unset or the operator's
/// grant does not include the secret.
export function readToken(): { token: string } | { error: string } {
  let token: unknown;
  try {
    token = getSetting("github_token");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      error: `github_token cannot be read (${msg}); grant the secret to github-bridge in Settings → Plugins`,
    };
  }
  if (!token) return { error: "github_token is not configured" };
  return { token: String(token) };
}

/// Brokered HTTP (capability `http`; hosts `api.github.com` and the origin in
/// setting `github_api_base`).
export function httpRequest(input: {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  timeout_secs?: number;
}): { status: number; body: string; truncated: boolean } {
  return sdkHttpRequest(input);
}

export function storePut(collection: string, key: string, data: unknown): void {
  hostCall("peckboard_store_put", { collection, key, data });
}

export function storeGet(collection: string, key: string): any {
  const result = hostCall("peckboard_store_get", { collection, key });
  return result?.value ?? null;
}

export function storeList(collection: string): Array<{ key: string; value: any }> {
  const result = hostCall("peckboard_store_list", { collection });
  return result?.items ?? [];
}

export function createCard(input: {
  project_id: string;
  title: string;
  description?: string;
  step?: string;
}): any {
  const result = hostCall("peckboard_create_card", input);
  return result?.card ?? null;
}

export function updateCard(input: {
  card_id: string;
  title?: string;
  description?: string;
  step?: string;
}): any {
  const result = hostCall("peckboard_update_card", input);
  return result?.card ?? null;
}

export function listCards(input: { project_id?: string; step?: string }): any[] {
  const result = hostCall("peckboard_list_cards", input);
  return result?.cards ?? [];
}
