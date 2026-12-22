import type { Context } from "hono";
import type { ApiError } from "../../shared/api";
import type { ErrorCode } from "../../shared/protocol";
import { ERROR_MESSAGES, HTTP_STATUS } from "../errors";

export function apiError(
  c: Context,
  code: ErrorCode,
  message?: string,
  status?: 400 | 401 | 403 | 404 | 409 | 413 | 426 | 429 | 500 | 503,
) {
  const body: ApiError = { error: code, message: message ?? ERROR_MESSAGES[code] };
  return c.json(body, status ?? HTTP_STATUS[code]);
}
