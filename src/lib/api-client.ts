"use client";

/**
 * Browser client for /api/v1. Uses the HttpOnly auth cookies (same-origin), so the web UI
 * goes through exactly the same handlers, validation and RBAC as the mobile apps.
 * On a 401 it rotates the refresh token once and retries; if that fails it sends the user to /login.
 */

export interface ApiErrorDetail {
  path?: string;
  message: string;
  code?: string;
  meta?: Record<string, string>;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: ApiErrorDetail[] = [],
    readonly requestId?: string,
  ) {
    super(message);
  }

  /** Field-level messages keyed by path (e.g. { username: "Username is already taken." }). */
  fieldErrors(): Record<string, string> {
    return Object.fromEntries(this.details.filter((d) => d.path).map((d) => [d.path!, d.message]));
  }
}

export interface Page<T> {
  data: T[];
  meta: { page: number; pageSize: number; total: number; totalPages: number };
}

/** When the access cookie expires (ms since epoch), shared by every tab of this browser. */
const EXPIRES_KEY = "sb:session-expires-at";
let expiresInMemory = 0;

export function sessionExpiresAt(): number {
  try {
    return Number(localStorage.getItem(EXPIRES_KEY)) || expiresInMemory;
  } catch {
    return expiresInMemory;
  }
}

export function noteSessionExpiry(secondsLeft: number): void {
  expiresInMemory = Date.now() + secondsLeft * 1000;
  try {
    localStorage.setItem(EXPIRES_KEY, String(expiresInMemory));
  } catch {
    // Storage blocked: this tab keeps its own copy.
  }
}

async function rotate(): Promise<boolean> {
  const res = await fetch("/api/v1/auth/refresh", { method: "POST", credentials: "same-origin" });
  if (!res.ok) return false;
  const body = (await res.json().catch(() => null)) as { data?: { accessTokenExpiresIn?: number } } | null;
  noteSessionExpiry(body?.data?.accessTokenExpiresIn ?? 0);
  return true;
}

let refreshing: Promise<boolean> | null = null;

/**
 * Rotates the refresh cookie. Concurrent callers in this tab share one request, and tabs take
 * turns (Web Locks): the server treats a refresh token used twice as stolen and ends the whole
 * session. A tab that waited while another one rotated uses the new cookies as they are.
 */
export function refreshSession(): Promise<boolean> {
  const before = sessionExpiresAt();
  // A clearly later expiry (not just another tab noting the same token) means a tab rotated while we waited.
  const turn = async (): Promise<boolean> => (sessionExpiresAt() > before + 5000 && sessionExpiresAt() > Date.now() ? true : rotate());
  const run = async (): Promise<boolean> => (navigator.locks ? await navigator.locks.request("sb-session-refresh", turn) : await rotate());
  refreshing ??= run()
    .catch(() => false)
    .finally(() => setTimeout(() => (refreshing = null), 0));
  return refreshing;
}

function toLogin() {
  const next = encodeURIComponent(window.location.pathname + window.location.search);
  window.location.assign(`/login?next=${next}&expired=1`);
}

async function request(path: string, init: RequestInit): Promise<Response> {
  return fetch(`/api/v1${path}`, {
    ...init,
    credentials: "same-origin",
    headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
  });
}

export async function api<T = unknown>(
  path: string,
  options: { method?: string; body?: unknown; query?: Record<string, string | number | undefined>; headers?: Record<string, string> } = {},
): Promise<T> {
  let url = path;
  if (options.query) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(options.query)) if (v !== undefined && v !== "") qs.set(k, String(v));
    if (qs.size) url += `?${qs}`;
  }
  const init: RequestInit = { method: options.method ?? "GET", body: options.body === undefined ? undefined : JSON.stringify(options.body), headers: options.headers };

  let res = await request(url, init);
  if (res.status === 401) {
    if (await refreshSession()) res = await request(url, init);
    if (res.status === 401) {
      toLogin();
      throw new ApiError(401, "UNAUTHENTICATED", "Your session has ended. Please log in again.");
    }
  }

  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const e = body?.error;
    throw new ApiError(res.status, e?.code ?? "INTERNAL_ERROR", e?.message ?? `Request failed (${res.status}).`, e?.details ?? [], e?.requestId);
  }
  return body as T;
}

