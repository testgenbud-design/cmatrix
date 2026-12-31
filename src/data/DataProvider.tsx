/**
 * Data provider: one place that fetches, normalizes, caches and derives.
 * Views are loaded independently so a failing view degrades one panel rather
 * than blanking the app, and each panel surfaces its own error.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  ActionRow,
  BankStatRow,
  CapacityRow,
  ClassRow,
  CognitiveRow,
  CognitiveSummary,
  GridRow,
  InventoryRow,
  InventorySummary,
  ReadinessRow,
  SlotbankRow,
  SubtopicConflict,
  StatusBreakdownRow,
  ChapterMasterRow,
  DataQualityApiRow,
  DuplicateApiRow,
  SubtopicRow,
  SummaryRow,
} from '../types';
import {
  ApiError,
  fetchView,
  getEndpoint,
  clearApiCache,
  resolveEndpoint,
  diagnoseTransport,
  getTransportVerdict,
  SAME_ORIGIN,
} from '../lib/api';
import type { TransportVerdict } from '../lib/api';
import { buildSubtopicInventory, type SubtopicInventory } from '../lib/subtopics';
import { buildGapRegister, type GapRecord, type GapSummary } from '../lib/gaps';
import { reconcileChapters, type MasterReconciliation, type ChapterIdentity } from '../lib/chapterMaster';
import {
  defectTotals,
  defectTotalsBySubject,
  duplicateSummary,
  statusVocabulary,
  statusesForChapter,
  structuralSummary,
  defectsForChapter,
  DEFECT_KINDS,
  type StatusVocabulary,
  type DuplicateSummary,
  type StructuralSummary,
  type SubjectDefects,
  type DefectTotals,
} from '../lib/dataQuality';
import {
  buildEligibility,
  eligibilityFlags,
  eligibilityTotals as totalsOf,
  needsReviewCrossCheck,
  type EligibilityFlag,
  type EligibilityRow,
  type EligibilityTotals,
} from '../lib/eligibility';
import {
  scopeCoverage,
  detectGaps,
  summariseScope,
  type ChapterCoverage,
  type CoverageGap,
  type MetadataCell,
  type PairPresenceRow,
} from '../lib/dimensions';
import { DEFAULT_TARGETS, loadTargets, saveTargets, type CoverageTargetConfig } from '../lib/targets';
import { loadSnapshotView, loadManifest, hasEmbeddedSnapshot, type SnapshotManifest } from '../lib/snapshot';
import type { ApiEnvelope } from '../types';
import { num, parseBlueprints, readCollection, readObject, normalizeViewEnvelope } from '../lib/normalize';
import type { ParsedBlueprint } from '../lib/normalize';
import {
  analyseBlueprint,
  buildBankIndex,
  buildInventoryLookup,
  computeCoverage,
  type BackendValidation,
  type BankIndex,
  type BlueprintReport,
  type CoverageResult,
  type InventoryLookup,
} from '../lib/coverage';
export type LoadState = 'idle' | 'loading' | 'ready' | 'error';
export interface ViewState<T> {
  status: LoadState;
  data: T | null;
  error: string | null;
  errorKind?: string;
  loadedAt?: string;
  rows?: number;
  declared?: number | null;
  truncated?: boolean;
}
export interface BankData {
  summary: SummaryRow[];
  classes: ClassRow[];
  bankstats: BankStatRow[];
  subtopics: SubtopicRow[];
  conflicts: SubtopicConflict[];
  inventory: InventoryRow[];
  inventorySummary: InventorySummary | null;
  readiness: ReadinessRow[];
  capacity: CapacityRow[];
  actions: ActionRow[];
  grid: GridRow[];
  cognitive: CognitiveRow[];
  cognitiveSummary: CognitiveSummary | null;
  slotbank: SlotbankRow[];
  /* Phase 1 inspection views */
  statusBreakdown: StatusBreakdownRow[];
  chapterMaster: ChapterMasterRow[];
  dataQuality: DataQualityApiRow[];
  duplicates: DuplicateApiRow[];
}
export interface DatasetModel {
  coverage: ChapterCoverage[];
  byChapter: Map<string, ChapterCoverage>;
  gaps: CoverageGap[];
  summary: ReturnType<typeof summariseScope>;
  targets: CoverageTargetConfig;
  cells: MetadataCell[];
  /** Inputs to the engine, exposed so a preview can be recomputed with draft targets. */
  chapters: Array<{ chapter_code: string; subject_code: string | null; chapter: string | null }>;
  pairPresence: PairPresenceRow[];
  pairPresenceComplete: boolean;
  /** Phase 2: the canonical subtopic inventory — the primary inspection unit. */
  subtopics: SubtopicInventory;
  /** Per-chapter decomposition of why questions are ineligible. */
  eligibility: EligibilityRow[];
  /* ---- Phase 1: inspection, data quality, chapter master ---- */
  /** Chapter master reconciled against the bank (aliases, duplicates, true zero-question). */
  master: MasterReconciliation;
  masterByCode: Map<string, ChapterIdentity>;
  /** Live status vocabulary, discovered — never a hardcoded list. */
  statusVocab: StatusVocabulary;
  statusesFor: (chapterCode: string) => ReturnType<typeof statusesForChapter>;
  /** Defect totals overall and per subject. */
  defects: { total: number; defects: DefectTotals[] };
  defectsBySubject: SubjectDefects[];
  defectsFor: (chapterCode: string) => ReturnType<typeof defectsForChapter>;
  /** Duplicate candidate groups. */
  duplicates: DuplicateSummary;
  /** Ambiguous subtopic ids and other structural findings. */
  structural: StructuralSummary;
  /** Whether each new view actually answered (false = backend not patched / errored). */
  viewHealth: Record<string, { ok: boolean; rows: number; error: string | null }>;
  eligibilityTotals: EligibilityTotals;
  eligibilityFlags: EligibilityFlag[];
  needsReviewCrossCheck: ReturnType<typeof needsReviewCrossCheck>;
}

