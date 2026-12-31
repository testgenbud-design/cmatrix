import { useMemo, useState } from 'react';
import { Badge, Panel, fmt } from '../components/ui';
import { useData } from '../data/DataProvider';
import { DEFAULT_TARGETS, resetTargets, STATE_LABEL, type CoverageTargetConfig, type Dimension } from '../lib/targets';
import { detectGaps, scopeCoverage, summariseScope } from '../lib/dimensions';
import { RotateCcw, Save } from 'lucide-react';

interface FieldSpec {
  key: Exclude<Dimension, 'pair'> | 'pair';
  label: string;
  help: string;
  /** Blank is a legitimate value: it means "no target configured". */
  example: string;
}

const FIELDS: FieldSpec[] = [
  {
    key: 'difficulty',
    label: 'Difficulty target',
    help: 'Questions required per difficulty level, per chapter. The programme target is 15.',
    example: '15',
  },
  {
    key: 'question_type',
    label: 'Question-type target',
    help: 'Questions required per question type, per chapter.',
    example: '10',
  },
  {
    key: 'cognitive',
    label: 'Cognitive-level target',
    help: 'Questions required per cognitive level, per chapter.',
    example: '6',
  },
  {
    key: 'pair',
    label: 'Type × cognitive target',
    help: 'Questions required per cell of the type × cognitive matrix. Leave empty to report without scoring.',
    example: 'empty',
  },
  {
    key: 'subtopic',
    label: 'Subtopic target',
    help: 'Questions required per subtopic. Leave empty to report the distribution only.',
    example: 'empty',
  },
];

