/**
 * Governed approval-service client.
 *
 * The browser never touches a database. Every call here goes to an
 * organisation-owned service over HTTP, and that service performs the atomic
 * validation + transition described in the brief.
 *
 * Contract (see docs/REVISION-APPROVALS.md for the full definition):
 *
 *   GET  {base}/revisions?board=&class=&session=&academic_subject_key=
 *        → { revisions: RevisionDTO[] }
 *
 *   GET  {base}/revisions/:revision_id
 *        → { revision: RevisionDTO }
 *
 *   GET  {base}/session
 *        → { user_id, display_name, roles: string[], can_approve_blueprint_revisions: boolean }
 *
 *   POST {base}/revisions/:revision_id/approve
 *        { expected_content_hash, expected_status: "DRAFT", expected_row_count,
 *          academic_subject_key, board, class, academic_session, note? }
 *        → { approved: true, revision: RevisionDTO, audit_id, approved_at, approved_by }
 *        → 409 { error: { code: "STALE_HASH" | "NOT_DRAFT" | "RETIRED" | "DUPLICATE_CHOICE_ID" | ... } }
 *
 * There is deliberately no reject/withdraw endpoint: the brief forbids inventing
 * a REJECTED state. Cancelling a review changes nothing.
 */

import type { BlueprintRevision, BlueprintSnapshot } from '../lib/revision';

export interface RevisionServiceConfig {
  base: string;
}

const STORAGE_KEY = 'mytst.revisionService';
const DEFAULT_BASE = '/api/blueprint-revisions';

export function getRevisionServiceBase(): string {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && saved.trim()) return saved.trim().replace(/\/+$/, '');
  } catch {
    /* ignore */
  }
  const env = (import.meta as unknown as { env?: Record<string, string> }).env?.VITE_REVISION_SERVICE;
  return (env || DEFAULT_BASE).replace(/\/+$/, '');
}

export function setRevisionServiceBase(url: string | null): void {
  try {
    if (!url) localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, url.trim().replace(/\/+$/, ''));
  } catch {
    /* ignore */
  }
}

/** Raw shape returned by the service. Kept loose: the client normalises it. */
export interface RevisionDTO {
  revision_id: number | string;
  revision_label?: string;
  blueprint_id?: string;
  board?: string;
  class?: number | string;
  academic_session?: string;
  academic_subject_key?: string;
  bank_subject_code?: string;
  format_lookup_key?: string | null;
  subject_label?: string;
  content_hash?: string;
  snapshot_source_row_count?: number;
  snapshot_json_type?: string;
  blueprint_snapshot?: unknown;
  status?: string;
  approved_at?: string | null;
  approved_by?: string | null;
  retired_at?: string | null;
  created_by?: string | null;
  created_at?: string;
  immutable_snapshot_review?: string | null;
  approval_review_status?: string | null;
  hash_canonicalisation?: string | null;
}

export interface SessionInfo {
  user_id: string;
  display_name: string;
  roles: string[];
  can_approve_blueprint_revisions: boolean;
}

export type ServiceState =
  | { kind: 'ok'; session: SessionInfo; revisions: BlueprintRevision[] }
  | { kind: 'unavailable'; reason: string };

export class ApprovalServiceError extends Error {
  code: string;
  status: number;
  constructor(code: string, message: string, status = 0) {
    super(message);
    this.name = 'ApprovalServiceError';
    this.code = code;
    this.status = status;
  }
}

/**
 * Join a base URL to a path while preserving any query on the base, so the UI can
 * point at a service through a query-carrying URL (e.g. a persona or a proxy).
 */
export function joinServiceUrl(base: string, path: string): string {
  const [root, query] = base.split('?');
  const cleaned = root.replace(/\/+$/, '');
  const suffix = path ? (path.startsWith('/') ? path : `/${path}`) : '';
  return `${cleaned}${suffix}${query ? `?${query}` : ''}`;
}

async function jsonFetch<T>(url: string, init?: RequestInit, timeoutMs = 20_000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...init,
      signal: controller.signal,
      credentials: 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init?.headers || {}) },
    });
    const text = await res.text();
    const contentType = res.headers.get('content-type') ?? '';
    let body: unknown = null;
    // An SPA fallback answers with index.html — that is "not configured", not a
    // malformed service response, and the difference matters in the banner.
    if (!contentType.includes('json') && /^\s*</.test(text)) {
      throw new ApprovalServiceError('NO_SERVICE', `No governed approval service is configured at ${url}.`, res.status);
    }
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      throw new ApprovalServiceError('BAD_RESPONSE', 'Approval service returned a non-JSON body.', res.status);
    }
    if (!res.ok) {
      const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApprovalServiceError(err?.code ?? `HTTP_${res.status}`, err?.message ?? `Approval service responded ${res.status}.`, res.status);
    }
    return body as T;
  } catch (err) {
    if (err instanceof ApprovalServiceError) throw err;
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new ApprovalServiceError('TIMEOUT', 'Approval service did not respond in time.');
    }
    throw new ApprovalServiceError('NETWORK', 'Cannot reach the governed approval service.');
  } finally {
    clearTimeout(timer);
  }
}

