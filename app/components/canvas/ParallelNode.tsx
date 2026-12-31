'use client';

import { memo } from 'react';
import type { NodeProps } from 'reactflow';

export interface ParallelNodeData {
  /** Number of concurrent process-pool lanes inside this `||` block. */
  memberCount: number;
  /** Relative Y offsets (inside the container) where subtle lane dividers sit. */
  laneDividers: number[];
  width: number;
  height: number;
}

/**
 * A `||` Parallel Process Pool block.
 *
 * Unlike a sequential arrow, `A || B` means A and B execute simultaneously in
 * a process pool. This container wraps the concurrent members in a solid
 * architectural block with left fork and right join sync rails and subtle
 * horizontal lane dividers between each parallel worker.
 */
function ParallelNodeImpl({ data }: NodeProps<ParallelNodeData>) {
  return (
    <div
      style={{ width: data.width, height: data.height }}
      className="pointer-events-none relative rounded-[12px] border border-flow/45 bg-flow/[0.04]"
    >
      {/* Left fork barrier & right join barrier rails */}
      <span
        aria-hidden
        className="absolute top-4 bottom-4 left-0 w-[3px] rounded-r bg-flow/75"
      />
      <span
        aria-hidden
        className="absolute top-4 right-0 bottom-4 w-[3px] rounded-l bg-flow/75"
      />

      {/* Horizontal swimlane dividers between stacked parallel members */}
      {data.laneDividers.map((y, i) => (
        <span
          key={i}
          aria-hidden
          style={{ top: y }}
          className="absolute right-3 left-3 border-t border-dashed border-flow/25"
        />
      ))}

      {/* Top header pill */}
      <div className="absolute -top-[11px] left-3 flex items-center gap-1.5 rounded-[5px] border border-flow/45 bg-bg-canvas px-2 py-[2px]">
        <span className="font-mono text-[9.5px] font-semibold text-flow">||</span>
        <span className="font-mono text-[9px] font-medium tracking-[0.5px] text-primary/90">
          PARALLEL POOL
        </span>
        <span className="font-mono text-[9px] text-tertiary">
          · {data.memberCount} {data.memberCount === 1 ? 'process' : 'processes'}
        </span>
      </div>
    </div>
  );
}

export const ParallelNode = memo(ParallelNodeImpl);
