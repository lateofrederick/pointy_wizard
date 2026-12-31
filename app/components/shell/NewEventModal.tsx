'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../../lib/cn';
import { eventAvailable } from '../../lib/pointy';
import { scaffoldFor, TEMPLATES, type TemplateId } from '../../lib/definition/scaffolds';
import type { PointyDocumentStore } from '../../hooks/usePointyDocument';
import { DefinitionEditor } from '../editor/DefinitionEditor';
import { Button } from '../ui/Button';
import { Field } from '../ui/Field';

/**
 * New custom event — Figma screen "Wizard — New custom event" (17:526).
 *
 * The palette footer's ＋ button opens this dialog rather than dropping a
 * blank draft: naming, categorising and scaffolding are one gesture here,
 * so what lands on the canvas is a real event — named, attributed, already
 * linked to the Python file it ships with. The canvas-first route (drag the
 * blank tile, name it in place) stays for the cases where the name comes
 * last; this is the "configure in full" path StagedNode always promised.
 *
 * The scaffold preview is the contract: it renders the exact bytes Create
 * writes (scaffoldFor is the shared source), re-derived on every keystroke
 * — name in the class line, Result evaluation in the class body.
 */

const CATEGORIES = ['EXTRACT', 'TRANSFORM', 'AI & AGENTS'];
const EXECUTORS = ['THREADPOOL_EXECUTOR', 'PROCESS_EXECUTOR'];
const RESULT_EVALUATIONS = ['SUCCESS_ON_ALL_EVENTS_SUCCESS'];

type SelectId = 'category' | 'executor' | 'result';

/** The snake filename edit.ts derives — mirrored here for the preview header. */
function previewFilename(name: string): string {
  const base = name || 'NewEvent';
  return `${base.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[^A-Za-z0-9]+/g, '_').toLowerCase() || 'event'}.py`;
}

