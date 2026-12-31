import type { Chain, Descriptor, EventRef, PointyDocument } from '../../types/pointy';
import { entries, events, exits } from './walk';

/**
 * Derive the render model from the document.
 *
 * This is one-way: chain -> nodes+edges. Gestures mutate the document and the
 * view is re-derived. Nothing here is a store, and nothing downstream should
 * write back into these objects.
 *
 * Deliberately free of any reactflow import so the model layer stays testable
 * and the canvas library stays swappable. `flow.ts` shapes map onto reactflow's
 * `Node`/`Edge` at the component boundary in phase 3.
 */

/** The operator carried by a wire. This is the thing the old model had nowhere to put. */
export type WireOperator = 'seq' | 'pipe' | 'parallel' | 'branch' | 'group';

export interface FlowNode {
  id: string;
  ref: EventRef;
  position: { x: number; y: number };
  /** True when this occurrence is not the first of its event name (CFG reuse). */
  reused: boolean;
  /** On the canvas but not in the chain, so not yet part of the program. */
  staged: boolean;
}

export interface FlowEdge {
  id: string;
  source: string;
  target: string;
  operator: WireOperator;
  /** Set on branch wires only. */
  descriptor?: Descriptor;
  label?: string;
}

export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
}

const X0 = 70;
const Y0 = 130;
const COLUMN = 310;
const ROW = 170;

/**
 * Fallback placement for occurrences with no chain context (e.g. staged).
 */
function autoPosition(index: number): { x: number; y: number } {
  return { x: X0 + (index % 3) * COLUMN, y: Y0 + Math.floor(index / 3) * ROW };
}

/**
 * Deterministic, chain-aware left-to-right layered layout.
 *
 * Places sequential/pipe/parallel steps left-to-right, and fans branches and
 * concurrency groups vertically so newly parsed, imported, or tidied graphs
 * never tangle or wrap backwards across existing cards.
 */
export function computeChainLayout(
  doc: PointyDocument,
): Record<string, { x: number; y: number }> {
  const positions: Record<string, { x: number; y: number }> = {};

  function place(chain: Chain, col: number, row: number): { maxCol: number; rowsUsed: number } {
    switch (chain.kind) {
      case 'event':
        positions[chain.ref.id] = { x: X0 + col * COLUMN, y: Y0 + row * ROW };
        return { maxCol: col, rowsUsed: 1 };

      case 'seq':
      case 'pipe': {
        const left = place(chain.left, col, row);
        const right = place(chain.right, left.maxCol + 1, row);
        return {
          maxCol: right.maxCol,
          rowsUsed: Math.max(left.rowsUsed, right.rowsUsed),
        };
      }

      case 'parallel':
      case 'group': {
        let curRow = row;
        let maxCol = col;
        for (const member of chain.members) {
          const res = place(member, col, curRow);
          maxCol = Math.max(maxCol, res.maxCol);
          curRow += res.rowsUsed;
        }
        return { maxCol, rowsUsed: Math.max(1, curRow - row) };
      }

      case 'branch': {
        positions[chain.on.id] = { x: X0 + col * COLUMN, y: Y0 + row * ROW };
        let curRow = row;
        let maxCol = col;
        for (const p of chain.paths) {
          const res = place(p.body, col + 1, curRow);
          maxCol = Math.max(maxCol, res.maxCol);
          curRow += res.rowsUsed;
        }
        return { maxCol, rowsUsed: Math.max(1, curRow - row) };
      }
    }
  }

  let nextRow = 0;
  if (doc.chain) {
    const res = place(doc.chain, 0, 0);
    nextRow = res.rowsUsed;
  }

  doc.staged.forEach((ref, i) => {
    positions[ref.id] = { x: X0 + i * COLUMN, y: Y0 + nextRow * ROW };
  });

  return positions;
}

function wire(
  from: string[],
  to: string[],
  operator: WireOperator,
  extra?: { descriptor?: Descriptor; label?: string },
): FlowEdge[] {
  const out: FlowEdge[] = [];
  for (const source of from) {
    for (const target of to) {
      out.push({
        id: `${source}->${target}:${operator}${extra?.descriptor ?? ''}`,
        source,
        target,
        operator,
        ...extra,
      });
    }
  }
  return out;
}