/** Downloads a file from the API (with the same refresh-and-retry as `api`) and saves it in the browser. */
export async function download(path: string, query: Record<string, string | number | undefined> = {}, fallbackName = "download"): Promise<void> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== "") qs.set(k, String(v));
  const url = `${path}${qs.size ? `?${qs}` : ""}`;
  let res = await request(url, { method: "GET" });
  if (res.status === 401 && (await refreshSession())) res = await request(url, { method: "GET" });
  if (res.status === 401) {
    toLogin();
    throw new ApiError(401, "UNAUTHENTICATED", "Your session has ended. Please log in again.");
  }
  if (!res.ok) {
    const e = (await res.json().catch(() => null))?.error;
    throw new ApiError(res.status, e?.code ?? "INTERNAL_ERROR", e?.message ?? `Download failed (${res.status}).`, e?.details ?? [], e?.requestId);
  }
  const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? fallbackName;
  const href = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement("a"), { href, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}

/** Sends multipart form data (file uploads) with refresh-and-retry. */
export async function upload<T = unknown>(path: string, body: FormData): Promise<T> {
  const send = () => fetch(`/api/v1${path}`, { method: "POST", body, credentials: "same-origin", headers: { Accept: "application/json" } });
  let res = await send();
  if (res.status === 401 && (await refreshSession())) res = await send();
  if (res.status === 401) {
    toLogin();
    throw new ApiError(401, "UNAUTHENTICATED", "Your session has ended. Please log in again.");
  }
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const e = json?.error;
    throw new ApiError(res.status, e?.code ?? "INTERNAL_ERROR", e?.message ?? `Upload failed (${res.status}).`, e?.details ?? [], e?.requestId);
  }
  return json as T;
}

/**
 * Multipart upload with progress (XMLHttpRequest: fetch has no upload progress). Same cookie auth
 * and refresh-and-retry as `upload`. `onProgress` gets 0…1.
 */
export async function uploadWithProgress<T = unknown>(path: string, body: FormData, onProgress?: (fraction: number) => void): Promise<T> {
  const send = () =>
    new Promise<{ status: number; json: unknown }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `/api/v1${path}`);
      xhr.withCredentials = true;
      xhr.setRequestHeader("Accept", "application/json");
      xhr.upload.onprogress = (e) => e.lengthComputable && onProgress?.(e.loaded / e.total);
      xhr.onload = () => {
        let json: unknown = null;
        try {
          json = xhr.responseText ? JSON.parse(xhr.responseText) : null;
        } catch {
          json = null;
        }
        resolve({ status: xhr.status, json });
      };
      xhr.onerror = () => reject(new ApiError(0, "NETWORK_ERROR", "The upload failed. Check your connection and try again."));
      xhr.onabort = () => reject(new ApiError(0, "ABORTED", "The upload was cancelled."));
      xhr.send(body);
    });
  let res = await send();
  if (res.status === 401 && (await refreshSession())) {
    onProgress?.(0);
    res = await send();
  }
  if (res.status === 401) {
    toLogin();
    throw new ApiError(401, "UNAUTHENTICATED", "Your session has ended. Please log in again.");
  }
  if (res.status < 200 || res.status >= 300) {
    const e = (res.json as { error?: { code?: string; message?: string; details?: ApiErrorDetail[]; requestId?: string } } | null)?.error;
    throw new ApiError(res.status, e?.code ?? "INTERNAL_ERROR", e?.message ?? `Upload failed (${res.status}).`, e?.details ?? [], e?.requestId);
  }
  onProgress?.(1);
  return res.json as T;
}

export const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong.");
