/**
 * Sufficiency provider.
 *
 * Owns the coverage policy and the computed report. Every gap figure in the app and in exported
 * workbooks comes from this one report. The substrate can be rebuilt from live workflow data or
 * loaded from the explicitly labelled offline snapshot; policy semantics never change.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { loadPolicy, savePolicy, resetPolicy as resetStoredPolicy, type CoveragePolicy } from '../lib/policy';
import { clearSufficiencyCache, loadSufficiencyData } from '../lib/sufficiencyData';
import { buildSufficiencyReport, type SufficiencyReport, type BlueprintEvidenceFile, type CellAggregateFile } from '../lib/sufficiency';

interface SufficiencyContextValue {
  report: SufficiencyReport | null;
  evidence: BlueprintEvidenceFile | null;
  aggregate: CellAggregateFile | null;
  policy: CoveragePolicy;
  origin: { aggregate: string; evidence: string } | null;
  warning: string | null;
  loading: boolean;
  error: string | null;
  /** Replace the whole policy (used by the Targets editor after an override). */
  setPolicy: (policy: CoveragePolicy) => void;
  resetPolicy: () => void;
  /** Rebuild from the current workflow and invalidate this provider's cached substrate. */
  reload: () => Promise<void>;
}

const Ctx = createContext<SufficiencyContextValue | null>(null);

export function SufficiencyProvider({ children }: { children: ReactNode }) {
  const [policy, setPolicyState] = useState<CoveragePolicy>(() => loadPolicy());
  const [aggregate, setAggregate] = useState<CellAggregateFile | null>(null);
  const [evidence, setEvidence] = useState<BlueprintEvidenceFile | null>(null);
  const [origin, setOrigin] = useState<{ aggregate: string; evidence: string } | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const requestId = useRef(0);

  const applyData = useCallback((data: Awaited<ReturnType<typeof loadSufficiencyData>>) => {
    setAggregate(data.aggregate);
    setEvidence(data.evidence);
    setOrigin(data.origin);
    setWarning(data.warning ?? null);
  }, []);

  const load = useCallback(async (force: boolean) => {
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    if (force) clearSufficiencyCache();
    try {
      const data = await loadSufficiencyData({ force });
      if (id === requestId.current) applyData(data);
    } catch (e) {
      if (id === requestId.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, [applyData]);

  useEffect(() => {
    let alive = true;
    const id = ++requestId.current;
    setLoading(true);
    setError(null);
    loadSufficiencyData()
      .then((data) => {
        if (alive && id === requestId.current) applyData(data);
      })
      .catch((e: unknown) => {
        if (alive && id === requestId.current) setError(e instanceof Error ? e.message : String(e));
      })
      .finally(() => {
        if (alive && id === requestId.current) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [applyData]);

  /* The report is derived, never stored — a stored report is a report that can go stale. */
  const report = useMemo<SufficiencyReport | null>(() => {
    if (!aggregate || !evidence) return null;
    return buildSufficiencyReport({ aggregate, evidence, policy });
  }, [aggregate, evidence, policy]);

  const setPolicy = useCallback((next: CoveragePolicy) => {
    setPolicyState(next);
    savePolicy(next);
  }, []);

  const resetPolicy = useCallback(() => {
    setPolicyState(resetStoredPolicy());
  }, []);

  const value = useMemo<SufficiencyContextValue>(
    () => ({
      report,
      evidence,
      aggregate,
      policy,
      origin,
      warning,
      loading,
      error,
      setPolicy,
      resetPolicy,
      reload: () => load(true),
    }),
    [report, evidence, aggregate, policy, origin, warning, loading, error, setPolicy, resetPolicy, load],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSufficiency(): SufficiencyContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSufficiency must be used inside SufficiencyProvider');
  return v;
}
