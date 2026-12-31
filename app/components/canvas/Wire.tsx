'use client';

import { memo, useLayoutEffect } from 'react';
import { Position, type EdgeProps } from 'reactflow';
import type { Descriptor } from '../../types/pointy';
import { cn } from '../../lib/cn';
import type { WireOperator } from '../../lib/pointy/flow';
import { wireGeometry, wireMidpoint, type Point, type Side } from '../../lib/pointy/geometry';

export interface WireData {
  operator: WireOperator;
  descriptor?: Descriptor;
  selected?: boolean;
  /**
   * Hands this wire's midpoint (flow coordinates) up while it is selected, so
   * the popover can anchor to it. The Wire component is the one place that
   * knows the exact geometry — reactflow computes the handle points and hands
   * them in here, and Canvas sits above the pane where an overlay can float.
   */
  onMidpoint?: (point: Point) => void;
}

const SIDE: Record<Position, Side> = {
  [Position.Left]: 'left',
  [Position.Right]: 'right',
  [Position.Top]: 'top',
  [Position.Bottom]: 'bottom',
};

/**
 * Hue says what execution semantics the wire carries:
 *   seq      -> calm sky solid strand
 *   pipe     |-> violet conduit with animated stream flow + inline pill
 *   parallel ||  violet twin-track highway + inline pill
 *   branch   0/1/2..9 semantic descriptor-coded stepped elbow + diamond badge
 */
function strokeFor(operator: WireOperator, descriptor?: Descriptor): string {
  if (operator === 'branch') {
    if (descriptor === 0) return 'var(--syntax-keyword)';
    if (descriptor === 1) return 'var(--status-red)';
    return 'var(--syntax-template)';
  }
  switch (operator) {
    case 'pipe':
      return 'var(--op-stream)';
    case 'parallel':
      return 'var(--op-flow)';
    case 'seq':
    case 'group':
      return 'var(--op-seq)';
  }
}

function badgeTextFor(operator: WireOperator, descriptor?: Descriptor): string | null {
  switch (operator) {
    case 'pipe':
      return '|->';
    case 'parallel':
      return '||';
    case 'branch':
      return descriptor !== undefined ? `◆ ${descriptor}` : '◆';
    default:
      return null;
  }
}

/**
 * One edge component for every operator — sequential, streaming conduit,
 * parallel twin-track, and semantic descriptor-coded stepped branches.
 */
