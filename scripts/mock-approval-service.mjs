/**
 * Mock governed approval service — NON-PRODUCTION, in-memory, for exercising the
 * UI contract. It performs the same atomic checks the real service must perform
 * and returns the same shapes. It writes nothing anywhere.
 *
 *   node scripts/mock-approval-service.mjs 5180
 *
 * Then point the approval screen at http://localhost:5180/api/blueprint-revisions
 * (the approval screen has a Connect field for exactly this).
 *
 * Persona switching, to test authorisation and separation of duties:
 *   ?as=approver   — authorised independent approver (default)
 *   ?as=creator    — the uploader of both revisions (self-approval blocked)
 *   ?as=viewer     — read-only reviewer
 */
import { createServer } from 'node:http';

const PORT = Number(process.argv[2] || 5180);

const REVISIONS = [
  {
    revision_id: 16,
    revision_label: 'IMPORT-196',
    blueprint_id: 'CBSE-10-MAT-041-2026-27-V1',
    board: 'CBSE',
    class: 10,
    academic_session: '2026-27',
    academic_subject_key: '10-mat-s',
    bank_subject_code: '10-MAT',
    format_lookup_key: '10-mat-041',
    subject_label: 'Mathematics Standard',
    content_hash: 'md5:ebc8c6c4cb945d64e6fb8ccad94e8021',
    snapshot_source_row_count: 38,
    snapshot_json_type: 'object',
    status: 'DRAFT',
    approved_at: null,
    approved_by: null,
    retired_at: null,
    created_by: 'import-bot@mytst.cloud',
    created_at: '2026-10-24T09:12:00.000Z',
    immutable_snapshot_review: '*_IMMUTABLE_SNAPSHOT_MATCHES_EXPECTED_CONTEXT',
    approval_review_status: 'READY_FOR_INDEPENDENT_APPROVER_REVIEW_NOT_AUTO_APPROVAL',
  },
  {
    revision_id: 17,
    revision_label: 'IMPORT-198',
    blueprint_id: 'CBSE-10-MAT-241-2026-27-V1',
    board: 'CBSE',
    class: 10,
    academic_session: '2026-27',
    academic_subject_key: '10-mat-b',
    bank_subject_code: '10-MAT',
    format_lookup_key: '10-mat-241',
    subject_label: 'Mathematics Basic',
    content_hash: 'md5:235394d69da3ee2b1d786e13b31f0e01',
    snapshot_source_row_count: 38,
    snapshot_json_type: 'object',
    status: 'DRAFT',
    approved_at: null,
    approved_by: null,
    retired_at: null,
    created_by: 'import-bot@mytst.cloud',
    created_at: '2026-10-24T09:14:00.000Z',
    immutable_snapshot_review: '*_IMMUTABLE_SNAPSHOT_MATCHES_EXPECTED_CONTEXT',
    approval_review_status: 'READY_FOR_INDEPENDENT_APPROVER_REVIEW_NOT_AUTO_APPROVAL',
  },
];

const PERSONAS = {
  approver: { user_id: 'reviewer@mytst.cloud', display_name: 'Independent reviewer', roles: ['blueprint_approver'], can_approve_blueprint_revisions: true },
  creator: { user_id: 'import-bot@mytst.cloud', display_name: 'Import pipeline', roles: ['importer'], can_approve_blueprint_revisions: false },
  viewer: { user_id: 'analyst@mytst.cloud', display_name: 'Read-only analyst', roles: ['viewer'], can_approve_blueprint_revisions: false },
};

const audit = [];

function snapshotFor(revision) {
  // The mock mirrors the records it is asked to serve; it invents no rows.
  return MOCK_SNAPSHOTS[revision.revision_id] ?? { format: 'missing', effective_target_marks: null, source_rows: [] };
}
let MOCK_SNAPSHOTS = {};

/** Local test tool: allow any origin so the UI on :5173 can reach :5180. */
function cors(res) {
  res.setHeader('access-control-allow-origin', '*');
  res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
  res.setHeader('access-control-allow-headers', 'content-type, accept');
}