export function Targets() {
  const { dataset, setTargets } = useData();
  const [draft, setDraft] = useState<CoverageTargetConfig>(dataset.targets);
  const [saved, setSaved] = useState(false);
  const [basis, setBasis] = useState<'saved' | 'draft'>('saved');

  const dirty = JSON.stringify(draft) !== JSON.stringify(dataset.targets);

  /**
   * Preview the consequence of a change without saving it. Recomputed only while the
   * draft basis is chosen, so the default view stays free.
   */
  const preview = useMemo(() => {
    if (basis === 'saved' || !dirty) return null;
    const coverage = scopeCoverage(dataset.chapters, dataset.cells, draft, dataset.pairPresence, dataset.pairPresenceComplete);
    const gaps = detectGaps(coverage, draft);
    return summariseScope(coverage, gaps);
  }, [basis, dirty, draft, dataset]);

  const shown = preview ?? dataset.summary;

  function update(key: FieldSpec['key'], raw: string) {
    const value = raw.trim() === '' ? null : Number(raw);
    setDraft((d) => ({
      ...d,
      [key]: {
        ...(d[key] as { target: number | null; source: string }),
        target: value == null || Number.isNaN(value) ? null : value,
      },
    }));
    setSaved(false);
  }

  function commit() {
    setTargets({ ...draft, updated_at: new Date().toISOString().slice(0, 10) });
    setSaved(true);
  }

  function restore() {
    const cfg = resetTargets();
    setDraft(cfg);
    setTargets(cfg);
    setSaved(true);
  }

  return (
    <div className="stack" style={{ gap: 'var(--sp-5)' }}>
      <div className="page-head">
        <div>
          <h1 className="t-title">Coverage targets</h1>
          <p className="t-sm muted" style={{ maxWidth: '82ch' }}>
            One central configuration for every target used by the chapter overview, the coverage tabs, the gap report and
            the exports. Nothing in the UI hardcodes a number: change it here and every screen and every spreadsheet
            follows.
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-sm btn-ghost" type="button" onClick={restore}>
            <RotateCcw size={13} /> Restore defaults
          </button>
          <button className="btn btn-sm btn-primary" type="button" onClick={commit} disabled={!dirty}>
            <Save size={13} /> {dirty ? 'Save targets' : 'Saved'}
          </button>
        </div>
      </div>

      {saved && !dirty && (
        <div className="banner banner-ok" role="status">
          <span className="t-xs">
            Targets applied. Every count, gap and export now uses these values.
          </span>
        </div>
      )}

      <Panel title="Coverage targets" help="A blank target means “not configured”: the dashboard then reports the raw distribution and never scores it as zero.">
        <div className="target-form">
          {FIELDS.map((f) => {
            const rule = draft[f.key] as { target: number | null; source: string };
            return (
              <div key={f.key} className="target-form-row">
                <div>
                  <label className="t-xs" htmlFor={`t-${f.key}`}>
                    {f.label}
                  </label>
                  <p className="t-2xs muted" style={{ marginTop: 2, maxWidth: '60ch' }}>
                    {f.help}
                  </p>
                </div>
                <div className="row" style={{ gap: 8 }}>
                  <input
                    id={`t-${f.key}`}
                    className="input input-sm"
                    style={{ width: 96, textAlign: 'right' }}
                    value={rule.target ?? ''}
                    placeholder="not set"
                    inputMode="numeric"
                    onChange={(e) => update(f.key, e.target.value)}
                  />
                  <span className="t-2xs muted" style={{ width: 90 }}>
                    {rule.target == null ? STATE_LABEL.unconfigured : 'per chapter'}
                  </span>
                </div>
              </div>
            );
          })}
          <div className="target-form-row">
            <div>
              <label className="t-xs" htmlFor="t-mintotal">
                Chapter minimum total
              </label>
              <p className="t-2xs muted" style={{ marginTop: 2, maxWidth: '60ch' }}>
                Flags a chapter holding fewer than this many questions in total, whatever its classification. This is not
                a per-subtopic floor — those are a separate, opt-in policy.
              </p>
            </div>
            <div className="row" style={{ gap: 8 }}>
              <input
                id="t-mintotal"
                className="input input-sm"
                style={{ width: 96, textAlign: 'right' }}
                value={draft.chapter.minimum_total ?? ''}
                placeholder="not set"
                inputMode="numeric"
                onChange={(e) => {
                  const v = e.target.value.trim() === '' ? null : Number(e.target.value);
                  setDraft((d) => ({ ...d, chapter: { ...d.chapter, minimum_total: v == null || Number.isNaN(v) ? null : v } }));
                  setSaved(false);
                }}
              />
              <span className="t-2xs muted" style={{ width: 90 }}>
                {draft.chapter.minimum_total == null ? STATE_LABEL.unconfigured : 'per chapter'}
              </span>
            </div>
          </div>
        </div>
      </Panel>

      <Panel
        title="Effect of these targets right now"
        help="Computed against the loaded dataset, so the consequence of a change is visible before saving."
        actions={
          <div className="seg" role="group" aria-label="Preview basis">
            <button type="button" aria-pressed={basis === 'saved'} onClick={() => setBasis('saved')}>
              Saved targets
            </button>
            <button type="button" aria-pressed={basis === 'draft'} onClick={() => setBasis('draft')}>
              Draft targets
              {dirty ? ' •' : ''}
            </button>
          </div>
        }
      >
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Measure</th>
                <th className="num">Current targets</th>
                <th className="num">Defaults</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Difficulty target per level</td>
                <td className="num">{dataset.targets.difficulty.target ?? '—'}</td>
                <td className="num">{DEFAULT_TARGETS.difficulty.target ?? '—'}</td>
              </tr>
              <tr>
                <td>Question-type target</td>
                <td className="num">{dataset.targets.question_type.target ?? '—'}</td>
                <td className="num">{DEFAULT_TARGETS.question_type.target ?? '—'}</td>
              </tr>
              <tr>
                <td>Cognitive target</td>
                <td className="num">{dataset.targets.cognitive.target ?? '—'}</td>
                <td className="num">{DEFAULT_TARGETS.cognitive.target ?? '—'}</td>
              </tr>
              <tr>
                <td>Chapter minimum total</td>
                <td className="num">{dataset.targets.chapter.minimum_total ?? '—'}</td>
                <td className="num">{DEFAULT_TARGETS.chapter.minimum_total ?? '—'}</td>
              </tr>
              <tr>
                <td>Chapters meeting every configured target</td>
                <td className="num">{fmt(shown.chapters_complete)}</td>
                <td className="num muted">—</td>
              </tr>
              <tr>
                <td>Chapters below at least one target</td>
                <td className="num">{fmt(shown.chapters_incomplete)}</td>
                <td className="num muted">—</td>
              </tr>
              <tr>
                <td>Dimensions with no target configured</td>
                <td className="num">{fmt(shown.dimension_unconfigured)}</td>
                <td className="num muted">—</td>
              </tr>
              <tr>
                <td>Open gaps</td>
                <td className="num">{fmt(shown.gaps)}</td>
                <td className="num muted">—</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="t-2xs muted" style={{ marginTop: 8 }}>
          Targets are stored in this browser (<span className="t-mono">localStorage</span>) and stamped into every export.
          To make them organisation-wide, serve them from the backend — the contract is a single JSON document matching{' '}
          <span className="t-mono">CoverageTargetConfig</span> in <span className="t-mono">src/lib/targets.ts</span>.
        </p>
      </Panel>

      <Panel title="How targets, coverage and quality differ" help="Three concepts, three different tabs. They are never averaged together.">
        <div className="guard-grid">
          <div className="guard">
            <strong className="t-xs">Coverage targets</strong>
            <p className="t-2xs muted" style={{ marginTop: 4 }}>
              How many questions a classification should hold. Configured here. Can be unconfigured, and that is reported
              honestly rather than scored as zero.
            </p>
          </div>
          <div className="guard">
            <strong className="t-xs">Blueprint fulfilment</strong>
            <p className="t-2xs muted" style={{ marginTop: 4 }}>
              Whether every authored blueprint slot is served by the bank. Lives on the Blueprints screen and keeps its own
              engine.
            </p>
          </div>
          <div className="guard">
            <strong className="t-xs">Data quality</strong>
            <p className="t-2xs muted" style={{ marginTop: 4 }}>
              Missing or invalid metadata. A defect to fix, not a target to reach. Reported in the gap report as
              unclassified rows.
            </p>
          </div>
        </div>
        <div className="row" style={{ gap: 8, marginTop: 12 }}>
          <Badge tone="ok">Target met</Badge>
          <Badge tone="warn">Target not met</Badge>
          <Badge tone="neutral">Target not configured</Badge>
          <Badge tone="neutral">Not applicable</Badge>
        </div>
      </Panel>
    </div>
  );
}
