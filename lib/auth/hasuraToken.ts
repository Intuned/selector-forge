import { getApiBase } from "@/lib/config";
import { AuthRequestError } from "./types";

/**
 * Hasura only accepts tokens web mints for it (RS256, issuer
 * `intuned-backend-rs`). The API-key exchange token and a raw INTUNED token
 * are backend tokens (HS256) that Hasura is dropping, so the API-key and token
 * methods trade their credential for a Hasura token at
 * `GET {apiBase}/api/auth/hasura-token`, as the CLI does. The browser session
 * needs no exchange: `/api/auth/session` already returns a Hasura token.
 */

const REFRESH_BEFORE_EXPIRY_MS = 30 * 1000;

// In memory only: the key holds the credential, which must not be persisted
// again. A restarted background worker just exchanges again.
let cache: { key: string; token: string; expiresAt: number } | null = null;

/**
 * A Hasura token for the credential in `headers` (`x-api-key`, or
 * `Authorization: Bearer`), reused until shortly before it expires. Throws
 * {@link AuthRequestError}: with a status when web refuses the credential,
 * without one on network errors.
 */
export async function exchangeForHasuraToken(
  headers: Record<string, string>
): Promise<string> {
  const key = JSON.stringify(headers);
  if (cache && cache.key === key && Date.now() < cache.expiresAt - REFRESH_BEFORE_EXPIRY_MS) {
    return cache.token;
  }

  let response: Response;
  try {
    response = await fetch(`${await getApiBase()}/api/auth/hasura-token`, {
      method: "GET",
      headers,
    });
  } catch (error) {
    throw new AuthRequestError(
      `Network error getting a GraphQL token: ${String(error)}`
    );
  }
  if (!response.ok) {
    throw new AuthRequestError(
      `Getting a GraphQL token failed: ${response.status} ${response.statusText}`,
      response.status
    );
  }

  const data = (await response.json()) as { token?: unknown; expiresAt?: unknown };
  if (typeof data.token !== "string" || typeof data.expiresAt !== "number") {
    throw new AuthRequestError(
      "Invalid response from the GraphQL token endpoint.",
      response.status
    );
  }
  cache = { key, token: data.token, expiresAt: data.expiresAt };
  return data.token;
}

/** Forget the cached Hasura token (sign-out, switching methods). */
export function clearHasuraTokenCache(): void {
  cache = null;
}