function WireImpl({
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
}: EdgeProps<WireData>) {
  const operator = data?.operator ?? 'seq';
  const descriptor = data?.descriptor;
  const stroke = strokeFor(operator, descriptor);
  const badge = badgeTextFor(operator, descriptor);

  const geo = wireGeometry({
    source: { x: sourceX, y: sourceY },
    target: { x: targetX, y: targetY },
    sourceSide: SIDE[sourcePosition],
    targetSide: SIDE[targetPosition],
    operator,
  });

  // The popover opens anchored to this wire's midpoint. A layout effect, so it
  // never paints one frame at the previous wire's anchor first; it re-fires
  // while a node drags because the handle points move with it.
  useLayoutEffect(() => {
    if (!selected) return;
    data?.onMidpoint?.(
      wireMidpoint({
        source: { x: sourceX, y: sourceY },
        target: { x: targetX, y: targetY },
        sourceSide: SIDE[sourcePosition],
        targetSide: SIDE[targetPosition],
        operator,
      }),
    );
  }, [
    selected,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    operator,
    data,
  ]);

  const width = selected ? 2.5 : 1.85;
  const isFailureBranch = operator === 'branch' && descriptor === 1;
  const badgeW = badge ? Math.max(26, badge.length * 6.8 + 10) : 0;
  // Float `|->` and `||` tags cleanly above the wire so the hollow pipe and
  // fork-join twin rails stay 100% unobstructed; keep branch badges centered.
  const badgeOffsetY = operator === 'parallel' ? -17 : operator === 'pipe' ? -14 : 0;
  const rig = operator === 'parallel' ? geo.parallelRig : null;

  return (
    <g
      className={cn('pointy-wire', selected && 'pointy-wire--selected')}
      style={{ '--wire-stroke': stroke } as React.CSSProperties}
    >
      {/* Invisible fat stroke so the wire is easy to click */}
      <path d={geo.path} stroke="transparent" strokeWidth={18} fill="none" />

      {operator === 'parallel' ? (
        rig ? (
          <>
            {/* Architectural fork-join twin-rail process pool */}
            <path
              d={rig.band}
              stroke={stroke}
              strokeWidth={14}
              strokeOpacity={selected ? 0.14 : 0.08}
              fill="none"
            />
            <path
              d={rig.stemIn}
              stroke={stroke}
              strokeWidth={width}
              strokeLinecap="round"
              fill="none"
            />
            <path
              d={rig.forkBar}
              stroke={stroke}
              strokeWidth={2}
              strokeLinecap="round"
              fill="none"
            />
            {rig.rails.map((d, i) => (
              <g key={i}>
                <path
                  d={d}
                  stroke={stroke}
                  strokeWidth={selected ? 2 : 1.5}
                  strokeOpacity={0.45}
                  strokeLinecap="round"
                  fill="none"
                />
                <path
                  d={d}
                  stroke={stroke}
                  strokeWidth={selected ? 2.2 : 1.8}
                  strokeDasharray="10 26"
                  strokeLinecap="round"
                  fill="none"
                  className="pointy-wire-parallel-pulse"
                />
              </g>
            ))}
            {rig.heads.map((h, i) => (
              <path key={i} d={h} fill={stroke} />
            ))}
            <path
              d={rig.joinBar}
              stroke={stroke}
              strokeWidth={2}
              strokeLinecap="round"
              fill="none"
            />
            <path
              d={rig.stemOut}
              stroke={stroke}
              strokeWidth={width}
              strokeLinecap="round"
              fill="none"
            />
          </>
        ) : (
          <>
            <path
              d={geo.path}
              stroke={stroke}
              strokeWidth={11}
              strokeOpacity={selected ? 0.16 : 0.09}
              strokeLinecap="round"
              fill="none"
            />
            {geo.lanes.map((d, i) => (
              <path
                key={i}
                d={d}
                stroke={stroke}
                strokeWidth={selected ? 2.1 : 1.75}
                strokeLinecap="round"
                fill="none"
              />
            ))}
            <path d={geo.head} fill={stroke} />
          </>
        )
      ) : operator === 'pipe' ? (
        <>
          {/* Hollow tubular streaming conduit: outer walls + canvas core + flowing data packets */}
          <path
            d={geo.path}
            stroke={stroke}
            strokeWidth={selected ? 8.5 : 7.5}
            strokeOpacity={selected ? 0.55 : 0.36}
            strokeLinecap="round"
            fill="none"
          />
          <path
            d={geo.path}
            stroke="var(--bg-canvas)"
            strokeWidth={selected ? 5.2 : 4.8}
            strokeLinecap="round"
            fill="none"
          />
          {/* Pipe-entry flange bar */}
          <path
            d={geo.originBar}
            stroke={stroke}
            strokeWidth={2.2}
            strokeLinecap="round"
            fill="none"
          />
          {/* Animated data packets streaming continuously down the hollow core */}
          <path
            d={geo.path}
            stroke={stroke}
            strokeWidth={2.4}
            strokeDasharray="3 11"
            strokeLinecap="round"
            fill="none"
            className="pointy-wire-stream"
          />
          <path d={geo.head} fill={stroke} />
        </>
      ) : (
        <>
          <path
            d={geo.path}
            stroke={stroke}
            strokeWidth={width}
            strokeDasharray={isFailureBranch ? '5 4' : undefined}
            strokeLinecap="round"
            fill="none"
          />
          <path d={geo.head} fill={stroke} />
        </>
      )}

      {/* Crisp inline/floating pill badge */}
      {badge && (
        <g transform={`translate(${geo.midpoint.x}, ${geo.midpoint.y + badgeOffsetY})`}>
          <rect
            x={-badgeW / 2}
            y={-8.5}
            width={badgeW}
            height={17}
            rx={4.5}
            fill="var(--bg-canvas)"
            stroke={stroke}
            strokeWidth={selected ? 1.4 : 0.9}
            strokeOpacity={selected ? 1 : 0.5}
          />
          <text
            x={0}
            y={0.5}
            textAnchor="middle"
            dominantBaseline="central"
            fill={stroke}
            fontSize={9}
            fontWeight={600}
            fontFamily="var(--font-dm-mono), ui-monospace, monospace"
          >
            {badge}
          </text>
        </g>
      )}
    </g>
  );
}

export const Wire = memo(WireImpl);