export interface DataContextValue {
  views: Record<string, ViewState<unknown>>;
  bank: BankData;
  blueprints: ParsedBlueprint[];
  reports: BlueprintReport[];
  coverage: CoverageResult | null;
  /** Phase 2: the consolidated gap register across all five categories. */
  gapRegister: { gaps: GapRecord[]; summary: GapSummary };
  inventoryLookup: InventoryLookup | null;
  eligibility: { usable_statuses: string[]; note: string } | null;
  /** The same bank index the coverage engine uses — reused, never rebuilt. */
  bankIndex: BankIndex | null;
  /** Classification coverage (difficulty / type / cognitive / pair / subtopic). */
  dataset: DatasetModel;
  targets: CoverageTargetConfig;
  setTargets: (cfg: CoverageTargetConfig) => void;
  generatedAt: string | null;
  bankLastUpdated: string | null;
  load: (opts?: { force?: boolean }) => Promise<void>;
  reloadView: (view: string) => Promise<void>;
  booting: boolean;
  fatal: { message: string; kind: string } | null;
  lastRefresh: string | null;
  /** 'live' = endpoint answered; 'snapshot' = fallback capture; 'mixed' = some views fell back */
  dataSource: 'live' | 'snapshot' | 'mixed' | 'none';
  snapshot: SnapshotManifest | null;
  retryLive: () => Promise<void>;
  /** True once the first full load attempt has settled (live or snapshot). */
  ready: boolean;
  /** Why the live calls failed, when they did: unreachable vs blocked by CORS. */
  transport: TransportVerdict | null;
}
const DataContext = createContext<DataContextValue | null>(null);
const VIEW_KEYS = [
  'summary',
  'classes',
  'bankstats',
  'subtopics',
  'inventory',
  'readiness',
  'capacity',
  'actions',
  'grid',
  'cognitive',
  'slotbank',
  'blueprint',
  // Phase 1 inspection views
  'status_breakdown',
  'chapters',
  'data_quality',
  'duplicates',
  // Phase 2: individual question retrieval. Probed, never required — an unpatched
  // backend leaves these 'ready' with zero rows, which the UI reports as unavailable.
  'questions',
  'question',
] as const;
type ViewKey = (typeof VIEW_KEYS)[number];
const initial = <T,>(): ViewState<T> => ({ status: 'idle', data: null, error: null });
export function DataProvider({ children }: { children: React.ReactNode }) {
  const [views, setViews] = useState<Record<string, ViewState<unknown>>>(() =>
    Object.fromEntries(VIEW_KEYS.map((k) => [k, initial()])),
  );
  const [blueprints, setBlueprints] = useState<ParsedBlueprint[]>([]);
  const [backendValidation, setBackendValidation] = useState<Map<string, BackendValidation>>(new Map());
  const [eligibility, setEligibility] = useState<{ usable_statuses: string[]; note: string } | null>(null);
  const [generatedAt, setGeneratedAt] = useState<string | null>(null);
  const [bankLastUpdated, setBankLastUpdated] = useState<string | null>(null);
  const [booting, setBooting] = useState(true);
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState<{ message: string; kind: string } | null>(null);
  const [lastRefresh, setLastRefresh] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<SnapshotManifest | null>(null);
  const [dataSource, setDataSource] = useState<'live' | 'snapshot' | 'mixed' | 'none'>('none');
  const [transport, setTransport] = useState<TransportVerdict | null>(null);
  const fallbackViews = useRef<Set<string>>(new Set());
  const probedProxy = useRef(false);
  const offlineMode = useRef(false);
  const transportProbed = useRef(false);
  const inFlight = useRef<Promise<void> | null>(null);
  const booted = useRef(false);
  const apply = useCallback(<T,>(key: ViewKey, patch: Partial<ViewState<T>>) => {
    setViews((v) => ({ ...v, [key]: { ...v[key], ...patch } as ViewState<unknown> }));
  }, []);
  /** Keep diagnostics and the blueprint explorer on the same envelope, including retries. */
  const applyEnvelope = useCallback((key: ViewKey, env: ApiEnvelope) => {
    const normalized = normalizeViewEnvelope(env, key);
    setViews((v) => ({
      ...v,
      [key]: {
        ...v[key],
        data: normalized.data,
        rows: normalized.rows,
        declared: normalized.declared,
        truncated: normalized.truncated,
      },
    }));
    if (key !== 'blueprint') return;
    const list = readCollection<Record<string, unknown>>(env, 'blueprints');
    setBlueprints(parseBlueprints(list));
    const coverageLayer = (env as unknown as { blueprint_coverage?: unknown[] }).blueprint_coverage;
    const validation = new Map<string, BackendValidation>();
    if (Array.isArray(coverageLayer)) {
      for (const item of coverageLayer) {
        const v = item as BackendValidation;
        if (v?.blueprint_id) validation.set(v.blueprint_id, v);
      }
    }
    setBackendValidation(validation);
  }, []);
  const loadOne = useCallback(
    async (key: ViewKey, force = false, allowSnapshot = true): Promise<ApiEnvelope | null> => {
      apply(key as ViewKey, { status: 'loading', error: null });
      try {
        if (offlineMode.current) throw new ApiError('network', 'Opened as a single file — no server to query');
        const env = await fetchView({ view: key === 'blueprint' ? 'blueprint' : key, noCache: force, timeoutMs: 60_000 });
        apply(key as ViewKey, { status: 'ready', error: null, loadedAt: new Date().toISOString() });
        applyEnvelope(key, env);
        fallbackViews.current.delete(key);
        setSiblings((prev) => {
          const rest: Record<string, unknown> = {};
          for (const [k, v] of Object.entries(env.data || {})) if (k !== key) rest[k] = v;
          return { ...prev, [key]: rest };
        });
        if (env.generated_at) setGeneratedAt(env.generated_at);
        if (env.freshness?.bank_last_updated) setBankLastUpdated(env.freshness.bank_last_updated);
        if (env.eligibility) setEligibility(env.eligibility);
        return env;
      } catch (err) {
        const e = err as ApiError;
        if (offlineMode.current) fallbackViews.current.add(key);
        // Identify the failure once, before it repeats: a missing CORS header and
        // a dead host are indistinguishable inside fetch(), and the answer decides
        // whether the remaining views should even try.
        if (!offlineMode.current && !transportProbed.current) {
          transportProbed.current = true;
          const verdict = await diagnoseTransport();
          setTransport(verdict);
        }
        if (allowSnapshot) {
          // Same-origin deployments can self-heal: if the configured endpoint is
          // unreachable but this origin proxies the webhook, use the proxy.
          if (!probedProxy.current && !offlineMode.current) {
            probedProxy.current = true;
            const resolved = await resolveEndpoint();
            if (resolved === SAME_ORIGIN) {
              const retry = await fetchView({ view: key === 'blueprint' ? 'blueprint' : key, noCache: true, timeoutMs: 60_000 }).catch(() => null);
              if (retry) {
                apply(key as ViewKey, { status: 'ready', error: null, loadedAt: new Date().toISOString() });
                applyEnvelope(key, retry);
                if (retry.generated_at) setGeneratedAt(retry.generated_at);
                if (retry.eligibility) setEligibility(retry.eligibility);
                setSiblings((prev) => {
                  const rest: Record<string, unknown> = {};
                  for (const [k, v] of Object.entries(retry.data || {})) if (k !== key) rest[k] = v;
                  return { ...prev, [key]: rest };
                });
                return retry;
              }
            }
          }
          const snap = await loadSnapshotView(key);
          if (snap) {
            fallbackViews.current.add(key);
            const manifest = await loadManifest();
            if (manifest) setSnapshot(manifest);
            apply(key as ViewKey, {
              status: 'ready',
              error: `${e.message} — showing the captured snapshot for this view`,
              errorKind: e.kind,
              loadedAt: new Date().toISOString(),
            });
            applyEnvelope(key, snap);
            setSiblings((prev) => {
              const rest: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(snap.data || {})) if (k !== key) rest[k] = v;
              return { ...prev, [key]: rest };
            });
            if (snap.generated_at) setGeneratedAt(snap.generated_at);
            if (snap.eligibility) setEligibility(snap.eligibility);
            return snap;
          }
        }
        apply(key as ViewKey, { status: 'error', error: e.message ?? String(err), errorKind: e.kind });
        return null;
      }
    },
    [apply, applyEnvelope],
  );
  const performLoad = useCallback(
    async (opts: { force?: boolean } = {}) => {
      setBooting(true);
      setFatal(null);
      // Decide the transport before the first call: a same-origin proxy is
      // strictly better than a direct cross-origin call, which the n8n webhook
      // refuses because it sends no CORS header.
      // A single-file build opened from file:// has no server and no proxy:
      // go straight to the embedded capture instead of failing every fetch.
      const offlineFile = window.location.protocol === 'file:';
      if (offlineFile && (await hasEmbeddedSnapshot())) {
        offlineMode.current = true;
      } else {
        await resolveEndpoint().catch(() => getEndpoint());
      }
      try {
        // Blueprints first — they are the smallest payload and drive three screens.
        const bpEnv = await loadOne('blueprint', opts.force);
        if (bpEnv) {
          const list = readCollection<Record<string, unknown>>(bpEnv, 'blueprints');
          setBlueprints(parseBlueprints(list));
          const coverageLayer = (bpEnv as unknown as { blueprint_coverage?: unknown[] }).blueprint_coverage;
          if (Array.isArray(coverageLayer)) {
            const m = new Map<string, BackendValidation>();
            for (const item of coverageLayer) {
              const v = item as BackendValidation;
              if (v?.blueprint_id) m.set(v.blueprint_id, v);
            }
            setBackendValidation(m);
          }
        } else {
          // A blueprint failure is fatal for the blueprint/gap screens but not
          // for the bank screens; surface it without inventing data.
          setFatal({ message: (views.blueprint?.error as string) ?? 'Could not load blueprints', kind: 'blueprint' });
        }
        // The heavy views load in parallel; individual failures stay local.
        // Phase 1 views load in the same pass; each degrades on its own if the backend
        // has not been patched, so one missing view never blanks the app.
        const keys: ViewKey[] = [
          'summary', 'classes', 'bankstats', 'subtopics', 'inventory', 'readiness', 'capacity',
          'actions', 'grid', 'cognitive', 'slotbank',
          'status_breakdown', 'chapters', 'data_quality', 'duplicates',
          /*
           * `questions` is probed with no filters so per-question retrieval availability is known
           * from the first load. `question` is deliberately NOT probed here: it requires a `qid`
           * and the backend answers an unparameterised call with an empty 200 body, which this
           * provider would report as a failed view ("1 view failed: question") even though the
           * endpoint works correctly when given an id. Capability for it is established by
           * `probeCapabilities()` in lib/questions.ts, which supplies a real id and measures the
           * answer — see caps.qid.
           */
          'questions',
        ];
        await Promise.all(
          keys.map(async (k) => {
            const env = await loadOne(k, opts.force);
            if (!env) return;
            const normalized = normalizeViewEnvelope(env, k);
            setViews((v) => ({
              ...v,
              [k]: { ...v[k], rows: normalized.rows, declared: normalized.declared, truncated: normalized.truncated, data: normalized.data },
            }));
          }),
        );
        setLastRefresh(new Date().toISOString());
        /**
         * `dataSource` decides whether records can be queried at all, so it must not be dragged
         * down by ONE broken view. Measured 2026-11-07: `duplicates` (and `meta`/`health`)
         * return 500 "Workflow execution failed" on the live workflow. That is a defect in a
         * single view — it must not label the whole app "snapshot", which would wrongly tell the
         * Question Explorer there is no live backend. Live means: the endpoint answered for the
         * scope views. A view that fails on its own is surfaced by that view's own screen.
         */
        const fell = fallbackViews.current.size;
        const critical: ViewKey[] = ['summary', 'subtopics', 'inventory'];
        const criticalFell = critical.filter((k) => fallbackViews.current.has(k)).length;
        setDataSource(criticalFell === 0 ? 'live' : criticalFell === critical.length ? 'snapshot' : 'mixed');
        if (fell === 0) setTransport(null);
        else setTransport(getTransportVerdict());
        setReady(true);
      } finally {
        setBooting(false);
      }
    },
    [loadOne, views.blueprint?.error],
  );

  // A forced refresh must not be dropped because the first paint is still loading. Queue it behind
  // the active request and return a promise that settles only after the forced load has finished.
  const load = useCallback(
    (opts: { force?: boolean } = {}): Promise<void> => {
      const start = (previous: Promise<void> | null) => {
        const run = (previous ? previous.catch(() => undefined) : Promise.resolve()).then(() => performLoad(opts));
        const tracked: Promise<void> = run.finally(() => {
          if (inFlight.current === tracked) inFlight.current = null;
        });
        inFlight.current = tracked;
        return tracked;
      };
      if (inFlight.current) return opts.force ? start(inFlight.current) : inFlight.current;
      return start(null);
    },
    [performLoad],
  );

  const retryLive = useCallback(async () => {
    fallbackViews.current.clear();
    transportProbed.current = false;
    setTransport(null);
    clearApiCache();
    await load({ force: true });
  }, [load]);
  const reloadView = useCallback(
    async (view: string) => {
      await loadOne(view as ViewKey, true);
    },
    [loadOne],
  );
  useEffect(() => {
    if (booted.current) return;
    booted.current = true;
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /**
   * Some views put a second object beside the row array
   * (`subtopic_conflicts`, `inventory_summary`, `cognitive_summary`). The row
   * array alone loses them, so the rest of `data` is kept per view.
   */
  const [siblings, setSiblings] = useState<Record<string, Record<string, unknown>>>({});
  useEffect(() => {
    const inv = views.inventory?.data as unknown;
    const cog = views.cognitive?.data as unknown;
    void inv;
    void cog;
  }, [views.inventory?.data, views.cognitive?.data]);
  const aux = useMemo(
    () => ({
      inventorySummary: readObject<InventorySummary>({ data: siblings.inventory ?? {} }, 'inventory_summary') ?? null,
      cognitiveSummary: readObject<CognitiveSummary>({ data: siblings.cognitive ?? {} }, 'cognitive_summary') ?? null,
    }),
    [siblings],
  );
  const bank = useMemo<BankData>(() => {
    const viewData = <T,>(k: ViewKey): T[] => {
      const raw = views[k]?.data;
      return Array.isArray(raw) ? (raw as T[]) : [];
    };
    const cognitiveEnvSummary = views.cognitive?.data as unknown;
    void cognitiveEnvSummary;
    return {
      summary: viewData<SummaryRow>('summary'),
      classes: viewData<ClassRow>('classes'),
      bankstats: viewData<BankStatRow>('bankstats'),
      subtopics: viewData<SubtopicRow>('subtopics'),
      conflicts: (() => {
        const raw = siblings.subtopics?.subtopic_conflicts;
        return Array.isArray(raw) ? (raw as SubtopicConflict[]) : [];
      })(),
      inventory: viewData<InventoryRow>('inventory'),
      inventorySummary: null,
      readiness: viewData<ReadinessRow>('readiness'),
      capacity: viewData<CapacityRow>('capacity'),
      actions: viewData<ActionRow>('actions'),
      grid: viewData<GridRow>('grid'),
      cognitive: viewData<CognitiveRow>('cognitive'),
      cognitiveSummary: null,
      slotbank: viewData<SlotbankRow>('slotbank'),
      statusBreakdown: viewData<StatusBreakdownRow>('status_breakdown'),
      chapterMaster: viewData<ChapterMasterRow>('chapters'),
      dataQuality: viewData<DataQualityApiRow>('data_quality'),
      duplicates: viewData<DuplicateApiRow>('duplicates'),
    };
  }, [views, siblings]);
  // Sub-objects that live beside the row arrays (readObject, not readCollection).
  const bankData = useMemo<BankData>(() => ({ ...bank, ...aux }), [bank, aux]);
  const bankIndex = useMemo(() => buildBankIndex(bankData.subtopics, bankData.conflicts), [bankData.subtopics, bankData.conflicts]);

  /* ---- dataset coverage (all statuses) ---------------------------- */
  const [targets, setTargetsState] = useState<CoverageTargetConfig>(() => (typeof window === 'undefined' ? DEFAULT_TARGETS : loadTargets()));
  const setTargets = useCallback((cfg: CoverageTargetConfig) => {
    setTargetsState(cfg);
    saveTargets(cfg);
  }, []);

  /**
   * The canonical chapter universe. `summary` is the chapter master seen through
   * the bank, so it carries chapters whose question count is zero — those must
   * stay visible, which is why coverage is never derived from question rows.
   */
  const chapterUniverse = useMemo(() => {
    // `summary` is keyed by (chapter_code, chapter name): the same code can appear on
    // several rows (17 codes do, e.g. 12-CHEM-04 twice and 12-ENG-07 five times). First-wins
    // silently dropped those rows, so totals are summed per code and the first non-empty
    // label is kept. The code-level merge itself is reported by `master.name_collisions`.
    const m = new Map<string, { chapter_code: string; subject_code: string | null; chapter: string | null }>();
    for (const r of bankData.summary) {
      if (!r.chapter_code) continue;
      const cur = m.get(r.chapter_code);
      if (!cur) {
        m.set(r.chapter_code, { chapter_code: r.chapter_code, subject_code: r.subject_code ?? null, chapter: r.chapter ?? null });
      } else if (!cur.chapter && r.chapter) {
        cur.chapter = r.chapter;
      }
    }
    // A chapter that appears only in the metadata grid still has to be listed.
    for (const c of bankData.subtopics) {
      if (!c.chapter_code || m.has(c.chapter_code)) continue;
      m.set(c.chapter_code, { chapter_code: c.chapter_code, subject_code: c.subject_code ?? null, chapter: c.chapter ?? null });
    }
    return [...m.values()].sort((a, b) => a.chapter_code.localeCompare(b.chapter_code));
  }, [bankData.summary, bankData.subtopics]);

  const metadataCells = useMemo<MetadataCell[]>(
    () =>
      bankData.subtopics.map((r) => ({
        chapter_code: r.chapter_code,
        subject_code: r.subject_code ?? null,
        chapter: r.chapter ?? null,
        question_type: r.question_type ?? null,
        marks: num(r.marks),
        difficulty: r.difficulty ?? null,
        cognitive: r.cognitive ?? null,
        subtopic_id: r.subtopic_id ?? null,
        raw_rows: num(r.raw_rows),
        eligible: num(r.eligible),
        excluded_rows: num(r.excluded_rows),
      })),
    [bankData.subtopics],
  );

  /**
   * type × cognitive presence.
   *
   * The subtopics view does not cross question type with cognitive level, so the
   * count inside a type × cognitive cell cannot be derived from it. The `cognitive`
   * view is a per-question_type × cognitive × chapter list, which proves presence —
   * and that is all it is used for. It is sampled (`snapshot_truncated`), so absence
   * is never asserted from it: `pairPresenceComplete` stays false and an unobserved
   * cell reads "unknown", not 0.
   */
  const pairPresence = useMemo(() => {
    const rows: PairPresenceRow[] = [];
    for (const r of bankData.cognitive) {
      if (!r.chapter_code || !r.question_type || !r.cognitive) continue;
      if (!(Number(r.eligible ?? r.versions ?? 0) > 0)) continue;
      rows.push({ chapter_code: r.chapter_code, question_type: r.question_type, cognitive: r.cognitive, present: true });
    }
    const trunc = views.cognitive?.truncated ?? null;
    return { rows, complete: trunc ? false : rows.length > 0 };
  }, [bankData.cognitive, views.cognitive?.truncated]);

  /**
   * Why questions are ineligible, per chapter. `summary` splits total / valid / usable,
   * which is exactly the eligibility rule's two halves — see lib/eligibility.ts.
   */
  const eligibilityByChapter = useMemo(() => buildEligibility(bankData.summary), [bankData.summary]);
  const totalEligibility = useMemo(() => totalsOf(eligibilityByChapter), [eligibilityByChapter]);
  const flags = useMemo(() => eligibilityFlags(bankData.bankstats), [bankData.bankstats]);
  const crossCheck = useMemo(
    () => needsReviewCrossCheck(eligibilityByChapter, bankData.bankstats),
    [eligibilityByChapter, bankData.bankstats],
  );

  /**
   * Chapter master reconciliation. Runs against the live `chapters` view; when that view
   * is unavailable the bank itself is used and the UI says the master is unverified.
   */
  const master = useMemo<MasterReconciliation>(() => {
    // Every summary row is passed through, including rows that share a chapter_code.
    // Deduping here would hide the 17 codes the bank reuses across several chapters and
    // silently drop their question counts, which is exactly what must not happen.
    const bankRefs = bankData.summary
      .filter((r) => r.chapter_code)
      .map((r) => ({
        chapter_code: r.chapter_code,
        chapter: r.chapter ?? null,
        total: r.total ?? 0,
      }));
    return reconcileChapters(
      bankData.chapterMaster.map((m) => ({
        chapter_id: m.chapter_id ?? null,
        chapter_code: m.chapter_code,
        chapter_name: m.chapter_name ?? null,
        subject_id: m.subject_id ?? null,
      })),
      bankRefs,
    );
  }, [bankData.chapterMaster, bankData.summary]);
  const masterByCode = useMemo(() => new Map(master.chapters.map((c) => [c.chapter_code, c])), [master]);

  /**
   * Subtopic inventory. Every counter is a sum of the exact joint rows in the
   * `subtopics` payload, so a subtopic distribution always adds back to its node total.
   * Zero-count subtopics are kept: a node the payload reports with 0 rows is a real gap.
   */
  const subtopicInventory = useMemo(
    () =>
      buildSubtopicInventory(
        bankData.subtopics.map((r) => ({
          board: r.board ?? null,
          class: r.class ?? null,
          subject_code: r.subject_code ?? null,
          chapter_code: r.chapter_code,
          chapter: r.chapter ?? null,
          topic: r.topic ?? null,
          subtopic: r.subtopic ?? null,
          subtopic_id: r.subtopic_id ?? null,
          question_type: r.question_type ?? null,
          marks: r.marks ?? null,
          difficulty: r.difficulty ?? null,
          cognitive: r.cognitive ?? null,
          eligible: r.eligible ?? null,
          raw_rows: r.raw_rows ?? null,
          excluded_rows: r.excluded_rows ?? null,
        })),
      ),
    [bankData.subtopics],
  );

  const statusVocab = useMemo(() => statusVocabulary(bankData.statusBreakdown), [bankData.statusBreakdown]);
  const statusRowsByChapter = useMemo(() => {
    const m = new Map<string, typeof bankData.statusBreakdown>();
    for (const r of bankData.statusBreakdown) {
      const list = m.get(r.chapter_code) ?? [];
      list.push(r);
      m.set(r.chapter_code, list);
    }
    return m;
  }, [bankData.statusBreakdown]);
  const statusesFor = useCallback((code: string) => statusesForChapter(statusRowsByChapter.get(code) ?? [], code), [statusRowsByChapter]);

  const defects = useMemo(() => defectTotals(bankData.dataQuality), [bankData.dataQuality]);
  const defectsBySubject = useMemo(() => defectTotalsBySubject(bankData.dataQuality), [bankData.dataQuality]);
  const dqByChapter = useMemo(() => new Map(bankData.dataQuality.map((r) => [r.chapter_code, r])), [bankData.dataQuality]);
  const defectsFor = useCallback(
    (code: string) => {
      const row = dqByChapter.get(code);
      if (!row) return null;
      return DEFECT_KINDS.map((k) => ({ ...k, count: Number((row as Record<string, unknown>)[k.key] ?? 0) || 0 }));
    },
    [dqByChapter],
  );
  void defectsForChapter;

  const duplicates = useMemo(() => duplicateSummary(bankData.duplicates), [bankData.duplicates]);
  const structural = useMemo(() => {
    const s = structuralSummary(bankData.conflicts);
    // rows_affected needs the bank rows, which know how many questions sit under each id
    const ids = new Set(s.conflicts.filter((c) => c.kind === 'id_span' && Number(c.n) > 1).map((c) => c.subtopic_id));
    const affected = bankData.subtopics.filter((r) => r.subtopic_id && ids.has(r.subtopic_id));
    return { ...s, rows_affected: affected.reduce((a, r) => a + (r.raw_rows ?? 0), 0) };
  }, [bankData.conflicts, bankData.subtopics]);

  const viewHealth = useMemo(() => {
    const check = (key: string, rows: number) => {
      const v = views[key];
      const error = (v?.error as string) ?? null;
      const loaded = v?.status === 'ready';
      return { ok: !error && loaded, rows, error };
    };
    return {
      status_breakdown: check('status_breakdown', bankData.statusBreakdown.length),
      chapters: check('chapters', bankData.chapterMaster.length),
      data_quality: check('data_quality', bankData.dataQuality.length),
      duplicates: check('duplicates', bankData.duplicates.length),
      questions: check('questions', 0),
    };
  }, [views, bankData]);

  const dataset = useMemo<DatasetModel>(() => {
    const coverage = scopeCoverage(chapterUniverse, metadataCells, targets, pairPresence.rows, pairPresence.complete);
    const gaps = detectGaps(coverage, targets);
    return {
      coverage,
      byChapter: new Map(coverage.map((c) => [c.chapter_code, c])),
      gaps,
      summary: summariseScope(coverage, gaps),
      targets,
      cells: metadataCells,
      chapters: chapterUniverse,
      pairPresence: pairPresence.rows,
      pairPresenceComplete: pairPresence.complete,
      eligibility: eligibilityByChapter,
      eligibilityTotals: totalEligibility,
      master,
      masterByCode,
      subtopics: subtopicInventory,
      statusVocab,
      statusesFor,
      defects,
      defectsBySubject,
      defectsFor,
      duplicates,
      structural,
      viewHealth,
      eligibilityFlags: flags,
      needsReviewCrossCheck: crossCheck,
    };
  }, [
    chapterUniverse, metadataCells, targets, pairPresence, eligibilityByChapter, totalEligibility,
    flags, crossCheck, master, masterByCode, subtopicInventory, statusVocab, statusesFor, defects, defectsBySubject,
    defectsFor, duplicates, structural, viewHealth,
  ]);
  const inventoryLookup = useMemo(
    () => buildInventoryLookup(bankData.grid, bankData.inventory, bankData.capacity),
    [bankData.grid, bankData.inventory, bankData.capacity],
  );
  const reports = useMemo<BlueprintReport[]>(() => {
    if (!bankIndex.bySubtopic.size && blueprints.length) {
      // Bank data not in yet: still produce reports so blueprint screens work;
      // every requirement will read as unresolved rather than zero-covered.
      return blueprints.map((bp) => analyseBlueprint(bp, bankIndex, inventoryLookup, backendValidation.get(bp.blueprint_id) ?? null));
    }
    return blueprints.map((bp) => analyseBlueprint(bp, bankIndex, inventoryLookup, backendValidation.get(bp.blueprint_id) ?? null));
  }, [blueprints, bankIndex, inventoryLookup, backendValidation]);
  const coverage = useMemo<CoverageResult | null>(() => {
    if (!reports.length) return null;
    return computeCoverage({
      blueprintReports: reports,
      inventory: inventoryLookup,
      bankFingerprint: bankIndex.fingerprint,
      builtAt: generatedAt ?? new Date().toISOString(),
    });
  }, [reports, inventoryLookup, bankIndex.fingerprint, generatedAt]);
  /**
   * The gap register. Built from the same coverage / subtopic / defect objects the screens
   * render, so an exported row and an on-screen row are the same row.
   */
  const gapRegister = useMemo(
    () =>
      buildGapRegister({
        coverage: dataset.coverage,
        targets: dataset.targets,
        subtopics: subtopicInventory,
        defectsBySubject: dataset.defectsBySubject,
        defectTotals: dataset.defects.defects,
        statusRows: dataset.statusVocab.statuses,
        totalQuestions: dataset.defects.total,
        eligibilityNote: eligibility?.note ?? 'status IN (valid, approved, imported) AND a non-empty answer',
      }),
    [dataset.coverage, dataset.targets, subtopicInventory, dataset.defectsBySubject, dataset.defects, dataset.statusVocab, eligibility],
  );


  const value: DataContextValue = {
    views,
    bank: bankData,
    blueprints,
    reports,
    coverage,
    inventoryLookup,
    eligibility,
    bankIndex,
    dataset,
    gapRegister,
    targets,
    setTargets,
    generatedAt,
    bankLastUpdated,
    load,
    reloadView,
    booting,
    fatal,
    lastRefresh,
    dataSource,
    snapshot,
    retryLive,
    ready,
    transport,
  };
  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}
export function useData(): DataContextValue {
  const ctx = useContext(DataContext);
  if (!ctx) throw new Error('useData must be used inside DataProvider');
  return ctx;
}
export function totalUsable(rows: SummaryRow[]): number {
  return rows.reduce((a, r) => a + num(r.usable), 0);
}
export { clearApiCache, getEndpoint };
