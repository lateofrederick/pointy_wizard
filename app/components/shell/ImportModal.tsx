'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type PipelineSummary } from '../../lib/api';
import { cn } from '../../lib/cn';
import { lint } from '../../lib/pointy/lint';
import { reconcileLayout } from '../../lib/pointy/document';
import { tryParse } from '../../lib/pointy/parse';
import { events } from '../../lib/pointy/walk';
import type { PointyDocument } from '../../types/pointy';
import { Button, Callout, Chip, Field } from '../ui';

/**
 * Import .pointy pipeline modal — Figma screen 20 (`41:5374`) & Section 11 of ui-migration.md.
 *
 * Provides two input modes:
 *  1. File Upload (drag-and-drop or picker) supporting .pointy, .pty, and .txt files.
 *  2. Raw source paste into a monospace editor.
 *
 * Performs live AST validation via tryParse() and semantic linting via lint().
 * On successful submission, either calls onImportDoc (in-editor import) or
 * creates the pipeline via api.createPipeline and navigates to its URL.
 */

export interface ImportModalProps {
  onClose: () => void;
  /** Direct document receiver (e.g. from editor canvas). */
  onImportDoc?: (doc: PointyDocument, source: string) => void;
  /** Callback fired with the created pipeline summary. Defaults to navigating to /pipelines/[id]. */
  onSuccess?: (pipeline: PipelineSummary) => void;
  initialSource?: string;
  initialMode?: 'upload' | 'paste';
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

async function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') {
    return await file.text();
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read file'));
    reader.readAsText(file);
  });
}