function edgesOf(chain: Chain): FlowEdge[] {
  switch (chain.kind) {
    case 'event':
      return [];

    case 'seq':
    case 'pipe':
      return [
        ...edgesOf(chain.left),
        ...edgesOf(chain.right),
        ...wire(exits(chain.left), entries(chain.right), chain.kind === 'seq' ? 'seq' : 'pipe'),
      ];

    case 'parallel':
    case 'group':
      // Members run concurrently — no internal sequential wire between them.
      // Incoming wires fan into every member's entries and outgoing wires
      // converge from every member's exits; Canvas draws the `||` process-pool
      // block or `{ }` concurrency frame around them.
      return chain.members.flatMap(edgesOf);

    case 'branch':
      return chain.paths.flatMap((p) => [
        ...edgesOf(p.body),
        ...wire([chain.on.id], entries(p.body), 'branch', {
          descriptor: p.descriptor,
          label: p.label,
        }),
      ]);
  }
}

/**
 * Resolves node position from layout, trying exact id match first,
 * then occurrence key and name fallbacks, before auto-positioning.
 */
export function resolveNodePosition(
  layout: PointyDocument['layout'],
  ref: EventRef,
  occurrenceIndex: number,
  fallbackIndex: number,
  autoLayout?: Record<string, { x: number; y: number }>,
): { x: number; y: number } {
  // 1. Exact ID match
  if (layout[ref.id]) {
    return layout[ref.id];
  }

  // 2. Occurrence key fallbacks
  const occKey = `occ_${ref.namespace}__${ref.name}_${occurrenceIndex}`;
  if (layout[occKey]) {
    return layout[occKey];
  }

  const altOccKey = `${ref.namespace}::${ref.name}#${occurrenceIndex}`;
  if (layout[altOccKey]) {
    return layout[altOccKey];
  }

  const altOccKey2 = `${ref.namespace}::${ref.name}_${occurrenceIndex}`;
  if (layout[altOccKey2]) {
    return layout[altOccKey2];
  }

  // 3. Name-based fallback (for the first occurrence of an event)
  if (occurrenceIndex === 0) {
    const nsKey = `${ref.namespace}::${ref.name}`;
    if (layout[nsKey]) {
      return layout[nsKey];
    }

    if (layout[ref.name]) {
      return layout[ref.name];
    }
  }

  // 4. Chain-aware auto-layout fallback
  if (autoLayout?.[ref.id]) {
    return autoLayout[ref.id];
  }

  // 5. Default grid fallback
  return autoPosition(fallbackIndex);
}

export function chainToFlow(doc: PointyDocument): FlowGraph {
  const refs = events(doc.chain);
  const autoLayout = computeChainLayout(doc);

  const seen = new Set<string>();
  const occurrenceCounts = new Map<string, number>();

  const nodes: FlowNode[] = refs.map((ref, i) => {
    const key = `${ref.namespace}::${ref.name}`;
    const reused = seen.has(key);
    seen.add(key);

    const occIndex = occurrenceCounts.get(key) ?? 0;
    occurrenceCounts.set(key, occIndex + 1);

    return {
      id: ref.id,
      ref,
      position: resolveNodePosition(doc.layout, ref, occIndex, i, autoLayout),
      reused,
      staged: false,
    };
  });

  // Staged events are on the canvas but contribute no wires, because they are
  // not in the program yet.
  const stagedNodes: FlowNode[] = doc.staged.map((ref, i) => {
    const key = `${ref.namespace}::${ref.name}`;
    const occIndex = occurrenceCounts.get(key) ?? 0;
    occurrenceCounts.set(key, occIndex + 1);

    return {
      id: ref.id,
      ref,
      position: resolveNodePosition(doc.layout, ref, occIndex, refs.length + i, autoLayout),
      reused: false,
      staged: true,
    };
  });

  return {
    nodes: [...nodes, ...stagedNodes],
    edges: doc.chain ? edgesOf(doc.chain) : [],
  };
}
