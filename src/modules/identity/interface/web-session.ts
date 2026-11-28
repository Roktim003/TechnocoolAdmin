import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { decodeJwt } from "jose";
import { ACCESS_COOKIE } from "@/shared/auth/cookies";
import { resolvePrincipal } from "@/shared/auth/resolver";
import type { Principal } from "@/shared/auth/principal";
import { UnauthenticatedError } from "@/shared/errors/app-error";

/**
 * Principal for server components, read from the access cookie through the same resolver
 * the API uses (memoised per request). Returns null when the cookie is missing, expired or
 * revoked. Anything else (e.g. the database is down) is thrown to the error page: it must not
 * look like "signed out" or "no permission".
 */
export const getWebPrincipal = cache(async (): Promise<Principal | null> => {
  const jar = await cookies();
  try {
    return await resolvePrincipal({ accessCookie: jar.get(ACCESS_COOKIE)?.value });
  } catch (err) {
    if (err instanceof UnauthenticatedError) return null;
    throw err;
  }
});

/** Seconds until the access cookie's token expires (call after `getWebPrincipal` has verified it). */
export async function getWebSessionSecondsLeft(): Promise<number> {
  const token = (await cookies()).get(ACCESS_COOKIE)?.value;
  if (!token) return 0;
  try {
    return Math.max(0, (decodeJwt(token).exp ?? 0) - Math.floor(Date.now() / 1000));
  } catch {
    return 0;
  }
}