export function ImportModal({
  onClose,
  onImportDoc,
  onSuccess,
  initialSource = '',
  initialMode = 'upload',
}: ImportModalProps) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<'upload' | 'paste'>(initialMode);
  const [source, setSource] = useState(initialSource);
  const [name, setName] = useState('');
  const [nameEdited, setNameEdited] = useState(false);
  const [uploadedFileName, setUploadedFileName] = useState<string | null>(null);
  const [uploadedFileSize, setUploadedFileSize] = useState<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);

  const trimmedSource = source.trim();

  const handleFile = useCallback(
    async (file: File) => {
      setApiError(null);
      try {
        const text = await readFileText(file);
        setSource(text);
        setUploadedFileName(file.name);
        setUploadedFileSize(file.size);

        if (!nameEdited) {
          const derived = file.name.replace(/\.(pointy|pty|txt)$/i, '') || 'imported';
          setName(derived);
        }
      } catch (e) {
        setApiError(e instanceof Error ? e.message : 'Could not read that file.');
      }
    },
    [nameEdited],
  );

  const handleSourceChange = useCallback(
    (nextSource: string) => {
      setSource(nextSource);
      setApiError(null);

      if (!nameEdited) {
        const headerMatch = /^#\s*([\w.-]+)\.pointy/m.exec(nextSource);
        if (headerMatch?.[1]) {
          setName(headerMatch[1]);
        }
      }
    },
    [nameEdited],
  );

  // Live AST & semantic validation
  const validation = useMemo(() => {
    if (!trimmedSource) {
      return { status: 'empty' as const };
    }

    const fallbackName = name.trim() || 'imported';
    const parsed = tryParse(trimmedSource, fallbackName);
    if (!parsed.ok) {
      return {
        status: 'parse-error' as const,
        error: parsed.error,
        line: parsed.line,
      };
    }

    const doc = reconcileLayout(parsed.doc);
    const diagnostics = lint(doc);
    // Raw `.pointy` files do not declare registry sources yet, so treat
    // `unresolved-namespace` as a non-blocking informational warning on import
    // while keeping structural/variable errors blocking.
    const blockingErrors = diagnostics.filter(
      (d) => d.severity === 'error' && d.code !== 'unresolved-namespace',
    );
    const nonBlockingDiagnostics = diagnostics.filter(
      (d) => d.severity === 'warning' || d.code === 'unresolved-namespace',
    );
    const broken = blockingErrors.length > 0;
    const eventCount = events(doc.chain).length;
    const hasEmbeddedLayout = Object.keys(doc.layout).length > 0;

    return {
      status: 'valid' as const,
      doc,
      diagnostics,
      blockingErrors,
      nonBlockingDiagnostics,
      broken,
      eventCount,
      hasEmbeddedLayout,
    };
  }, [trimmedSource, name]);

  const canImport =
    Boolean(trimmedSource) &&
    validation.status === 'valid' &&
    !validation.broken &&
    Boolean(name.trim() || (validation.status === 'valid' ? validation.doc.name : ''));

  const handleImport = useCallback(async () => {
    if (!canImport || validation.status !== 'valid') return;
    setBusy(true);
    setApiError(null);

    const pipelineName = name.trim() || validation.doc.name || 'imported';
    const finalDoc: PointyDocument = {
      ...validation.doc,
      name: pipelineName,
    };

    if (onImportDoc) {
      onImportDoc(finalDoc, trimmedSource);
      onClose();
      return;
    }

    try {
      const { pipeline } = await api.createPipeline({
        name: pipelineName,
        source: trimmedSource,
        layout: finalDoc.layout,
        definitions: finalDoc.definitions,
        sources: finalDoc.sources,
      });

      if (onSuccess) {
        onSuccess(pipeline);
      } else {
        router.push(`/pipelines/${pipeline.id}`);
      }
      onClose();
    } catch (e) {
      setApiError(e instanceof ApiError ? e.message : 'Could not import that pipeline.');
      setBusy(false);
    }
  }, [canImport, validation, name, trimmedSource, onImportDoc, onClose, onSuccess, router]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (canImport && !busy) {
          void handleImport();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, canImport, busy, handleImport]);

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
        aria-label="Import .pointy pipeline"
        className="flex max-h-full w-full max-w-[620px] flex-col overflow-hidden rounded-[10px] border border-edge bg-bg-surface shadow-modal"
      >
        <header className="flex shrink-0 items-center gap-3 border-b border-edge px-[22px] py-[18px]">
          <h2 className="font-sans text-[15px] font-medium text-primary">Import .pointy pipeline</h2>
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

        {/* Tab switcher */}
        <div className="flex border-b border-edge bg-bg-sunken/40 px-[22px] pt-2">
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'upload'}
            onClick={() => setMode('upload')}
            className={cn(
              'flex h-9 cursor-pointer items-center gap-2 border-b-2 px-3 font-sans text-[11.5px] font-medium transition-colors',
              mode === 'upload'
                ? 'border-primary text-primary'
                : 'border-transparent text-tertiary hover:text-secondary',
            )}
          >
            <span aria-hidden>↑</span>
            <span>Upload file</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'paste'}
            onClick={() => setMode('paste')}
            className={cn(
              'flex h-9 cursor-pointer items-center gap-2 border-b-2 px-3 font-sans text-[11.5px] font-medium transition-colors',
              mode === 'paste'
                ? 'border-primary text-primary'
                : 'border-transparent text-tertiary hover:text-secondary',
            )}
          >
            <span aria-hidden>📝</span>
            <span>Paste source</span>
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[22px] py-4">
          {mode === 'upload' ? (
            <div
              role="region"
              aria-label="File upload dropzone"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragEnter={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                setIsDragging(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file) void handleFile(file);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                'flex min-h-[140px] cursor-pointer flex-col items-center justify-center rounded-[8px] border-2 border-dashed p-6 text-center transition-colors',
                'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-seq',
                isDragging
                  ? 'border-primary bg-neutral-tint'
                  : 'border-edge bg-bg-raised hover:border-edge-strong hover:bg-bg-raised/80',
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pointy,.pty,.txt,text/plain"
                className="hidden"
                aria-label="Upload .pointy file"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleFile(file);
                }}
              />
              {uploadedFileName ? (
                <div className="flex flex-col items-center gap-1.5">
                  <span aria-hidden className="font-mono text-[16px] text-seq">
                    ◇
                  </span>
                  <p className="font-mono text-[12px] font-medium text-primary">{uploadedFileName}</p>
                  <p className="font-sans text-[10px] text-tertiary">
                    {uploadedFileSize !== null ? formatFileSize(uploadedFileSize) : ''} ·{' '}
                    {source.split('\n').length} lines · click or drop to replace
                  </p>
                </div>
              ) : (
                <div className="flex flex-col items-center gap-1.5">
                  <span aria-hidden className="font-sans text-[20px] text-tertiary">
                    ↑
                  </span>
                  <p className="font-sans text-[12px] font-medium text-primary">
                    Drag and drop your .pointy file here, or click to browse
                  </p>
                  <p className="font-sans text-[10px] text-tertiary">
                    Supports .pointy, .pty, or plain text files
                  </p>
                </div>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between">
                <label
                  htmlFor="pointy-paste-source"
                  className="font-sans text-[10.5px] leading-[19px] text-secondary"
                >
                  Pointy source code
                </label>
                {source && (
                  <div className="flex items-center gap-3">
                    <span className="font-mono text-[9.5px] text-tertiary">
                      {source.split('\n').length} lines · {source.length} chars
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setSource('');
                        setUploadedFileName(null);
                        setUploadedFileSize(null);
                        setApiError(null);
                      }}
                      className="cursor-pointer font-sans text-[10px] text-tertiary hover:text-primary hover:underline"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>
              <textarea
                id="pointy-paste-source"
                value={source}
                onChange={(e) => handleSourceChange(e.target.value)}
                placeholder={`# Paste your .pointy pipeline source here\n@version: "1.0.0"\n\nExtract -> Transform -> Load`}
                className={cn(
                  'h-[160px] w-full resize-none rounded-[6px] border border-edge bg-bg-canvas p-3',
                  'font-mono text-[11px] leading-relaxed text-code placeholder:text-tertiary/40',
                  'focus:border-seq focus:outline-none focus:ring-1 focus:ring-seq',
                )}
                spellCheck={false}
              />
            </div>
          )}

          <Field
            label="Pipeline name"
            value={name}
            onValueChange={(val) => {
              setName(val);
              setNameEdited(true);
            }}
            hint="Identifies the pipeline in your workspace"
          />

          {/* Validation Status */}
          <div className="flex flex-col gap-2">
            <span className="font-sans text-[10.5px] font-medium text-secondary">VALIDATION</span>

            {validation.status === 'empty' && (
              <div className="rounded-[6px] border border-edge bg-bg-sunken px-3 py-2.5 font-sans text-[10px] text-tertiary">
                Select a file or paste .pointy source code above to validate the pipeline.
              </div>
            )}

            {validation.status === 'parse-error' && (
              <Callout
                tone="error"
                title={`Syntax error${validation.line ? ` on line ${validation.line}` : ''}`}
              >
                {validation.error}
              </Callout>
            )}

            {validation.status === 'valid' && validation.broken && (
              <Callout tone="error" title="Semantic error in pipeline">
                {validation.blockingErrors[0]?.message ?? 'Pipeline contains errors.'}
              </Callout>
            )}

            {validation.status === 'valid' && !validation.broken && (
              <div className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2 rounded-[6px] border border-edge bg-bg-raised px-3 py-2">
                  <Chip tone="green">
                    ✓ Valid Pointy ({validation.eventCount} event{validation.eventCount === 1 ? '' : 's'})
                  </Chip>
                  {validation.hasEmbeddedLayout && (
                    <Chip tone="neutral">✓ Layout preserved</Chip>
                  )}
                  {validation.nonBlockingDiagnostics.length > 0 && (
                    <Chip tone="amber">
                      {validation.nonBlockingDiagnostics.length} warning
                      {validation.nonBlockingDiagnostics.length === 1 ? '' : 's'}
                    </Chip>
                  )}
                  <span className="font-sans text-[10px] text-tertiary">
                    Mode: {validation.doc.directives.mode ?? 'CFG'} · Ready to import
                  </span>
                </div>
                {validation.nonBlockingDiagnostics.length > 0 && (
                  <Callout tone="warning" title="Lint warning">
                    {validation.nonBlockingDiagnostics[0].message}
                  </Callout>
                )}
              </div>
            )}
          </div>

          {apiError && (
            <Callout tone="error" title="Import failed">
              {apiError}
            </Callout>
          )}
        </div>

        <footer className="flex shrink-0 items-center gap-3 border-t border-edge px-[22px] py-4">
          {validation.status === 'valid' && !validation.broken ? (
            <span className="font-sans text-[10px] text-secondary">
              {validation.eventCount} event{validation.eventCount === 1 ? '' : 's'} ready to import
            </span>
          ) : (
            <span className="font-sans text-[10px] text-tertiary">
              {validation.status === 'empty'
                ? 'No source provided'
                : 'Syntax errors must be fixed before importing'}
            </span>
          )}
          <span className="flex-1" />
          <Button kind="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            kind="primary"
            shortcut="⌘↵"
            disabled={!canImport || busy}
            onClick={handleImport}
          >
            {busy ? 'Importing…' : 'Import pipeline'}
          </Button>
        </footer>
      </div>
    </div>
  );
}
