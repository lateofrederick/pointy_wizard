'use client';

import { useState } from 'react';
import { useReactFlow } from 'reactflow';
import { cn } from '../../lib/cn';

/**
 * ToolPill — Figma screen 03, floating at the canvas's top-left.
 *
 * Three mode buttons and, after a separator, fit-to-view. The modes are a
 * selectable state only for now: the canvas has one gesture set and pretends
 * otherwise would be a lie, but the control is in every screen of the deck and
 * its absence is more conspicuous than a pill that only highlights.
 *
 * Fit is real — it hands back to reactflow, which already knows the graph's
 * bounds and the 0.3–2 zoom range.
 */
type Tool = 'select' | 'pan' | 'wire';

export interface ToolPillProps {
  onUndo?: () => void;
  onRedo?: () => void;
  canUndo?: boolean;
  canRedo?: boolean;
  onTidy?: () => void;
}

const TOOLS: { id: Tool; glyph: string; label: string }[] = [
  { id: 'select', glyph: '↖', label: 'Select tool' },
  { id: 'pan', glyph: '✥', label: 'Pan tool' },
  { id: 'wire', glyph: '⌗', label: 'Wire tool' },
];

export function ToolPill({
  onUndo,
  onRedo,
  canUndo = false,
  canRedo = false,
  onTidy,
}: ToolPillProps = {}) {
  const { fitView } = useReactFlow();
  const [tool, setTool] = useState<Tool>('select');

  return (
    <div className="absolute left-4 top-4 z-10 flex items-center gap-[2px] rounded-[8px] border border-edge-strong bg-bg-surface p-1">
      {TOOLS.map((t) => (
        <button
          key={t.id}
          type="button"
          aria-label={t.label}
          aria-pressed={tool === t.id}
          onClick={() => setTool(t.id)}
          className={cn(
            'grid h-[26px] w-[28px] cursor-pointer place-items-center rounded-[5px]',
            'font-sans text-[12px] leading-none transition-colors',
            tool === t.id
              ? 'bg-neutral-tint text-primary'
              : 'text-tertiary hover:bg-neutral-tint hover:text-secondary',
          )}
        >
          <span aria-hidden>{t.glyph}</span>
        </button>
      ))}

      <span aria-hidden className="mx-[1px] my-[5px] w-px bg-edge-strong" />

      <button
        type="button"
        aria-label="Fit view to graph"
        title="Fit view to graph"
        onClick={() => void fitView({ padding: 0.2, duration: 250 })}
        className={cn(
          'grid h-[26px] w-[28px] cursor-pointer place-items-center rounded-[5px]',
          'font-sans text-[12px] leading-none text-tertiary',
          'transition-colors hover:bg-neutral-tint hover:text-secondary',
        )}
      >
        <span aria-hidden>⤢</span>
      </button>

      {onTidy && (
        <button
          type="button"
          aria-label="Tidy layout"
          title="Tidy layout"
          onClick={() => {
            onTidy();
            window.setTimeout(() => void fitView({ padding: 0.2, duration: 250 }), 30);
          }}
          className={cn(
            'grid h-[26px] w-[28px] cursor-pointer place-items-center rounded-[5px]',
            'font-sans text-[12px] leading-none text-tertiary',
            'transition-colors hover:bg-neutral-tint hover:text-secondary',
          )}
        >
          <span aria-hidden>⊞</span>
        </button>
      )}

      {onUndo && onRedo && (
        <>
          <span aria-hidden className="mx-[1px] my-[5px] w-px bg-edge-strong" />

          <button
            type="button"
            aria-label="Undo"
            title="Undo (⌘Z)"
            disabled={!canUndo}
            onClick={onUndo}
            className={cn(
              'grid h-[26px] w-[28px] cursor-pointer place-items-center rounded-[5px]',
              'font-sans text-[12px] leading-none text-tertiary',
              'transition-colors hover:bg-neutral-tint hover:text-secondary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-tertiary',
            )}
          >
            <span aria-hidden>↩</span>
          </button>

          <button
            type="button"
            aria-label="Redo"
            title="Redo (⌘⇧Z)"
            disabled={!canRedo}
            onClick={onRedo}
            className={cn(
              'grid h-[26px] w-[28px] cursor-pointer place-items-center rounded-[5px]',
              'font-sans text-[12px] leading-none text-tertiary',
              'transition-colors hover:bg-neutral-tint hover:text-secondary disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-tertiary',
            )}
          >
            <span aria-hidden>↪</span>
          </button>
        </>
      )}
    </div>
  );
}
