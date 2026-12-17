import { fakeBrowser } from "@webext-core/fake-browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearHasuraTokenCache } from "../../../lib/auth/hasuraToken";
import { getHasuraToken, signOut } from "../../../lib/auth/manager";
import {
  setApiKey,
  setMethod,
  setSessionBearerCache,
  setToken,
} from "../../../lib/auth/storage";
import { AuthRequestError } from "../../../lib/auth/types";

/**
 * GraphQL goes to Hasura with a token web minted for it. The API-key and token
 * methods trade their credential at `/api/auth/hasura-token` (their own
 * bearers are backend tokens Hasura is dropping); the session method's bearer
 * from `/api/auth/session` already is a Hasura token.
 */

function encodeJwt(payload: Record<string, unknown>): string {
  const header = btoa(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  return `${header}.${btoa(JSON.stringify(payload))}.signature`;
}

const RAW_TOKEN = encodeJwt({
  exp: Math.floor(Date.now() / 1000) + 3600,
  "https://hasura.io/jwt/claims": { "x-hasura-workspace-id": "ws-1" },
});

type Route = { status?: number; body?: unknown; networkError?: boolean };

function installHasuraTokenFetch(routes: Route[]) {
  let index = 0;
  const fetchMock = vi.fn(async (input: string | URL, _init?: RequestInit) => {
    const url = String(input);
    if (!url.endsWith("/api/auth/hasura-token")) throw new Error(`unexpected fetch: ${url}`);
    const route = routes[Math.min(index++, routes.length - 1)];
    if (route.networkError) throw new TypeError("network down");
    const status = route.status ?? 200;
    return {
      status,
      ok: status >= 200 && status < 300,
      statusText: "",
      json: async () => route.body,
    } as Response;
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const inAnHour = () => Date.now() + 60 * 60 * 1000;

describe("getHasuraToken", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    clearHasuraTokenCache();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("trades the API key for a Hasura token, sending the key", async () => {
    await setMethod("api-key");
    await setApiKey("key-1");
    const fetchMock = installHasuraTokenFetch([{ body: { token: "hasura-1", expiresAt: inAnHour() } }]);

    expect(await getHasuraToken()).toBe("hasura-1");
    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers).toEqual({ "x-api-key": "key-1" });
  });

  it("trades a raw token for a Hasura token, sending it as a Bearer", async () => {
    await setMethod("token");
    await setToken(RAW_TOKEN);
    const fetchMock = installHasuraTokenFetch([{ body: { token: "hasura-1", expiresAt: inAnHour() } }]);

    expect(await getHasuraToken()).toBe("hasura-1");
    const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
    expect(headers).toEqual({ Authorization: `Bearer ${RAW_TOKEN}` });
  });

  it("uses the session bearer as is: it already is a Hasura token", async () => {
    await setSessionBearerCache("session-hasura", inAnHour());
    const fetchMock = installHasuraTokenFetch([]);

    expect(await getHasuraToken()).toBe("session-hasura");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reuses the token until shortly before it expires", async () => {
    await setMethod("api-key");
    await setApiKey("key-1");
    const fetchMock = installHasuraTokenFetch([
      { body: { token: "hasura-1", expiresAt: inAnHour() } },
      { body: { token: "hasura-2", expiresAt: inAnHour() } },
    ]);

    expect(await getHasuraToken()).toBe("hasura-1");
    expect(await getHasuraToken()).toBe("hasura-1");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("exchanges again when the cached token is about to expire", async () => {
    await setMethod("api-key");
    await setApiKey("key-1");
    installHasuraTokenFetch([
      { body: { token: "hasura-1", expiresAt: Date.now() + 10_000 } },
      { body: { token: "hasura-2", expiresAt: inAnHour() } },
    ]);

    expect(await getHasuraToken()).toBe("hasura-1");
    expect(await getHasuraToken()).toBe("hasura-2");
  });

  it("doesn't reuse a token minted for another credential", async () => {
    await setMethod("api-key");
    await setApiKey("key-1");
    installHasuraTokenFetch([
      { body: { token: "hasura-1", expiresAt: inAnHour() } },
      { body: { token: "hasura-2", expiresAt: inAnHour() } },
    ]);

    expect(await getHasuraToken()).toBe("hasura-1");
    await setApiKey("key-2");
    expect(await getHasuraToken()).toBe("hasura-2");
  });

  it("forgets the token on sign-out", async () => {
    await setMethod("api-key");
    await setApiKey("key-1");
    const fetchMock = installHasuraTokenFetch([
      { body: { token: "hasura-1", expiresAt: inAnHour() } },
      { body: { token: "hasura-2", expiresAt: inAnHour() } },
    ]);

    expect(await getHasuraToken()).toBe("hasura-1");
    await signOut().catch(() => undefined);
    await setMethod("api-key");
    await setApiKey("key-1");
    expect(await getHasuraToken()).toBe("hasura-2");
    expect(fetchMock.mock.calls.filter((c) => String(c[0]).endsWith("/api/auth/hasura-token"))).toHaveLength(2);
  });

  it.each([
    ["a refused credential", { status: 401 }, 401],
    ["an unreadable response", { body: { token: 42 } }, 200],
    ["a network error", { networkError: true }, undefined],
  ])("throws AuthRequestError on %s", async (_, route, status) => {
    await setMethod("api-key");
    await setApiKey("key-1");
    installHasuraTokenFetch([route as Route]);

    const error = await getHasuraToken().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AuthRequestError);
    expect((error as AuthRequestError).status).toBe(status);
  });
});
