'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { cn } from '../../lib/cn';
import {
  emitWithLayout,
  events,
  hasErrors,
  highlight,
  TOKEN_CLASS,
  type Diagnostic,
} from '../../lib/pointy';
import type { PointyDocument } from '../../types/pointy';
import { Button, Callout, Chip, Field } from '../ui';

export interface ExportModalProps {
  doc: PointyDocument;
  diagnostics: Diagnostic[];
  onClose: () => void;
}

function formatSize(text: string): string {
  const bytes = new TextEncoder().encode(text).length;
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function sanitizeBaseName(raw: string): string {
  const stripped = raw.trim().replace(/\.(pointy|pty)$/i, '');
  const clean = stripped.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return clean || 'untitled';
}

/**
 * Export `.pointy` modal — 100% client-side, zero backend required.
 *
 * Lets the user inspect the emitted `.pointy` source, optionally embed their
 * canvas node positions as a `# @pointy-layout:` comment (ignored by the
 * Volnux CLI, restored automatically when re-imported into Pointy Wizard),
 * copy to clipboard, or download as `<name>.pointy`.
 */
export function ExportModal({ doc, diagnostics, onClose }: ExportModalProps) {
  const [filename, setFilename] = useState(doc.name || 'untitled');
  const [includeLayout, setIncludeLayout] = useState(true);
  const [copied, setCopied] = useState(false);

  const eventCount = useMemo(() => events(doc.chain).length, [doc.chain]);
  const hasSavedPositions = useMemo(() => Object.keys(doc.layout).length > 0, [doc.layout]);

  const exportedSource = useMemo(
    () =>
      emitWithLayout(doc, {
        includeLayout,
        filenameOverride: filename,
      }),
    [doc, includeLayout, filename],
  );

  const lines = useMemo(() => highlight(exportedSource), [exportedSource]);
  const broken = hasErrors(diagnostics);
  const warningCount = diagnostics.filter((d) => d.severity === 'warning').length;
  const errorCount = diagnostics.filter((d) => d.severity === 'error').length;
  const downloadName = `${sanitizeBaseName(filename)}.pointy`;

  const handleDownload = useCallback(() => {
    const blob = new Blob([exportedSource], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName;
    a.click();
    URL.revokeObjectURL(url);
    onClose();
  }, [exportedSource, downloadName, onClose]);

  const handleCopy = useCallback(async () => {
    try {
      await navigator.clipboard?.writeText(exportedSource);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard unavailable */
    }
  }, [exportedSource]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleDownload();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, handleDownload]);

  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-scrim p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export .pointy pipeline"
        className="flex max-h-full w-full max-w-[680px] flex-col overflow-hidden rounded-[10px] border border-edge bg-bg-surface shadow-modal"
      >
        <header className="flex shrink-0 items-center gap-3 border-b border-edge px-[22px] py-[18px]">
          <h2 className="font-sans text-[15px] font-medium text-primary">
            Export .pointy pipeline
          </h2>
          <span className="inline-flex items-center rounded-[4px] border border-edge bg-neutral-tint px-2 py-[3px] font-mono text-[9px] leading-none font-medium tracking-[0.4px] text-secondary">
            .pointy
          </span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="cursor-pointer font-sans text-[13px] text-tertiary hover:text-primary"
          >
            ✕
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[22px] py-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
            <Field
              label="File name"
              value={filename}
              onValueChange={setFilename}
              hint={`Downloads as ${downloadName}`}
              className="flex-1"
            />
          </div>

          {/* Layout embedding option */}
          <button
            type="button"
            role="checkbox"
            aria-checked={includeLayout}
            onClick={() => setIncludeLayout((v) => !v)}
            className="flex cursor-pointer items-start gap-2.5 rounded-[7px] border border-edge bg-bg-sunken px-3 py-2.5 text-left hover:border-edge-strong"
          >
            <span
              aria-hidden
              className={cn(
                'mt-[2px] grid h-[14px] w-[14px] shrink-0 place-items-center rounded-[3px] border font-sans text-[9px] font-medium',
                includeLayout
                  ? 'border-action-primary bg-action-primary text-action-primary-fg'
                  : 'border-edge-strong text-transparent',
              )}
            >
              ✓
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-sans text-[11px] font-medium text-primary">
                Embed canvas layout comment{' '}
                <span className="font-mono text-[10px] font-normal text-tertiary">
                  (# @pointy-layout)
                </span>
              </p>
              <p className="mt-0.5 font-sans text-[9.5px] leading-[15px] text-tertiary">
                {hasSavedPositions
                  ? 'Preserves exact node positions when re-imported into Pointy Wizard. Ignored as a comment by the Volnux CLI.'
                  : 'No custom node positions yet — auto-layout will be used on re-import.'}
              </p>
            </div>
          </button>

          {broken && (
            <Callout tone="warning" title={`Pipeline has ${errorCount} lint error${errorCount === 1 ? '' : 's'}`}>
              You can still export the .pointy file as a work-in-progress, though the Volnux
              runtime will require errors to be resolved before execution.
            </Callout>
          )}

          {/* Live preview */}
          <div className="flex min-h-0 flex-col overflow-hidden rounded-[8px] border border-edge bg-bg-canvas">
            <div className="flex items-center gap-2 border-b border-edge bg-bg-raised px-3 py-2">
              <span className="font-mono text-[10.5px] text-primary">{downloadName}</span>
              <Chip tone={broken ? 'red' : warningCount > 0 ? 'amber' : 'green'}>
                {broken
                  ? `✕ ${errorCount} error${errorCount === 1 ? '' : 's'}`
                  : warningCount > 0
                    ? `⚠ ${warningCount} warning${warningCount === 1 ? '' : 's'}`
                    : '✓ valid'}
              </Chip>
              <span className="flex-1" />
              <span className="font-mono text-[9.5px] text-tertiary">
                {eventCount} event{eventCount === 1 ? '' : 's'} · {lines.length} lines ·{' '}
                {formatSize(exportedSource)}
              </span>
            </div>

            <div className="max-h-[260px] overflow-auto px-3 py-3">
              <pre className="font-mono text-[10.5px] leading-[17px]">
                {lines.map((line) => (
                  <div key={line.number} className="flex">
                    <span className="mr-4 w-6 shrink-0 select-none text-right text-tertiary">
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
          </div>
        </div>

        <footer className="flex shrink-0 items-center gap-2.5 border-t border-edge px-[22px] py-4">
          <Button kind="secondary" onClick={handleCopy}>
            {copied ? '✓ Copied' : '⧉ Copy source'}
          </Button>
          <span className="flex-1" />
          <Button kind="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" shortcut="⌘↵" onClick={handleDownload}>
            ↓ Download .pointy
          </Button>
        </footer>
      </div>
    </div>
  );
}
