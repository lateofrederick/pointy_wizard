'use client';

import { useMemo, useRef } from 'react';
import { highlight, TOKEN_CLASS } from '../../lib/pointy/highlight';
import type { Diagnostic } from '../../lib/pointy';
import { hasErrors } from '../../lib/pointy';
import { cn } from '../../lib/cn';
import { api, type RunEventRecord, type RunRecord } from '../../lib/api';
import type { RunEvent, RunView } from '../../lib/runView';
import { RUN_STATUS_COPY } from '../../lib/runView';
import { Chip } from '../ui';

/**
 * LIVE POINTY OUTPUT — Figma screen 03, and its error state on screen 10.
 *
 * The source is emitted from the document on every change, so it is never a
 * stale copy of the graph: if the panel and the canvas disagree, that is a bug
 * in emit(), not a sync problem.
 *
 * When there are diagnostics the panel splits and the problems list appears
 * beside the code, with the offending line numbers tinted.
 *
 * RUN OUTPUT — screen 12's chrome, and only its chrome. There is no runner
 * service behind this build (todo.txt, "WHY 11 AND 12 ARE NOT BUILT"), so the
 * mode shows the gutter and the absence of a run instead of the sample log the
 * frame was drawn with: no run number, no timings, no per-event lines. Full
 * logs and Re-run explain on click rather than failing silently or pretending.
 *
 * The panel FILLS its slot (h-full) rather than hugging its content: the
 * PROBLEMS column comes and goes with the diagnostics, and a content-sized
 * panel would shrink when they clear, leaving the page background showing
 * under the slot. Collapse is controlled by AppShell, which owns the slot's
 * height — so collapsing genuinely reclaims the space instead of revealing a
 * dark strip below a fixed-height wrapper.
 */
