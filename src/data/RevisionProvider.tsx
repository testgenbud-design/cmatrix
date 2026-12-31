import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useData } from '../data/DataProvider';
import { computeReadiness, type BankCoverageVerdict } from '../lib/readiness';
import {
  checkDuplicateChoiceIds,
  filterRevisions,
  sortRevisions,
  summariseReadiness,
  scalar,
  EMPTY_FILTERS,
  type BlueprintRevision,
  type ReadinessRow,
  type ReadinessSummary,
  type RevisionFilters,
} from '../lib/revision';
import {
  approveRevision,
  ApprovalServiceError,
  getRevisionServiceBase,
  loadRevisions,
  setRevisionServiceBase,
  type ApproveResult,
  type SessionInfo,
} from '../lib/revisionService';
import { REVISION_FIXTURE, REVISION_FIXTURE_AT } from '../generated/revisionFixture';

export type Source = 'service' | 'fixture' | 'loading';

export type ApprovalLogEntry = {
  at: string;
  revision_id: number;
  revision_label: string;
  academic_subject_key: string;
  outcome: 'approved' | 'rejected_by_service' | 'blocked_locally';
  code: string | null;
  message: string;
};

interface RevisionContextValue {
  source: Source;
  /** Why the service is not in use, when it is not. */
  serviceReason: string | null;
  serviceBase: string;
  session: SessionInfo | null;
  revisions: BlueprintRevision[];
  filtered: BlueprintRevision[];
  filters: RevisionFilters;
  setFilters: (patch: Partial<RevisionFilters>) => void;
  resetFilters: () => void;
  selected: BlueprintRevision | null;
  select: (revisionId: number | null) => void;
  readiness: ReadinessSummary | null;
  readinessRows: ReadinessRow[];
  readinessVerdict: BankCoverageVerdict | null;
  readinessFor: (r: BlueprintRevision) => ReadinessSummary | null;
  duplicateChoice: (r: BlueprintRevision) => ReturnType<typeof checkDuplicateChoiceIds>;
  reload: () => Promise<void>;
  setServiceBase: (url: string | null) => Promise<void>;
  approve: (args: { expected_content_hash: string; note?: string }) => Promise<ApproveResult>;
  log: ApprovalLogEntry[];
  busy: boolean;
  lastError: { code: string; message: string } | null;
}

const RevisionContext = createContext<RevisionContextValue | null>(null);

const ALLOWED_ROLES = ['blueprint_approver', 'independent_approver', 'quality_approver'];
const FIXTURE_SESSION: SessionInfo = {
  user_id: 'fixture-reviewer',
  display_name: 'Review fixture — no account',
  roles: ['fixture'],
  can_approve_blueprint_revisions: false,
};

function asRevisions(): BlueprintRevision[] {
  return (REVISION_FIXTURE as unknown as Array<Record<string, unknown>>).map((r) => ({
    ...(r as unknown as BlueprintRevision),
    // The fixture is immutable; a deep copy keeps React state independent of it.
    blueprint_snapshot: JSON.parse(JSON.stringify((r as { blueprint_snapshot: unknown }).blueprint_snapshot)),
  }));
}

