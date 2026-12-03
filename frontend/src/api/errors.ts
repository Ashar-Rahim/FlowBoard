/**
 * Every backend error has the shape
 *   {"error": {"code", "message", "fields": {field: [messages]}, "current"?}}
 * ApiError carries it, plus the HTTP status. Network failures become
 * `code: "network_error"` with status 0, so callers handle one error type.
 */
export type FieldErrors = Record<string, string[]>;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: FieldErrors;
  /** On 409 version conflicts: the object as it is now on the server. */
  readonly current?: unknown;

  constructor(init: { status: number; code: string; message: string; fields?: FieldErrors; current?: unknown }) {
    super(init.message);
    this.name = 'ApiError';
    this.status = init.status;
    this.code = init.code;
    this.fields = init.fields ?? {};
    this.current = init.current;
  }

  /** First message for a field, if the server sent one. */
  field(name: string): string | undefined {
    return this.fields[name]?.[0];
  }

  get isNetwork() {
    return this.status === 0;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

const GENERIC: Record<number, string> = {
  400: 'Something in the request wasn’t right.',
  401: 'Your session has expired. Please sign in again.',
  403: 'You don’t have permission to do that.',
  404: 'We couldn’t find what you were looking for.',
  409: 'This was changed by someone else. Reload and try again.',
  413: 'That file is too large.',
  429: 'Too many requests. Please wait a moment and try again.',
};

/** Flatten DRF's nested field errors ({"a": {"b": ["x"]}}) into {"a.b": ["x"]}. */
function flattenFields(input: unknown, prefix = ''): FieldErrors {
  const out: FieldErrors = {};
  if (Array.isArray(input)) {
    const strings = input.filter((v): v is string => typeof v === 'string');
    if (strings.length) out[prefix || 'non_field_errors'] = strings;
    input.forEach((v, i) => {
      if (v && typeof v === 'object') Object.assign(out, flattenFields(v, prefix ? `${prefix}.${i}` : String(i)));
    });
  } else if (input && typeof input === 'object') {
    for (const [k, v] of Object.entries(input)) Object.assign(out, flattenFields(v, prefix ? `${prefix}.${k}` : k));
  } else if (typeof input === 'string') {
    out[prefix || 'non_field_errors'] = [input];
  }
  return out;
}

/** Build an ApiError from any response body (our envelope, DRF's default, or HTML). */
export function toApiError(status: number, body: unknown): ApiError {
  const envelope = (body as { error?: Record<string, unknown> } | null)?.error;
  if (envelope && typeof envelope === 'object') {
    return new ApiError({
      status,
      code: typeof envelope.code === 'string' ? envelope.code : 'error',
      message: typeof envelope.message === 'string' && envelope.message ? envelope.message : GENERIC[status] ?? 'Request failed.',
      fields: flattenFields(envelope.fields ?? {}),
      current: envelope.current,
    });
  }
  const detail = (body as { detail?: unknown } | null)?.detail;
  return new ApiError({
    status,
    code: status >= 500 ? 'server_error' : 'error',
    message: typeof detail === 'string' ? detail : GENERIC[status] ?? (status >= 500 ? 'The server ran into a problem. Please try again.' : 'Request failed.'),
  });
}

/** A human sentence for any thrown value, for toasts and error states. */
export function errorMessage(error: unknown, fallback = 'Something went wrong.'): string {
  if (isApiError(error)) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return fallback;
}
