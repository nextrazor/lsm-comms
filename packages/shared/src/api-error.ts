export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(message: string, status: number, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.details = details;
  }
}

export function parseJsonBody(text: string): Record<string, unknown> {
  if (!text) return {};
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return { error: text };
  }
}

function extractDetailsHint(details: unknown): string {
  if (!details || typeof details !== "object") return "";
  const d = details as { formErrors?: unknown; fieldErrors?: Record<string, unknown> };
  const msgs: string[] = [];
  const push = (v: unknown) => {
    if (typeof v === "string" && v && !msgs.includes(v)) msgs.push(v);
  };
  if (Array.isArray(d.formErrors)) for (const m of d.formErrors) push(m);
  if (d.fieldErrors && typeof d.fieldErrors === "object") {
    for (const arr of Object.values(d.fieldErrors)) {
      if (Array.isArray(arr)) for (const m of arr) push(m);
    }
  }
  return msgs.slice(0, 3).join("; ");
}

export function toApiError(text: string, status: number): ApiError {
  const data = parseJsonBody(text);
  const base = typeof data.error === "string" && data.error ? data.error : `HTTP ${status}`;
  const hint = extractDetailsHint(data.details);
  const msg = hint && !base.includes(hint) ? `${base}: ${hint}` : base;
  return new ApiError(msg, status || 500, data.details);
}