export function RevisionProvider({ children }: { children: ReactNode }) {
  const { bank, bankIndex } = useData();
  const [source, setSource] = useState<Source>('loading');
  const [serviceReason, setServiceReason] = useState<string | null>(null);
  const [serviceBase, setServiceBaseState] = useState<string>(() => getRevisionServiceBase());
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [revisions, setRevisions] = useState<BlueprintRevision[]>([]);
  const [filters, setFiltersState] = useState<RevisionFilters>(EMPTY_FILTERS);
  // The two-argument useState initialiser keeps this the FIRST revision id in the
  // fixture instead of React treating the number as a lazy initialiser.
  const [selectedId, setSelectedId] = useState<number | null>(() => null);
  const [busy, setBusy] = useState(false);
  const [lastError, setLastError] = useState<{ code: string; message: string } | null>(null);
  const [log, setLog] = useState<ApprovalLogEntry[]>([]);
  const loaded = useRef(false);

  const reload = useCallback(async () => {
    setBusy(true);
    const state = await loadRevisions(getRevisionServiceBase());
    if (state.kind === 'ok') {
      setSource('service');
      setServiceReason(null);
      setSession(state.session);
      setRevisions(state.revisions);
    } else {
      // Read-only fallback: the verified review fixture, plainly labelled.
      setSource('fixture');
      setServiceReason(state.reason);
      setSession(FIXTURE_SESSION);
      setRevisions(asRevisions());
    }
    setBusy(false);
  }, []);

  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    void reload();
  }, [reload]);

  const setServiceBase = useCallback(
    async (url: string | null) => {
      setRevisionServiceBase(url);
      setServiceBaseState(getRevisionServiceBase());
      await reload();
    },
    [reload],
  );

  const setFilters = useCallback((patch: Partial<RevisionFilters>) => {
    setFiltersState((f) => ({ ...f, ...patch }));
  }, []);
  const resetFilters = useCallback(() => setFiltersState(EMPTY_FILTERS), []);

  const filtered = useMemo(() => sortRevisions(filterRevisions(revisions, filters)), [revisions, filters]);

  const selected = useMemo(
    () => revisions.find((r) => r.revision_id === selectedId) ?? null,
    [revisions, selectedId],
  );

  const select = useCallback((revisionId: number | null) => setSelectedId(revisionId), []);

  /** Bank chapters actually present in the index (scalar, case-insensitive). */
  const bankChapters = useMemo(() => {
    const set = new Set<string>();
    for (const r of bank.subtopics) if (r.chapter_code) set.add(scalar(r.chapter_code));
    return set;
  }, [bank.subtopics]);

  /**
   * Complete-parent internal_choice_ids the bank knows about.
   *
   * The `subtopics` view carries no internal_choice_id column, so this is only
   * populated when the deployed view exposes one. It is never inferred from
   * sample question ids.
   */
  const choiceIdsInBank = useMemo(() => {
    const set = new Set<string>();
    for (const raw of bank.subtopics as unknown as Array<Record<string, unknown>>) {
      const id = scalar(raw.internal_choice_id as string | undefined);
      if (id) set.add(id);
    }
    return set;
  }, [bank.subtopics]);

  const readiness = useMemo(() => {
    if (!selected) return null;
    return computeReadiness({
      snapshot: selected.blueprint_snapshot,
      bank: bank.subtopics.length ? bankIndex : null,
      bankChapters,
      choiceIdsInBank,
    });
  }, [selected, bank.subtopics.length, bankIndex, bankChapters, choiceIdsInBank]);

  /** Readiness for any revision in the list (used by the coverage chip). */
  const readinessFor = useCallback(
    (r: BlueprintRevision): ReadinessSummary | null => {
      if (!bank.subtopics.length) return null;
      const res = computeReadiness({
        snapshot: r.blueprint_snapshot,
        bank: bankIndex,
        bankChapters,
        choiceIdsInBank,
      });
      return summariseReadiness(res.rows);
    },
    [bank.subtopics.length, bankIndex, bankChapters, choiceIdsInBank],
  );

  const duplicateChoice = useCallback((r: BlueprintRevision) => checkDuplicateChoiceIds(r.blueprint_snapshot?.source_rows ?? []), []);

  const approve = useCallback(
    async (args: { expected_content_hash: string; note?: string }): Promise<ApproveResult> => {
      if (!selected) throw new ApprovalServiceError('NO_REVISION', 'No revision selected.');
      if (source !== 'service') {
        const message = 'Approval service unavailable — no direct database update is permitted.';
        setLog((l) => [
          { at: new Date().toISOString(), revision_id: selected.revision_id, revision_label: selected.revision_label, academic_subject_key: selected.academic_subject_key, outcome: 'blocked_locally', code: 'SERVICE_UNAVAILABLE', message },
          ...l,
        ]);
        throw new ApprovalServiceError('SERVICE_UNAVAILABLE', message);
      }
      setBusy(true);
      setLastError(null);
      try {
        const result = await approveRevision({
          revision: selected,
          expected_content_hash: args.expected_content_hash,
          expected_status: 'DRAFT',
          expected_row_count: selected.blueprint_snapshot.source_rows.length,
          note: args.note,
        });
        setLog((l) => [
          {
            at: result.approved_at || new Date().toISOString(),
            revision_id: selected.revision_id,
            revision_label: selected.revision_label,
            academic_subject_key: selected.academic_subject_key,
            outcome: 'approved',
            code: null,
            message: `approved by ${result.approved_by}`,
          },
          ...l,
        ]);
        // Refresh from the service so the UI shows what the database recorded,
        // never an optimistic local guess.
        await reload();
        setSelectedId(selected.revision_id);
        return result;
      } catch (err) {
        const code = err instanceof ApprovalServiceError ? err.code : 'UNKNOWN';
        const message = err instanceof Error ? err.message : String(err);
        setLastError({ code, message });
        setLog((l) => [
          { at: new Date().toISOString(), revision_id: selected.revision_id, revision_label: selected.revision_label, academic_subject_key: selected.academic_subject_key, outcome: 'rejected_by_service', code, message },
          ...l,
        ]);
        throw err;
      } finally {
        setBusy(false);
      }
    },
    [selected, source, reload],
  );

  const value: RevisionContextValue = {
    source,
    serviceReason,
    serviceBase,
    session,
    revisions,
    filtered,
    filters,
    setFilters,
    resetFilters,
    selected,
    select,
    readiness: readiness?.summary ?? null,
    readinessRows: readiness?.rows ?? [],
    readinessVerdict: readiness?.verdict ?? null,
    readinessFor,
    duplicateChoice,
    reload,
    setServiceBase,
    approve,
    log,
    busy,
    lastError,
  };

  return <RevisionContext.Provider value={value}>{children}</RevisionContext.Provider>;
}

export function useRevisions(): RevisionContextValue {
  const ctx = useContext(RevisionContext);
  if (!ctx) throw new Error('useRevisions must be used inside RevisionProvider');
  return ctx;
}

export function isAuthorisedApprover(session: SessionInfo | null): boolean {
  if (!session) return false;
  if (session.can_approve_blueprint_revisions === true) return true;
  return session.roles.some((r) => ALLOWED_ROLES.includes(r));
}