export function OutputPanel({
  filename,
  source,
  diagnostics,
  onDownload,
  onFix,
  runView = 'source',
  runNotice = null,
  liveRun = null,
  liveEvents = [],
  runInputJSON = '{}',
  onRunInputChange,
  runFiles = [],
  onAddRunFiles,
  onRemoveRunFile,
  onCancelRun,
  onRunEvent,
  collapsed,
  onToggleCollapse,
}: {
  filename: string;
  source: string;
  diagnostics: Diagnostic[];
  onDownload?: () => void;
  /** Runs the single fix a diagnostic promises. */
  onFix?: (d: Diagnostic) => void;
  /** Which pair of header/body is showing: the source, or screen 12's run view. */
  runView?: RunView;
  /** Why the last Full logs / Re-run press did nothing — see lib/runView.ts. */
  runNotice?: string | null;
  liveRun?: RunRecord | null;
  liveEvents?: RunEventRecord[];
  runInputJSON?: string;
  onRunInputChange?: (next: string) => void;
  runFiles?: File[];
  onAddRunFiles?: (files: File[]) => void;
  onRemoveRunFile?: (name: string) => void;
  onCancelRun?: () => void;
  /** How this view's controls reach the run state AppShell owns. */
  onRunEvent?: (event: RunEvent) => void;
  /** Controlled by AppShell — its wrapper's height follows this. */
  collapsed: boolean;
  onToggleCollapse: () => void;
}) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const lines = useMemo(() => highlight(source), [source]);
  const broken = hasErrors(diagnostics);
  const inRun = runView === 'run';
  const isRunning = liveRun?.status === 'queued' || liveRun?.status === 'running';

  return (
    <section className="flex h-full min-h-0 flex-col border-t border-edge bg-bg-surface">
      <div className="flex min-h-[42px] shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 px-4 py-1.5">
        <button
          type="button"
          onClick={onToggleCollapse}
          aria-expanded={!collapsed}
          aria-label={collapsed ? 'Expand output panel' : 'Collapse output panel'}
          className="cursor-pointer font-sans text-[9px] text-tertiary hover:text-primary"
        >
          {collapsed ? '▶' : '▼'}
        </button>
        <span className="ds-section-label">
          {inRun ? 'RUN OUTPUT' : 'LIVE POINTY OUTPUT'}
        </span>
        {inRun ? (
          liveRun ? (
            <span className="font-mono text-[10px] text-tertiary">
              {liveRun.id.slice(0, 12)} · {liveRun.status}
              {liveRun.durationMs > 0 ? ` · ${liveRun.durationMs}ms` : ''}
            </span>
          ) : (
            <span className="font-mono text-[10px] text-tertiary">{RUN_STATUS_COPY}</span>
          )
        ) : (
          <span className="font-mono text-[10px] text-tertiary">{filename}.pointy</span>
        )}

        {inRun && liveRun ? (
          <Chip
            tone={
              liveRun.status === 'succeeded'
                ? 'green'
                : isRunning
                  ? 'neutral'
                  : 'red'
            }
          >
            {isRunning
              ? '● running'
              : liveRun.status === 'succeeded'
                ? '✓ succeeded'
                : `✕ ${liveRun.status}`}
          </Chip>
        ) : (
          <Chip tone={broken ? 'red' : 'green'}>
            {broken
              ? `✕ ${diagnostics.filter((d) => d.severity === 'error').length} errors`
              : '✓ compiled'}
          </Chip>
        )}

        <span className="flex-1" />
        {inRun ? (
          <>
            {onAddRunFiles && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  aria-label="Attach input files"
                  className="hidden"
                  onChange={(e) => {
                    const list = Array.from(e.target.files ?? []);
                    if (list.length > 0) onAddRunFiles(list);
                    e.target.value = '';
                  }}
                />
                <PanelAction
                  label={runFiles.length > 0 ? `📎 ${runFiles.length} file${runFiles.length > 1 ? 's' : ''}` : '📎 File'}
                  onClick={() => fileInputRef.current?.click()}
                />
              </>
            )}
            {onRunInputChange && (
              <input
                type="text"
                value={runInputJSON}
                onChange={(e) => onRunInputChange(e.target.value)}
                aria-label="Run input JSON"
                placeholder='{"order_id": 42}'
                className="h-[24px] w-[120px] min-w-[80px] rounded-[5px] border border-edge bg-bg-sunken px-2 font-mono text-[10px] text-primary outline-none placeholder:text-disabled focus:border-edge-strong"
              />
            )}
            {isRunning && onCancelRun && (
              <PanelAction label="■ Stop" onClick={onCancelRun} />
            )}
            <PanelAction
              label="⧉ Full logs"
              onClick={() => onRunEvent?.({ type: 'logs' })}
            />
            <PanelAction label="↓ Re-run" onClick={() => onRunEvent?.({ type: 'run' })} />
            {/* The run view is a view, not a destination: the emitted source
                stays one click away. */}
            <PanelAction
              label="← Source"
              onClick={() => onRunEvent?.({ type: 'source' })}
            />
          </>
        ) : (
          <>
            <PanelAction
              label="⧉ Copy"
              onClick={() => navigator.clipboard?.writeText(source)}
            />
            <PanelAction label="↓ Download" onClick={onDownload} />
          </>
        )}
      </div>

      {!collapsed && inRun && runFiles.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-edge-subtle px-5 py-1.5">
          <span className="font-sans text-[9.5px] text-tertiary">Input files (/workspace/inputs/):</span>
          {runFiles.map((f) => (
            <span
              key={f.name}
              className="inline-flex items-center gap-1 rounded-[4px] border border-edge bg-bg-raised px-2 py-0.5 font-mono text-[9.5px] text-secondary"
            >
              {f.name}
              {onRemoveRunFile && (
                <button
                  type="button"
                  onClick={() => onRemoveRunFile(f.name)}
                  aria-label={`Remove ${f.name}`}
                  className="cursor-pointer text-tertiary hover:text-primary"
                >
                  ✕
                </button>
              )}
            </span>
          ))}
        </div>
      )}

      {!collapsed && inRun && (
        liveRun ? (
          <LiveRunOutput run={liveRun} events={liveEvents} notice={runNotice} />
        ) : (
          <RunOutputEmptyState notice={runNotice} />
        )
      )}

      {!collapsed && !inRun && (
        <div className="flex min-h-0 flex-1">
          <div className="min-w-0 flex-1 overflow-auto px-5 pb-4">
            <pre className="font-mono text-[10px] leading-4">
              {lines.map((line) => (
                <div key={line.number} className="flex">
                  <span
                    className={cn(
                      'mr-4 w-6 shrink-0 select-none text-right',
                      'text-tertiary',
                    )}
                  >
                    {line.number}
                  </span>
                  <code className="whitespace-pre">
                    {line.tokens.map((t, i) => (
                      <span key={i} className={TOKEN_CLASS[t.kind]}>
                        {t.value}
                      </span>
                    ))}
                  </code>
                </div>
              ))}
            </pre>
          </div>

          {diagnostics.length > 0 && (
            <div className="w-[340px] shrink-0 overflow-auto border-l border-edge px-4 py-3">
              <p className="ds-section-label mb-2">PROBLEMS</p>
              <div className="flex flex-col gap-2">
                {diagnostics.map((d, i) => (
                  <div key={`${d.code}-${i}`} className="flex gap-2">
                    <span
                      aria-hidden
                      className={cn(
                        'mt-[2px] font-mono text-[9px]',
                        d.severity === 'error' ? 'text-danger' : 'text-warn',
                      )}
                    >
                      {d.severity === 'error' ? '✕' : '⚠'}
                    </span>
                    <div className="min-w-0">
                      <p className="font-sans text-[10px] leading-[15px] text-secondary">
                        {d.message}
                      </p>
                      {/* Every diagnostic names the rule it broke — "invalid
                          pipeline" on its own is not an acceptable string. */}
                      <p className="mt-0.5 font-sans text-[9px] leading-[14px] text-tertiary">
                        {d.rule}
                      </p>
                      {d.fix && (
                        <button
                          type="button"
                          onClick={() => onFix?.(d)}
                          className="mt-1 cursor-pointer font-sans text-[9.5px] font-medium text-primary underline-offset-4 hover:underline"
                        >
                          {d.fix.label}
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function PanelAction({ label, onClick }: { label: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="shrink-0 whitespace-nowrap cursor-pointer rounded-[5px] border border-edge bg-bg-raised px-2.5 py-1 font-sans text-[10px] text-secondary hover:border-edge-strong hover:text-primary"
    >
      {label}
    </button>
  );
}

/* The run view's body: screen 12's gutter, and the truth where its sample log
 * was. One invented line — a timing, an event name, a "run #14" — would be
 * fabricating history for a service that does not exist, so the panel renders
 * the absence instead. A runtime would append to these lines as it goes.
 */
const RUN_EMPTY_LINES = [
  'no run output',
  '',
  'This build has no runner service, so Run pipeline opens this view and starts',
  'nothing: the pipeline is not executed anywhere, no logs are written, and',
  'there is no run to report.',
  '',
  'A runtime would write one line per event here as it runs — timings, retries,',
  'the descriptor each branch took, and how the run ended.',
];

function LiveRunOutput({
  run,
  events,
  notice,
}: {
  run: RunRecord;
  events: RunEventRecord[];
  notice: string | null;
}) {
  const rows: { num: number; tone: string; text: string }[] = [];
  let lineNum = 1;
  for (const ev of events) {
    if (ev.type === 'run.started') {
      rows.push({ num: lineNum++, tone: 'text-secondary', text: `▶ run ${run.id} started in isolated Docker sandbox` });
    } else if (ev.type === 'event.started') {
      rows.push({ num: lineNum++, tone: 'text-primary', text: `  ▸ ${ev.event || 'event'} started` });
    } else if (ev.type === 'event.finished') {
      const desc = ev.descriptor !== undefined ? ` · desc ${ev.descriptor}` : '';
      const out = ev.output !== undefined ? ` · ${JSON.stringify(ev.output)}` : '';
      rows.push({
        num: lineNum++,
        tone: ev.descriptor === 1 ? 'text-warn' : 'text-ok',
        text: `  ✓ ${ev.event || 'event'} finished (${ev.durationMs ?? 0}ms${desc})${out}`,
      });
    } else if (ev.type === 'log') {
      rows.push({
        num: lineNum++,
        tone: ev.stream === 'stderr' ? 'text-warn' : 'text-tertiary',
        text: `    ${ev.line ?? ''}`,
      });
    } else if (ev.type === 'run.finished') {
      const label = ev.error
        ? `✕ run failed (${ev.durationMs ?? run.durationMs}ms): ${ev.error}`
        : `✓ run finished (${ev.durationMs ?? run.durationMs}ms)`;
      rows.push({ num: lineNum++, tone: ev.error ? 'text-danger' : 'text-ok', text: label });
      if (ev.traceback) {
        for (const tbLine of ev.traceback.split('\n')) {
          rows.push({ num: lineNum++, tone: 'text-danger', text: `    ${tbLine}` });
        }
      }
    }
  }
  if (rows.length === 0) {
    rows.push({
      num: 1,
      tone: 'text-tertiary',
      text:
        run.status === 'queued' || run.status === 'running'
          ? 'Starting sandbox container…'
          : run.errorMessage || `Run ${run.status}.`,
    });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-5 pb-4">
      {notice && (
        <p
          role="status"
          className="mb-2 shrink-0 rounded-[5px] border border-warn/40 bg-warn/10 px-2.5 py-1.5 font-sans text-[10.5px] text-primary"
        >
          {notice}
        </p>
      )}

      <pre className="font-mono text-[10px] leading-4">
        {rows.map((row) => (
          <div key={row.num} className="flex">
            <span
              aria-hidden
              className="mr-4 w-6 shrink-0 select-none text-right text-tertiary"
            >
              {row.num}
            </span>
            <code className={cn('whitespace-pre-wrap break-words', row.tone)}>{row.text}</code>
          </div>
        ))}
      </pre>

      {run.artifacts && run.artifacts.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="font-sans text-[9.5px] text-tertiary">Artifacts:</span>
          {run.artifacts.map((a) => (
            <a
              key={a.name}
              href={api.runArtifactURL(run.id, a.name)}
              download={a.name}
              className="inline-flex items-center gap-1 rounded-[4px] border border-edge bg-bg-raised px-2 py-0.5 font-mono text-[9.5px] text-primary hover:border-edge-strong"
            >
              ↓ {a.name} ({a.bytes} B)
            </a>
          ))}
        </div>
      )}
    </div>
  );
}

function RunOutputEmptyState({ notice }: { notice: string | null }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-auto px-5 pb-4">
      <pre className="font-mono text-[10px] leading-4">
        {RUN_EMPTY_LINES.map((text, i) => (
          <div key={i} className="flex">
            <span
              aria-hidden
              className="mr-4 w-6 shrink-0 select-none text-right text-tertiary"
            >
              {i + 1}
            </span>
            <code
              className={cn(
                'whitespace-pre-wrap',
                i === 0 ? 'text-secondary' : 'text-tertiary',
              )}
            >
              {text}
            </code>
          </div>
        ))}
      </pre>

      {/* The click that could not do what it said. Same pattern as the SSO
          buttons on the sign-in screen: say why, in place, rather than look
          broken or pretend the action ran. */}
      {notice && (
        <p
          role="status"
          className="mt-3 ml-10 max-w-[70ch] font-sans text-[10px] leading-[15px] text-secondary"
        >
          {notice}
        </p>
      )}
    </div>
  );
}