function json(res, status, body) {
  cors(res);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function persona(req) {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  return PERSONAS[url.searchParams.get('as')] ?? PERSONAS.approver;
}

function view(revision) {
  return { ...revision, blueprint_snapshot: snapshotFor(revision), hash_canonicalisation: null };
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const path = url.pathname.replace(/\/+$/, '');
  const me = persona(req);

  if (req.method === 'OPTIONS') {
    cors(res);
    res.writeHead(204).end();
    return;
  }

  if (path.endsWith('/session') && req.method === 'GET') return json(res, 200, me);

  if (path.endsWith('/revisions') && req.method === 'GET') {
    return json(res, 200, { revisions: REVISIONS.map(view) });
  }

  const approve = path.match(/\/revisions\/(\d+)\/approve$/);
  const one = path.match(/\/revisions\/(\d+)$/);
  if (one && req.method === 'GET') {
    const r = REVISIONS.find((x) => x.revision_id === Number(one[1]));
    return r ? json(res, 200, { revision: view(r) }) : json(res, 404, { error: { code: 'NOT_FOUND' } });
  }

  if (approve && req.method === 'POST') {
    const id = Number(approve[1]);
    const revision = REVISIONS.find((x) => x.revision_id === id);
    if (!revision) return json(res, 404, { error: { code: 'NOT_FOUND', message: 'No such revision.' } });
    const body = await readJson(req);
    const fail = (code, message, status = 409) => {
      audit.push({ at: new Date().toISOString(), revision_id: id, actor: me.user_id, outcome: code });
      return json(res, status, { error: { code, message } });
    };
    // 1 · authorised independent approver
    if (!me.can_approve_blueprint_revisions) {
      return fail('NOT_AUTHORISED', 'This account is not an authorised approver.', 403);
    }
    // 2 · separation of duties
    if (revision.created_by && revision.created_by === me.user_id) {
      return fail('SELF_APPROVAL', 'The uploader of a revision cannot approve it.', 403);
    }
    // 3 · the requested revision, not a parent blueprint
    if (body.expected_row_count == null) return fail('BAD_REQUEST', 'Missing expected_row_count.', 400);
    // 4 · current state
    if (revision.retired_at) return fail('RETIRED', 'Revision is retired.');
    if (revision.status !== 'DRAFT') return fail('NOT_DRAFT', `Revision is ${revision.status}.`);
    // 5 · optimistic concurrency on the immutable hash
    if (body.expected_content_hash !== revision.content_hash) {
      return fail('STALE_HASH', 'The content hash changed since the review was opened.');
    }
    // 6 · context equality
    if (
      body.academic_subject_key !== revision.academic_subject_key ||
      body.bank_subject_code !== revision.bank_subject_code ||
      body.board !== revision.board ||
      Number(body.class) !== revision.class ||
      body.academic_session !== revision.academic_session
    ) {
      return fail('CONTEXT_MISMATCH', 'The submitted context does not match the stored revision.');
    }
    // 7 · frozen snapshot shape
    const snap = snapshotFor(revision);
    const rows = Array.isArray(snap.source_rows) ? snap.source_rows : [];
    if (rows.length === 0) return fail('SNAPSHOT_MISSING', 'No frozen snapshot rows.');
    if (rows.length !== revision.snapshot_source_row_count) {
      return fail('ROW_COUNT_MISMATCH', `Snapshot holds ${rows.length} rows, expected ${revision.snapshot_source_row_count}.`);
    }
    if (body.expected_row_count !== rows.length) {
      return fail('ROW_COUNT_MISMATCH', 'The reviewer saw a different row count.');
    }
    // 8 · no duplicate complete-parent Internal_Choice_ID
    const seen = new Map();
    for (const row of rows) {
      const cid = String(row.internal_choice_id ?? '').trim().toLowerCase();
      if (!cid) continue;
      seen.set(cid, (seen.get(cid) ?? 0) + 1);
    }
    const dup = [...seen.entries()].filter(([, n]) => n > 1).map(([k]) => k);
    if (dup.length) return fail('DUPLICATE_CHOICE_ID', `Duplicate complete-parent ids: ${dup.join(', ')}`);

    // 9 · exactly DRAFT → APPROVED, recorded by the service
    revision.status = 'APPROVED';
    revision.approved_at = new Date().toISOString();
    revision.approved_by = me.user_id;
    const audit_id = `audit-${audit.length + 1}`;
    audit.push({ at: revision.approved_at, revision_id: id, actor: me.user_id, outcome: 'APPROVED', audit_id, note: body.note ?? null });
    return json(res, 200, {
      approved: true,
      revision: view(revision),
      audit_id,
      approved_at: revision.approved_at,
      approved_by: revision.approved_by,
    });
  }

  if (path.endsWith('/audit') && req.method === 'GET') return json(res, 200, { audit });

  // Test-only drift simulator: change the stored immutable hash of a revision so
  // a reviewer's open dialog becomes stale. Used to prove optimistic concurrency.
  const tamper = path.match(/\/__tamper\/(\d+)$/);
  if (tamper && req.method === 'POST') {
    const r = REVISIONS.find((x) => x.revision_id === Number(tamper[1]));
    if (!r) return json(res, 404, { error: { code: 'NOT_FOUND' } });
    r.content_hash = `md5:${String(Date.now()).padStart(32, '7')}`;
    return json(res, 200, { tampered: r.revision_id, content_hash: r.content_hash });
  }

  json(res, 404, { error: { code: 'NOT_FOUND', message: `${req.method} ${path}` } });
});

function readJson(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        resolve({});
      }
    });
  });
}

// Load the real captured snapshots so the mock serves the same 38 authored rows.
import { readFile } from 'node:fs/promises';
try {
  const capture = null;
  void capture;
} catch {
  /* ignore */
}
try {
  const raw = await readFile(new URL('../public/snapshot/blueprint.json', import.meta.url), 'utf8');
  const blueprints = JSON.parse(raw)?.data?.blueprints ?? [];
  const byId = new Map(blueprints.map((b) => [b.blueprint_id, b]));
  for (const rev of REVISIONS) {
    const bp = byId.get(rev.blueprint_id);
    if (!bp) continue;
    const matrix = typeof bp.matrix === 'string' ? JSON.parse(bp.matrix) : bp.matrix;
    MOCK_SNAPSHOTS[rev.revision_id] = {
      format: matrix.format,
      effective_target_marks: matrix.effective_target_marks ?? null,
      internal_choice_groups: matrix.internal_choice_groups ?? [],
      source_rows: matrix.source_rows ?? [],
    };
  }
} catch (err) {
  console.error('[mock] could not load captured snapshots:', err.message);
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Mock approval service on http://localhost:${PORT}/api/blueprint-revisions`);
  console.log(`  revisions: ${REVISIONS.map((r) => `${r.revision_id}/${r.revision_label}`).join(', ')}`);
  console.log('  personas : ?as=approver | ?as=creator | ?as=viewer');
  console.log('  state    : in-memory only — nothing is written to any database');
});