function parseSnapshot(raw: unknown): BlueprintSnapshot {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { format: 'unparseable', effective_target_marks: null, source_rows: [] };
    }
  }
  if (!value || typeof value !== 'object') {
    return { format: 'missing', effective_target_marks: null, source_rows: [] };
  }
  const obj = value as Record<string, unknown>;
  const rows = Array.isArray(obj.source_rows) ? obj.source_rows : [];
  return {
    ...obj,
    format: String(obj.format ?? 'unknown'),
    effective_target_marks: typeof obj.effective_target_marks === 'number' ? obj.effective_target_marks : null,
    source_rows: rows as BlueprintSnapshot['source_rows'],
  };
}

/** DTO → domain. Never synthesises a planning key or a product code. */
export function normaliseRevision(dto: RevisionDTO): BlueprintRevision {
  const snapshot = parseSnapshot(dto.blueprint_snapshot);
  return {
    revision_id: Number(dto.revision_id),
    revision_label: String(dto.revision_label ?? ''),
    blueprint_id: String(dto.blueprint_id ?? ''),
    board: String(dto.board ?? ''),
    // `class` is a reserved word in the DTO, so it is always read from `dto.class`.
    class_level: Number(dto.class ?? 0) || 0,
    academic_session: String(dto.academic_session ?? ''),
    // Shown verbatim: if the service does not supply a planning key we say so
    // rather than deriving one from the blueprint id.
    academic_subject_key: String(dto.academic_subject_key ?? ''),
    bank_subject_code: String(dto.bank_subject_code ?? ''),
    format_lookup_key: dto.format_lookup_key ?? null,
    subject_label: String(dto.subject_label ?? dto.academic_subject_key ?? ''),
    content_hash: String(dto.content_hash ?? ''),
    snapshot_source_row_count: Number(dto.snapshot_source_row_count ?? snapshot.source_rows.length),
    snapshot_json_type: dto.snapshot_json_type === 'array' ? 'array' : 'object',
    blueprint_snapshot: snapshot,
    status: String(dto.status ?? '').toUpperCase() === 'APPROVED' ? 'APPROVED' : 'DRAFT',
    approved_at: dto.approved_at ?? null,
    approved_by: dto.approved_by ?? null,
    retired_at: dto.retired_at ?? null,
    created_by: dto.created_by ?? null,
    created_at: String(dto.created_at ?? ''),
    immutable_snapshot_review: dto.immutable_snapshot_review ?? null,
    approval_review_status: dto.approval_review_status ?? null,
    hash_canonicalisation: dto.hash_canonicalisation ?? null,
  };
}

/** Read-only load. Returns `unavailable` rather than inventing data. */
export async function loadRevisions(base = getRevisionServiceBase()): Promise<ServiceState> {
  // A file:// page has no origin to call; attempting the fetch only logs noise.
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    return {
      kind: 'unavailable',
      reason: 'A saved file has no server to call, and no direct database update is permitted.',
    };
  }
  try {
    const session = await jsonFetch<SessionInfo>(joinServiceUrl(base, 'session'));
    const payload = await jsonFetch<{ revisions?: RevisionDTO[] }>(joinServiceUrl(base, 'revisions'));
    const revisions = (payload.revisions ?? []).map(normaliseRevision).filter((r) => Number.isFinite(r.revision_id));
    return { kind: 'ok', session, revisions };
  } catch (err) {
    const message =
      err instanceof ApprovalServiceError
        ? err.code === 'NETWORK' || err.code === 'TIMEOUT'
          ? 'No governed approval service answered.'
          : err.message
        : 'No governed approval service answered.';
    return { kind: 'unavailable', reason: message };
  }
}

export interface ApproveRequest {
  revision: BlueprintRevision;
  /** What the reviewer was looking at. If it no longer matches, the service rejects. */
  expected_content_hash: string;
  expected_status: 'DRAFT';
  expected_row_count: number;
  note?: string;
}

export interface ApproveResult {
  approved: true;
  revision: BlueprintRevision;
  audit_id: string | null;
  approved_at: string;
  approved_by: string;
}

export async function approveRevision(req: ApproveRequest, base = getRevisionServiceBase()): Promise<ApproveResult> {
  if (typeof window !== 'undefined' && window.location.protocol === 'file:') {
    throw new ApprovalServiceError('SERVICE_UNAVAILABLE', 'A saved file cannot approve anything.');
  }
  const r = req.revision;
  const body = {
    expected_content_hash: req.expected_content_hash,
    expected_status: req.expected_status,
    expected_row_count: req.expected_row_count,
    academic_subject_key: r.academic_subject_key,
    bank_subject_code: r.bank_subject_code,
    board: r.board,
    class: r.class_level,
    academic_session: r.academic_session,
    note: req.note ?? null,
  };
  const res = await jsonFetch<{
    approved?: boolean;
    revision?: RevisionDTO;
    audit_id?: string;
    approved_at?: string;
    approved_by?: string;
  }>(joinServiceUrl(base, `revisions/${encodeURIComponent(String(r.revision_id))}/approve`), {
    method: 'POST',
    body: JSON.stringify(body),
  });
  if (!res.approved || !res.revision) {
    throw new ApprovalServiceError('NOT_APPROVED', 'The service did not confirm the approval.');
  }
  return {
    approved: true,
    revision: normaliseRevision(res.revision),
    audit_id: res.audit_id ?? null,
    approved_at: res.approved_at ?? res.revision.approved_at ?? '',
    approved_by: res.approved_by ?? res.revision.approved_by ?? '',
  };
}
