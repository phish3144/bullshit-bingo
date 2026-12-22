// Admin session ("Hallenaufsicht"): token in sessionStorage, Bearer on every admin call.
import { signal } from "@preact/signals";
import { ApiFailure, adminApi } from "../net/http";
import { clearAdminSession, loadAdminSession, saveAdminSession } from "../storage";

export const adminToken = signal<string | null>(loadAdminSession()?.token ?? null);
/** Shown on the login form after a forced logout, e.g. "Sitzung abgelaufen". */
export const adminNotice = signal<string | null>(null);

/** Thrown instead of the 401 ApiFailure; the admin screen is already back at the login form. */
export class AdminSessionExpired extends Error {}

export async function adminLogin(password: string): Promise<void> {
  const res = await adminApi.login(password);
  saveAdminSession({ token: res.token, expiresAt: res.expiresAt });
  adminNotice.value = null;
  adminToken.value = res.token;
}

export function adminLogout(notice: string | null = null): void {
  clearAdminSession();
  adminNotice.value = notice;
  adminToken.value = null;
}

/** Runs an admin call with the current token; a 401 ends the session and shows the login form. */
export async function adminCall<T>(fn: (token: string) => Promise<T>): Promise<T> {
  const token = adminToken.value ?? loadAdminSession()?.token;
  if (!token) {
    adminLogout("Sitzung abgelaufen – bitte neu anmelden.");
    throw new AdminSessionExpired("Sitzung abgelaufen");
  }
  try {
    return await fn(token);
  } catch (e) {
    if (e instanceof ApiFailure && e.status === 401) {
      adminLogout("Sitzung abgelaufen – bitte neu anmelden.");
      throw new AdminSessionExpired("Sitzung abgelaufen");
    }
    throw e;
  }
}

/** German text for an admin error (server messages win), or null for an expired session. */
export function adminError(e: unknown): string | null {
  if (e instanceof AdminSessionExpired) return null;
  return e instanceof Error && e.message ? e.message : "Das hat nicht geklappt.";
}
