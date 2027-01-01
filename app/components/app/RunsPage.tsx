'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  api,
  ApiError,
  type RunEventRecord,
  type RunRecord,
  type SessionUser,
} from '../../lib/api';
import { cn } from '../../lib/cn';
import { Button, Callout, Chip, SectionHeader } from '../ui';
import { AccountBar, Rail } from './Chrome';

export function RunsPage({ user }: { user: SessionUser }) {
  const searchParams = useSearchParams();
  const initialRunId = searchParams.get('run');

  const [runs, setRuns] = useState<RunRecord[]>([]);
  const [selected, setSelected] = useState<RunRecord | null>(null);
  const [events, setEvents] = useState<RunEventRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  const loadRunDetail = useCallback(async (runId: string) => {
    try {
      const { run, events: evs } = await api.getRun(runId);
      setSelected(run);
      setEvents(evs ?? []);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load run details.');
    }
  }, []);

  const loadRuns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const { runs: items } = await api.listRuns({ limit: 50 });
      setRuns(items ?? []);
      const targetId = initialRunId || items?.[0]?.id;
      if (targetId) {
        await loadRunDetail(targetId);
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not load runs.');
    } finally {
      setLoading(false);
    }
  }, [initialRunId, loadRunDetail]);

  useEffect(() => {
    void loadRuns();
  }, [loadRuns]);

  const filtered = runs.filter(
    (r) =>
      !query.trim() ||
      r.pipelineName.toLowerCase().includes(query.toLowerCase()) ||
      r.id.toLowerCase().includes(query.toLowerCase()) ||
      r.status.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <div className="flex h-screen flex-col bg-bg-canvas">
      <AccountBar user={user} query={query} onQueryChange={setQuery} />
      <div className="flex min-h-0 flex-1">
        <Rail user={user} active="runs" />
        <main className="flex min-h-0 flex-1 flex-col overflow-y-auto px-8 py-7">
          <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-5">
            <header className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="font-sans text-[18px] font-medium text-primary">Pipeline runs</h1>
                <p className="mt-1 font-sans text-[12px] text-tertiary">
                  Sandboxed Docker executions, event timelines, and captured output artifacts.
                </p>
              </div>
              <Button kind="secondary" onClick={() => void loadRuns()}>
                Refresh
              </Button>
            </header>

            {error && (
              <Callout tone="error" title="Could not load runs">
                {error}
              </Callout>
            )}

            <div className="grid min-w-0 gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
              <section className="min-w-0 rounded-[9px] border border-edge bg-bg-surface p-4">
                <SectionHeader>{`RECENT RUNS (${filtered.length})`}</SectionHeader>
                {loading ? (
                  <p className="mt-3 font-sans text-[12px] text-tertiary">Loading runs…</p>
                ) : filtered.length === 0 ? (
                  <p className="mt-3 font-sans text-[12px] text-tertiary">
                    No runs yet. Open a pipeline and click <strong>▶ Run pipeline</strong>.
                  </p>
                ) : (
                  <ul className="mt-3 divide-y divide-edge-subtle">
                    {filtered.map((r) => {
                      const active = selected?.id === r.id;
                      return (
                        <li key={r.id}>
                          <button
                            type="button"
                            onClick={() => void loadRunDetail(r.id)}
                            className={cn(
                              'flex w-full cursor-pointer flex-col gap-1 rounded-[6px] px-2.5 py-2.5 text-left transition-colors',
                              active ? 'bg-neutral-tint' : 'hover:bg-neutral-tint/50',
                            )}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate font-mono text-[12px] font-medium text-primary">
                                {r.pipelineName}
                              </span>
                              <StatusChip status={r.status} />
                            </div>
                            <div className="flex items-center justify-between font-mono text-[10px] text-tertiary">
                              <span>{r.id.slice(0, 12)}</span>
                              <span>{r.durationMs > 0 ? `${r.durationMs}ms` : '—'}</span>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section className="min-w-0 overflow-hidden rounded-[9px] border border-edge bg-bg-surface p-5">
                {!selected ? (
                  <p className="font-sans text-[12px] text-tertiary">
                    Select a run on the left to inspect its logs and output.
                  </p>
                ) : (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-edge pb-3">
                      <div>
                        <div className="flex items-center gap-2">
                          <h2 className="font-mono text-[14px] font-medium text-primary">
                            {selected.pipelineName}
                          </h2>
                          <StatusChip status={selected.status} />
                        </div>
                        <p className="mt-1 font-mono text-[10.5px] text-tertiary">
                          {selected.id} · {selected.durationMs}ms · exit {selected.exitCode}
                        </p>
                      </div>
                      {selected.pipelineId && (
                        <Link
                          href={`/pipelines/${selected.pipelineId}`}
                          className="font-sans text-[11.5px] text-secondary hover:text-primary"
                        >
                          Open pipeline →
                        </Link>
                      )}
                    </div>

                    {selected.errorMessage && (
                      <Callout tone="error" title={selected.errorType || 'Execution error'}>
                        {selected.errorMessage}
                      </Callout>
                    )}

                    <div>
                      <SectionHeader>{`EVENT LOG (${events.length})`}</SectionHeader>
                      <pre className="mt-2 max-h-[360px] overflow-auto whitespace-pre-wrap break-words rounded-[7px] border border-edge bg-bg-canvas p-3 font-mono text-[10.5px] leading-5 text-secondary">
                        {events.length === 0
                          ? 'No events recorded.'
                          : events
                              .map((ev) => {
                                if (ev.type === 'log') return `  [${ev.stream || 'stdout'}] ${ev.line || ''}`;
                                if (ev.type === 'event.started') return `▸ ${ev.event} started`;
                                if (ev.type === 'event.finished') {
                                  const out = ev.output !== undefined ? ` → ${JSON.stringify(ev.output)}` : '';
                                  return `✓ ${ev.event} finished (${ev.durationMs ?? 0}ms · desc ${ev.descriptor ?? 0})${out}`;
                                }
                                if (ev.type === 'run.finished') {
                                  return ev.error
                                    ? `✕ run failed (${ev.durationMs ?? 0}ms): ${ev.error}`
                                    : `✓ run finished (${ev.durationMs ?? 0}ms)`;
                                }
                                return `• ${ev.type}${ev.event ? ` (${ev.event})` : ''}`;
                              })
                              .join('\n')}
                      </pre>
                    </div>

                    {selected.artifacts && selected.artifacts.length > 0 && (
                      <div>
                        <SectionHeader>{`OUTPUT ARTIFACTS (${selected.artifacts.length})`}</SectionHeader>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {selected.artifacts.map((a) => (
                            <a
                              key={a.name}
                              href={api.runArtifactURL(selected.id, a.name)}
                              download={a.name}
                              className="inline-flex items-center gap-1.5 rounded-[5px] border border-edge bg-bg-raised px-2.5 py-1 font-mono text-[11px] text-primary hover:border-edge-strong"
                            >
                              ↓ {a.name} ({a.bytes} B)
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {selected.outputPreview !== undefined && (
                      <div>
                        <SectionHeader>OUTPUT PREVIEW</SectionHeader>
                        <pre className="mt-2 max-h-[180px] overflow-auto rounded-[7px] border border-edge bg-bg-canvas p-3 font-mono text-[10.5px] text-code">
                          {JSON.stringify(selected.outputPreview, null, 2)}
                        </pre>
                      </div>
                    )}

                    {selected.traceback && (
                      <div>
                        <SectionHeader>TRACEBACK</SectionHeader>
                        <pre className="mt-2 max-h-[200px] overflow-auto whitespace-pre-wrap break-words rounded-[7px] border border-edge bg-bg-canvas p-3 font-mono text-[10px] text-danger">
                          {selected.traceback}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

function StatusChip({ status }: { status: RunRecord['status'] }) {
  const tone =
    status === 'succeeded'
      ? 'green'
      : status === 'queued' || status === 'running'
        ? 'neutral'
        : 'red';
  return <Chip tone={tone}>{status}</Chip>;
}
