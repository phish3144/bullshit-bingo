// Result shape of Durable Object RPC methods: expected failures are values (AppError does not survive RPC),
// unexpected ones are thrown.
import type { ErrorCode } from "../shared/protocol";
import { AppError } from "./errors";

export type RpcResult<T> = { ok: true; value: T } | { ok: false; error: ErrorCode | "conflict"; message: string };

/** Runs `fn` and turns an AppError into `{ ok: false }`. Anything else is rethrown. */
export async function asResult<T>(fn: () => T | Promise<T>): Promise<RpcResult<T>> {
  try {
    return { ok: true, value: await fn() };
  } catch (e) {
    if (e instanceof AppError) return { ok: false, error: e.code, message: e.message };
    throw e;
  }
}