export function NewEventModal({ store, onClose }: { store: PointyDocumentStore; onClose: () => void }) {
  const [name, setName] = useState('');
  const [template, setTemplate] = useState<TemplateId>('blank');
  const [category, setCategory] = useState('AI & AGENTS');
  const [executor, setExecutor] = useState('THREADPOOL_EXECUTOR');
  const [resultEvaluation, setResultEvaluation] = useState('SUCCESS_ON_ALL_EVENTS_SUCCESS');
  const [retry, setRetry] = useState(0);
  const [placeOnCanvas, setPlaceOnCanvas] = useState(true);
  const [openSelect, setOpenSelect] = useState<SelectId | null>(null);

  const reason = useMemo(() => eventAvailable(store.doc, name), [store.doc, name]);
  const valid = reason === null;

  const meta = TEMPLATES.find((t) => t.id === template)!;

  // The preview class name falls back while the field is empty, so the
  // scaffold reads as an example, never as broken code.
  const className = valid ? name : 'NewEvent';

  // The scaffold regenerates while the form drives it; edits made after the
  // form settles are the editor's to keep. Any form change clears the
  // override, so the derivation and the editor never disagree.
  const generated = useMemo(
    () => scaffoldFor(template, className, { resultEvaluation }),
    [template, className, resultEvaluation],
  );
  const [override, setOverride] = useState<string | null>(null);
  useEffect(() => {
    setOverride(null);
  }, [generated]);
  const previewSource = override ?? generated;
  const filename = previewFilename(name);

  const create = () => {
    if (!valid) return;
    store.createCustomEvent({
      name,
      category,
      executor,
      resultEvaluation,
      retry: retry >= 2 ? retry : undefined,
      template,
      placeOnCanvas,
      source: previewSource,
    });
    onClose();
  };

  /**
   * Esc closes the popover first and the dialog second — one key, two depths.
   * ⌘↵ is Create, the shortcut the footer button wears.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openSelect) setOpenSelect(null);
        else onClose();
      }
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') create();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Clicking anywhere outside the open popover closes it.
  const selectArea = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!openSelect) return;
    const onDown = (e: MouseEvent) => {
      if (!selectArea.current?.contains(e.target as Node)) setOpenSelect(null);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [openSelect]);

  const optionsFor = (id: SelectId): { value: string; pick: (v: string) => void } => {
    switch (id) {
      case 'category':
        return { value: category, pick: setCategory };
      case 'executor':
        return { value: executor, pick: setExecutor };
      case 'result':
        return { value: resultEvaluation, pick: setResultEvaluation };
    }
  };

  return (
    // Click the scrim itself to close; clicks inside the dialog do not reach it.
    <div
      className="fixed inset-0 z-50 grid place-items-center bg-scrim p-6"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal
        aria-label="New custom event"
        className="flex max-h-full w-full max-w-[900px] flex-col overflow-hidden rounded-[10px] border border-edge bg-bg-surface shadow-modal"
      >
        {/* ---------- header ---------- */}
        <div className="flex items-center gap-2.5 border-b border-edge px-[22px] py-[18px]">
          <span className="font-sans text-[15px] font-medium text-primary">New custom event</span>
          <span className="rounded-[4px] bg-accent-tint px-[7px] py-[2px] font-mono text-[9px] text-accent">
            local
          </span>
          <span className="flex-1" />
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="cursor-pointer font-sans text-[12px] text-tertiary hover:text-primary"
          >
            ✕
          </button>
        </div>

        {/* ---------- START FROM ---------- */}
        <div className="flex flex-col gap-2.5 px-[22px] pb-[18px] pt-4">
          <span className="ds-section-label">START FROM</span>
          <div className="flex gap-2.5">
            {TEMPLATES.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={template === t.id}
                onClick={() => setTemplate(t.id)}
                className={cn(
                  'flex flex-1 cursor-pointer flex-col gap-[3px] rounded-[7px] border px-3 py-[11px] text-left',
                  template === t.id
                    ? 'border-primary bg-neutral-tint'
                    : 'border-edge bg-bg-raised hover:border-edge-strong',
                )}
              >
                <span className={cn('font-mono text-[12px]', t.glyphClass)}>{t.glyph}</span>
                <span className="font-sans text-[11px] font-medium text-primary">{t.name}</span>
                <span className="font-sans text-[9.5px] text-tertiary">{t.blurb}</span>
              </button>
            ))}
          </div>
        </div>

        {/* ---------- body: form + preview ---------- */}
        <div className="flex min-h-0 flex-1">
          <div ref={selectArea} className="flex w-[400px] shrink-0 flex-col px-[22px] py-[18px]">
            <span className="ds-section-label">IDENTITY</span>
            <div className="h-2.5" />
            <div className="relative flex flex-col gap-[18px]">
              <Field
                label="Event name"
                kind="text"
                value={name}
                onValueChange={setName}
                state={!valid ? 'error' : 'default'}
                hint={valid ? '✓ PascalCase · available in local registry' : `✕ ${reason}`}
              />
              <SelectField
                id="category"
                label="Category"
                value={category}
                options={CATEGORIES}
                openSelect={openSelect}
                setOpenSelect={setOpenSelect}
                onPick={optionsFor('category').pick}
              />
            </div>
            <div className="h-5" />
            <span className="ds-section-label">EXECUTION</span>
            <div className="h-2.5" />
            <div className="relative flex flex-col gap-[10px]">
              <SelectField
                id="executor"
                label="Executor"
                value={executor}
                options={EXECUTORS}
                openSelect={openSelect}
                setOpenSelect={setOpenSelect}
                onPick={optionsFor('executor').pick}
              />
              <SelectField
                id="result"
                label="Result evaluation"
                value={resultEvaluation}
                options={RESULT_EVALUATIONS}
                openSelect={openSelect}
                setOpenSelect={setOpenSelect}
                onPick={optionsFor('result').pick}
              />
              <Field
                label="Retry attempts"
                kind="stepper"
                value={retry}
                min={0}
                onValueChange={(v) => setRetry(Number(v))}
                state={retry === 1 ? 'error' : 'default'}
                hint="off · min 2 when set"
              />
            </div>
          </div>

          <div className="flex min-w-0 flex-1 flex-col px-[22px] py-[18px]">
            <div className="flex items-center gap-2">
              <span className="ds-section-label">SCAFFOLD PREVIEW</span>
              <span className="flex-1" />
              <span className="font-sans text-[9.5px] text-tertiary">updates as you type</span>
            </div>
            <div className="h-2.5" />
            {/**
              The preview IS the editor — the same Monaco DefinitionEditor the
              Definition tab runs, not a mock of one: a hand-drawn gutter and
              code column drift out of alignment the moment a line wraps or
              the panel scrolls, and a read-only look lied about being able to
              touch the code. What sits in this editor is what Create writes;
              the scaffold regenerates while the form drives it (the header
              note), and edits made after the form settles are kept — they
              ride to the file as `source`.
            */}
            <div className="flex h-[283px] min-h-0 flex-col overflow-hidden rounded-[8px] border border-edge bg-bg-sunken">
              <DefinitionEditor
                filename={filename}
                source={previewSource}
                eventName={valid ? name : undefined}
                onChange={(next) => setOverride(next)}
              />
            </div>
            <div className="h-3" />
            <span className="ds-section-label">WHAT THIS ADDS</span>
            <div className="h-1.5" />
            <div className="flex flex-col gap-2 rounded-[8px] border border-edge bg-bg-raised px-3 py-2.5">
              <span className="font-mono text-[10.5px] text-code">
                local::{name || 'NewEvent'}
                <span className="text-tertiary">[executor={executor}]</span>
                {retry >= 2 && <span className="text-retry"> * {retry}</span>}
              </span>
              {meta.descriptors.length > 0 && (
                <div className="flex items-center gap-1.5">
                  <span className="font-sans text-[9px] text-tertiary">descriptors</span>
                  {meta.descriptors.map((d) => (
                    <span
                      key={d}
                      className={cn(
                        'rounded-[5px] px-2 py-[3px] font-mono text-[9.6px]',
                        d === 0 ? 'bg-neutral-tint text-tertiary' : 'bg-danger-tint text-danger',
                      )}
                    >
                      {d}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ---------- footer ---------- */}
        <div className="flex items-center gap-3 border-t border-edge px-[22px] py-[15px]">
          {valid ? (
            <span className="flex items-center gap-1.5">
              <span className="font-sans text-[9px] text-keyword">✓</span>
              <span className="font-sans text-[10px] text-secondary">
                Contract satisfied · 1 file will be created
              </span>
            </span>
          ) : (
            <span className="flex items-center gap-1.5">
              <span className="font-sans text-[9px] text-danger">✕</span>
              <span className="font-sans text-[10px] text-danger">{reason}</span>
            </span>
          )}
          <span className="flex-1" />
          <button
            type="button"
            role="checkbox"
            aria-checked={placeOnCanvas}
            onClick={() => setPlaceOnCanvas((p) => !p)}
            className="flex cursor-pointer items-center gap-[7px]"
          >
            <span
              className={cn(
                'grid h-[14px] w-[14px] place-items-center rounded-[4px] font-sans text-[9px] font-medium',
                placeOnCanvas ? 'bg-action-primary text-action-primary-fg' : 'border border-edge-strong',
              )}
            >
              {placeOnCanvas ? '✓' : ''}
            </span>
            <span className="font-sans text-[10.5px] text-secondary">Place on canvas</span>
          </button>
          <Button kind="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button kind="primary" shortcut="⌘↵" disabled={!valid} onClick={create}>
            Create event
          </Button>
        </div>
      </div>
    </div>
  );
}

/**
 * A Field select plus its popover — the one option list component the app
 * needed and didn't have (PublishModal's selects point at the registry,
 * which isn't running, so they only "attempt"). Open one at a time; the
 * parent tracks which, so the options sit under their own field.
 */
function SelectField({
  id,
  label,
  value,
  options,
  openSelect,
  setOpenSelect,
  onPick,
}: {
  id: SelectId;
  label: string;
  value: string;
  options: string[];
  openSelect: SelectId | null;
  setOpenSelect: (id: SelectId | null) => void;
  onPick: (value: string) => void;
}) {
  const open = openSelect === id;
  return (
    <div className="relative">
      <Field
        label={label}
        kind="select"
        value={value}
        onOpenOptions={() => setOpenSelect(open ? null : id)}
      />
      {open && (
        <div className="absolute left-0 top-full z-10 mt-1 flex w-full flex-col rounded-[6px] border border-edge bg-bg-raised p-1 shadow-raised">
          {options.map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => {
                onPick(option);
                setOpenSelect(null);
              }}
              className={cn(
                'cursor-pointer rounded-[4px] px-2 py-1.5 text-left font-mono text-[11.5px] hover:bg-neutral-tint',
                option === value ? 'font-medium text-primary' : 'text-code',
              )}
            >
              {option}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
