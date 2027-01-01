'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactFlow, {
  Background,
  BackgroundVariant,
  useNodesState,
  useReactFlow,
  useStore,
  type Connection,
  type ConnectionLineComponentProps,
  type Edge,
  type Node,
  type NodeChange,
  type OnConnectStartParams,
} from 'reactflow';
import 'reactflow/dist/style.css';

import type { PointyDocumentStore } from '../../hooks/usePointyDocument';
import type { Chain } from '../../types/pointy';
import type { WireOperator } from '../../lib/pointy';
import {
  hasSuccessor,
  ungroupStatus,
  moveIntoGroupRefusal,
  addToGroupRefusal,
  groupHandle,
  removeFromGroupLabel,
} from '../../lib/pointy/edit';
import { nodes as chainNodes, events as chainEvents } from '../../lib/pointy/walk';
import type { Point } from '../../lib/pointy/geometry';
import { EventNode, type EventNodeData } from './EventNode';
import { BranchNode, type BranchNodeData } from './BranchNode';
import { GroupNode, type GroupNodeData } from './GroupNode';
import { ParallelNode, type ParallelNodeData } from './ParallelNode';
import { StagedNode, type StagedNodeData } from './StagedNode';
import { Wire, type WireData } from './Wire';
import { WirePopover } from './WirePopover';
import { EmptyState } from './EmptyState';
import { NodeContextMenu, type MenuItem } from './NodeContextMenu';
import { Notice } from './Notice';
import { ToolPill } from './ToolPill';
import { OperatorLegend } from './OperatorLegend';
import { viewport } from './viewportStore';
import { emitExpr } from '../../lib/pointy/emit';
import type { NodeState } from './nodeShared';
import { DRAG_MIME, type PaletteDragPayload } from './dragPayload';
import {
  PendingConnectionLine,
  branchPromotionHint,
  nextBranchDescriptor,
} from './PendingConnectionLine';
import { canvasClipboard, isTypingTarget } from './clipboard';

function toFlowPosition(
  screenPos: { x: number; y: number },
  screenToFlowPosition: (pos: { x: number; y: number }) => { x: number; y: number },
): { x: number; y: number } {
  try {
    return screenToFlowPosition(screenPos);
  } catch {
    return screenPos;
  }
}

const nodeTypes = {
  event: EventNode,
  branch: BranchNode,
  group: GroupNode,
  parallel: ParallelNode,
  staged: StagedNode,
};
const edgeTypes = { wire: Wire };

const GROUP_PAD = 18;
const GROUP_TOP_PAD = 30;
const NODE_W = 200;
const NODE_H = 82;

export interface NodeRunState {
  status: 'running' | 'ok' | 'failed';
  durationMs?: number;
}

export function Canvas({
  store,
  viewportKey,
  nodeRunStates,
}: {
  store: PointyDocumentStore;
  /** localStorage key for persisting pan & zoom across page reloads. */
  viewportKey?: string;
  /** Per-event execution state keyed by event name while in Run view. */
  nodeRunStates?: Record<string, NodeRunState>;
}) {
  const {
    doc,
    flow,
    diagnostics,
    selectedEventId,
    selectedWire,
    selectEvent,
    selectWire,
    moveNode,
    tidyLayout,
    patchEvent,
    stage,
    connect,
    discard,
    remove,
    wrap,
    ungroup,
    addToGroup,
    removeFromGroup,
    toBranch,
    addBranch,
    duplicate,
    addDefinition,
    changeRetry,
    notice,
    dismissNotice,
    changeWireOperator,
    disconnectWire,
    selectedEvent,
    undo,
    redo,
    canUndo,
    canRedo,
  } = store;

  const { screenToFlowPosition, zoomTo, fitView, setViewport } = useReactFlow();
  const [menu, setMenu] = useState<{ nodeId: string; x: number; y: number } | null>(null);
  const viewportRestoredRef = useRef(false);

  // Restore pan & zoom from before refresh so the canvas stays exactly where
  // the user left it (Excalidraw-style). Guarded by ref so it runs once per key.
  useEffect(() => {
    if (!viewportKey || viewportRestoredRef.current) return;
    viewportRestoredRef.current = true;
    try {
      const raw = localStorage.getItem(viewportKey);
      if (!raw) return;
      const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown; zoom?: unknown };
      if (
        typeof parsed.x === 'number' &&
        Number.isFinite(parsed.x) &&
        typeof parsed.y === 'number' &&
        Number.isFinite(parsed.y) &&
        typeof parsed.zoom === 'number' &&
        Number.isFinite(parsed.zoom) &&
        parsed.zoom >= 0.3 &&
        parsed.zoom <= 2
      ) {
        setViewport({ x: parsed.x, y: parsed.y, zoom: parsed.zoom }, { duration: 0 });
      }
    } catch {
      /* ignore malformed or unavailable storage */
    }
  }, [viewportKey, setViewport]);

  const onMoveEnd = useCallback(
    (_: unknown, vp: { x: number; y: number; zoom: number }) => {
      if (!viewportKey) return;
      try {
        localStorage.setItem(
          viewportKey,
          JSON.stringify({
            x: Math.round(vp.x * 10) / 10,
            y: Math.round(vp.y * 10) / 10,
            zoom: Math.round(vp.zoom * 1000) / 1000,
          }),
        );
      } catch {
        /* ignore private mode / quota errors */
      }
    },
    [viewportKey],
  );

  const pointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const isPointerOverRef = useRef(false);
  const pasteCountRef = useRef(1);
  const lastPastedCursorRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (!mod) return;

      if (isTypingTarget(e.target)) return;

      const key = e.key.toLowerCase();

      // Redo: ⌘⇧Z or ⌘Y
      if ((key === 'z' && e.shiftKey) || (key === 'y' && !e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        redo();
        return;
      }

      // Undo: ⌘Z
      if (key === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        undo();
        return;
      }

      // Copy: ⌘C
      if (key === 'c' && !e.shiftKey) {
        if (selectedEvent) {
          e.preventDefault();
          e.stopPropagation();
          const pos =
            flow.nodes.find((n) => n.id === selectedEvent.id)?.position ??
            doc.layout[selectedEvent.id];
          canvasClipboard.copy(selectedEvent, pos);
          pasteCountRef.current = 1;
          lastPastedCursorRef.current = null;
        }
        return;
      }

      // Paste: ⌘V
      if (key === 'v' && !e.shiftKey) {
        const payload = canvasClipboard.paste();
        if (payload) {
          e.preventDefault();
          e.stopPropagation();

          let pastePosition: { x: number; y: number };

          if (isPointerOverRef.current && pointerPosRef.current) {
            const flowPos = toFlowPosition(pointerPosRef.current, screenToFlowPosition);
            if (
              lastPastedCursorRef.current &&
              lastPastedCursorRef.current.x === pointerPosRef.current.x &&
              lastPastedCursorRef.current.y === pointerPosRef.current.y
            ) {
              const offset = 40 * pasteCountRef.current;
              pastePosition = {
                x: flowPos.x - NODE_W / 2 + offset,
                y: flowPos.y - NODE_H / 2 + offset,
              };
              pasteCountRef.current += 1;
            } else {
              lastPastedCursorRef.current = { ...pointerPosRef.current };
              pasteCountRef.current = 1;
              pastePosition = {
                x: flowPos.x - NODE_W / 2,
                y: flowPos.y - NODE_H / 2,
              };
            }
          } else {
            const basePos =
              payload.originalId
                ? (flow.nodes.find((n) => n.id === payload.originalId)?.position ??
                  doc.layout[payload.originalId] ??
                  payload.originalPosition)
                : payload.originalPosition;

            if (basePos) {
              const offset = 40 * pasteCountRef.current;
              pastePosition = {
                x: basePos.x + offset,
                y: basePos.y + offset,
              };
              pasteCountRef.current += 1;
            } else {
              pastePosition = { x: 200, y: 200 };
            }
          }

          stage(payload, pastePosition);
        }
        return;
      }

      // Duplicate: ⌘D
      if (key === 'd' && !e.shiftKey) {
        if (selectedEventId) {
          e.preventDefault();
          e.stopPropagation();
          duplicate(selectedEventId);
        }
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    undo,
    redo,
    selectedEvent,
    selectedEventId,
    flow.nodes,
    doc.layout,
    screenToFlowPosition,
    stage,
    duplicate,
  ]);

  /**
   * The selected wire's midpoint in flow coordinates — the popover's anchor.
   * The Wire component reports it (it is the one place holding the exact
   * geometry reactflow computed) through a layout effect, so nothing here
   * guesses handle positions twice.
   */
  const [wireMid, setWireMid] = useState<Point | null>(null);
  const onWireMidpoint = useCallback((point: Point) => setWireMid(point), []);

  /** Display name for a wire endpoint — the popover's header. */
  const nodeName = (id: string) => flow.nodes.find((n) => n.id === id)?.ref.name ?? id;

  /**
   * The top bar's zoom control lives outside ReactFlowProvider, so the live
   * viewport is published to the module store and the store's commands come
   * back through these handles. One direction per concern: reactflow stays the
   * only thing that actually moves the camera.
   */
  const liveZoom = useStore((s) => s.transform[2]);

  useEffect(() => {
    viewport.publish(liveZoom);
  }, [liveZoom]);

  useEffect(
    () =>
      viewport.register({
        zoomTo: (z) => void zoomTo(z, { duration: 120 }),
        fit: () => void fitView({ padding: 0.2, duration: 250 }),
      }),
    [zoomTo, fitView],
  );

  /**
   * Open the node menu at a point on screen, converted to canvas-relative so it
   * sits where the click was. Declared here because the node data built below
   * closes over it — the ⋮ button on a card opens the same menu as right-click.
   */
  const openMenuFor = useCallback((nodeId: string, clientX: number, clientY: number) => {
    const box = document.querySelector('.react-flow')?.getBoundingClientRect();
    setMenu({ nodeId, x: clientX - (box?.left ?? 0), y: clientY - (box?.top ?? 0) });
  }, []);

  const errorIds = useMemo(() => {
    const ids = new Set<string>();
    for (const d of diagnostics) {
      if (d.severity === 'error' && d.target.kind === 'event') ids.add(d.target.eventId);
    }
    return ids;
  }, [diagnostics]);

  const branchRows = useMemo(() => {
    const map = new Map<string, { descriptor: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9; label?: string }[]>();
    for (const node of chainNodes(doc.chain)) {
      if (node.kind === 'branch') {
        map.set(node.on.id, node.paths.map((p) => ({ descriptor: p.descriptor, label: p.label })));
      }
    }
    return map;
  }, [doc.chain]);

  /** Which events sit inside a `||` pair — the rule screen 17 enforces. */
  const inParallel = useMemo(() => {
    const ids = new Set<string>();
    for (const node of chainNodes(doc.chain)) {
      if (node.kind !== 'parallel') continue;
      for (const m of chainNodes(node)) {
        if (m.kind === 'event') ids.add(m.ref.id);
      }
    }
    return ids;
  }, [doc.chain]);

  const groupNodes = useMemo<Node<GroupNodeData>[]>(() => {
    const out: Node<GroupNodeData>[] = [];
    let i = 0;

    for (const node of chainNodes(doc.chain)) {
      if (node.kind !== 'group') continue;

      const memberIds = new Set<string>();
      for (const m of chainNodes(node)) {
        if (m.kind === 'event') memberIds.add(m.ref.id);
        if (m.kind === 'branch') memberIds.add(m.on.id);
      }

      const points = flow.nodes.filter((n) => memberIds.has(n.id)).map((n) => n.position);
      if (points.length === 0) continue;

      const minX = Math.min(...points.map((p) => p.x)) - GROUP_PAD;
      const minY = Math.min(...points.map((p) => p.y)) - GROUP_TOP_PAD;
      const maxX = Math.max(...points.map((p) => p.x + NODE_W)) + GROUP_PAD;
      const maxY = Math.max(...points.map((p) => p.y + NODE_H)) + GROUP_PAD;

      const attrs = node.attributes.length
        ? `[${node.attributes.map((a) => `${a.name}=${emitExpr(a.value)}`).join(', ')}]`
        : undefined;

      // The frame stays a drawing — not draggable, not selectable, and
      // right-click falls through to the pane: membership is structural, and
      // the member's own menu is where Ungroup lives.
      out.push({
        id: `group-${i++}`,
        type: 'group',
        position: { x: minX, y: minY },
        draggable: false,
        selectable: false,
        zIndex: 0,
        data: { label: '{ }', attributes: attrs, width: maxX - minX, height: maxY - minY },
      });
    }

    return out;
  }, [doc.chain, flow.nodes]);

  const parallelNodes = useMemo<Node<ParallelNodeData>[]>(() => {
    const out: Node<ParallelNodeData>[] = [];
    let i = 0;

    for (const node of chainNodes(doc.chain)) {
      if (node.kind !== 'parallel') continue;

      const memberIds = new Set<string>();
      for (const m of chainNodes(node)) {
        if (m.kind === 'event') memberIds.add(m.ref.id);
        if (m.kind === 'branch') memberIds.add(m.on.id);
      }

      const points = flow.nodes.filter((n) => memberIds.has(n.id)).map((n) => n.position);
      if (points.length === 0) continue;

      const padX = 22;
      const padTop = 34;
      const padBottom = 20;
      const minX = Math.min(...points.map((p) => p.x)) - padX;
      const minY = Math.min(...points.map((p) => p.y)) - padTop;
      const maxX = Math.max(...points.map((p) => p.x + NODE_W)) + padX;
      const maxY = Math.max(...points.map((p) => p.y + NODE_H)) + padBottom;

      // Compute horizontal swimlane dividers between distinct stacked rows
      const ys = [...new Set(points.map((p) => p.y))].sort((a, b) => a - b);
      const laneDividers: number[] = [];
      for (let k = 0; k < ys.length - 1; k++) {
        const midY = (ys[k] + NODE_H + ys[k + 1]) / 2;
        laneDividers.push(Math.round(midY - minY));
      }

      out.push({
        id: `parallel-${i++}`,
        type: 'parallel',
        position: { x: minX, y: minY },
        draggable: false,
        selectable: false,
        zIndex: 0,
        data: {
          memberCount: node.members.length,
          laneDividers,
          width: maxX - minX,
          height: maxY - minY,
        },
      });
    }

    return out;
  }, [doc.chain, flow.nodes]);

  /**
   * Sizes reactflow measured for each node, captured from the `dimensions`
   * changes it emits. `createNodeInternals` rebuilds its records from the
   * objects we hand it and drops any size it had measured itself, flipping
   * the node wrapper to `visibility: hidden` until the ResizeObserver cycle
   * completes — a window during which the mouseup of an in-flight click
   * retargets to the pane, which deselects. Stamping the last measured size
   * back onto every derived node keeps the wrapper visible through syncs, so
   * a click always lands on the node it started on.
   */
  const dimsRef = useRef(new Map<string, { width: number; height: number }>());

  /**
   * Pick whether an edge entering a branch node attaches to its left edge or
   * top edge based on relative node positions: left-to-right flows enter the
   * left edge cleanly; nodes stacked directly above enter the top edge.
   */
  const branchTargetHandle = useCallback(
    (sourceId: string, targetId: string): 'in-left' | 'in-top' | undefined => {
      if (!branchRows.has(targetId)) return undefined;
      const src = flow.nodes.find((n) => n.id === sourceId)?.position;
      const tgt = flow.nodes.find((n) => n.id === targetId)?.position;
      if (src && tgt && tgt.y - src.y > 110 && src.x > tgt.x - 100) {
        return 'in-top';
      }
      return 'in-left';
    },
    [branchRows, flow.nodes],
  );

  const branchIncomingSides = useMemo(() => {
    const map = new Map<string, { left: boolean; top: boolean }>();
    for (const e of flow.edges) {
      const handle = branchTargetHandle(e.source, e.target);
      if (!handle) continue;
      const cur = map.get(e.target) ?? { left: false, top: false };
      if (handle === 'in-top') cur.top = true;
      else cur.left = true;
      map.set(e.target, cur);
    }
    return map;
  }, [flow.edges, branchTargetHandle]);

  const derivedNodes = useMemo<Node[]>(() => {
    const eventNodes: Node[] = flow.nodes.map((n) => {
      if (n.staged) {
        return {
          id: n.id,
          type: 'staged',
          position: n.position,
          selected: n.id === selectedEventId,
          zIndex: 2,
          data: {
            ref: n.ref,
            onRename: (name: string) => patchEvent(n.id, { name }),
            onDiscard: () => discard(n.id),
          } satisfies StagedNodeData,
        };
      }

      const rows = branchRows.get(n.id);
      const runState = nodeRunStates?.[n.ref.name];
      const state: NodeState = errorIds.has(n.id)
        ? 'error'
        : runState
          ? runState.status
          : n.reused
            ? 'reused'
            : 'default';

      const status = runState
        ? runState.status === 'running'
          ? { tone: 'text-seq', text: '● running' }
          : runState.status === 'ok'
            ? {
                tone: 'text-keyword',
                text: runState.durationMs !== undefined ? `✓ ${runState.durationMs}ms` : '✓ ok',
              }
            : {
                tone: 'text-danger',
                text:
                  runState.durationMs !== undefined
                    ? `✕ failed ${runState.durationMs}ms`
                    : '✕ failed',
              }
        : undefined;

      if (rows) {
        return {
          id: n.id,
          type: 'branch',
          position: n.position,
          selected: n.id === selectedEventId,
          zIndex: 1,
          data: {
            ref: n.ref,
            state,
            status,
            rows,
            incomingSides: branchIncomingSides.get(n.id),
            onAddBranch: () => addBranch(n.id),
            onMenu: (x, y) => openMenuFor(n.id, x, y),
          } satisfies BranchNodeData,
        };
      }

      return {
        id: n.id,
        type: 'event',
        position: n.position,
        selected: n.id === selectedEventId,
        zIndex: 1,
        data: {
          ref: n.ref,
          state,
          status,
          accent: n.ref.meta ? 'bg-keyword/75' : n.ref.namespace === 'hub' ? 'bg-seq/75' : 'bg-edge-strong',
          onMenu: (x, y) => openMenuFor(n.id, x, y),
        } satisfies EventNodeData,
      };
    });

    const out = [...parallelNodes, ...groupNodes, ...eventNodes];

    for (const id of [...dimsRef.current.keys()]) {
      if (!out.some((n) => n.id === id)) dimsRef.current.delete(id);
    }
    for (const node of out) {
      const dims = dimsRef.current.get(node.id);
      if (dims) {
        node.width = dims.width;
        node.height = dims.height;
      }
    }

    return out;
  }, [
    flow.nodes,
    branchRows,
    errorIds,
    nodeRunStates,
    selectedEventId,
    groupNodes,
    parallelNodes,
    branchIncomingSides,
    patchEvent,
    discard,
    addBranch,
    openMenuFor,
  ]);

  /**
   * reactflow needs local node state for a drag to feel live — the node has to
   * follow the cursor frame by frame. The document is only written on drag end,
   * so `layout` gets one entry per gesture rather than one per mouse move.
   */
  const [rfNodes, setRfNodes, onNodesChangeInternal] = useNodesState(derivedNodes);

  useEffect(() => {
    setRfNodes(derivedNodes);
  }, [derivedNodes, setRfNodes]);

  const rfEdges = useMemo<Edge<WireData>[]>(
    () =>
      flow.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        sourceHandle: e.operator === 'branch' ? `d${e.descriptor}` : undefined,
        targetHandle: branchTargetHandle(e.source, e.target),
        type: 'wire',
        selected: selectedWire?.id === e.id,
        data: { operator: e.operator, descriptor: e.descriptor, onMidpoint: onWireMidpoint },
      })),
    [flow.edges, selectedWire, onWireMidpoint, branchTargetHandle],
  );

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => {
      onNodesChangeInternal(changes);
      for (const c of changes) {
        if (c.type === 'dimensions' && c.dimensions) dimsRef.current.set(c.id, c.dimensions);
        if (c.type === 'select') {
          if (c.selected) selectEvent(c.id);
          else if (c.id === selectedEventId) selectEvent(null);
        }
      }
    },
    [onNodesChangeInternal, selectEvent, selectedEventId],
  );

  /**
   * Commit the position when the drag ends.
   *
   * NOT from the `position` change stream: reactflow's final change carries
   * `dragging: false` but no `position`, so a guard on both never fired and
   * every drag was silently discarded on the next render. `onNodeDragStop`
   * hands over the node with its settled position, which is the fact we want.
   *
   * The third argument is every node in the drag, so a multi-selection moves
   * as one.
   */
  const onNodeDragStop = useCallback(
    (_: React.MouseEvent, node: Node, dragged: Node[]) => {
      for (const n of dragged?.length ? dragged : [node]) moveNode(n.id, n.position);
    },
    [moveNode],
  );

  /** A new connection is always sequential; the operator is changed after. */
  const onConnect = useCallback(
    (c: Connection) => {
      if (c.source && c.target) connect(c.source, c.target, 'seq');
    },
    [connect],
  );

  /**
   * Mid-drag branch promotion preview — screen 08 (node 25:2210).
   *
   * A second wire off an already-wired port PROMOTES the source on drop, so
   * the gesture has to say that before the drop happens. Decided once at
   * gesture start from the very facts `connect()` decides from —
   * `hasSuccessor` plus the next free descriptor — and cleared in
   * `onConnectEnd`, which reactflow fires on every release, whatever it lands
   * on. While the hint is set the stock connection line is swapped for the
   * dashed preview (wire + snap ring + pill).
   *
   * Only a drag that starts on a source (out) port can promise this: a wire
   * dragged backwards from a target port resolves its source on hover, which
   * connect() still judges correctly on drop.
   */
  const [pendingBranchHint, setPendingBranchHint] = useState<string | null>(null);

  const onConnectStart = useCallback(
    (_event: React.MouseEvent | React.TouchEvent, params: OnConnectStartParams) => {
      const sourceId = params.handleType === 'source' ? params.nodeId : null;
      const descriptor = sourceId
        ? nextBranchDescriptor(branchRows.get(sourceId), hasSuccessor(doc.chain, sourceId))
        : null;
      setPendingBranchHint(descriptor === null ? null : branchPromotionHint(descriptor));
    },
    [branchRows, doc.chain],
  );

  const onConnectEnd = useCallback(() => setPendingBranchHint(null), []);

  const renderPendingLine = useCallback(
    (props: ConnectionLineComponentProps) =>
      pendingBranchHint ? <PendingConnectionLine {...props} hint={pendingBranchHint} /> : null,
    [pendingBranchHint],
  );
  // undefined keeps reactflow's stock line; the component is identity-stable
  // for the length of a drag, so the preview does not remount mid-gesture.
  const connectionLineComponent = pendingBranchHint ? renderPendingLine : undefined;

  const onDrop = useCallback(
    (event: React.DragEvent) => {
      event.preventDefault();
      const raw = event.dataTransfer.getData(DRAG_MIME);
      if (!raw) return;

      const payload = JSON.parse(raw) as PaletteDragPayload;
      const point = screenToFlowPosition({ x: event.clientX, y: event.clientY });

      stage(
        {
          name: payload.name,
          namespace: payload.namespace,
          version: payload.version,
          attributes: [],
          meta: payload.meta,
          definitionId: payload.definitionId,
          category: payload.category,
        },
        // Drop point is the cursor; offset so the card is centred under it.
        { x: point.x - NODE_W / 2, y: point.y - NODE_H / 2 },
      );
    },
    [screenToFlowPosition, stage],
  );

  const menuItems = useMemo<MenuItem[]>(() => {
    if (!menu) return [];
    const id = menu.nodeId;
    const parallelMember = inParallel.has(id);
    // Event refs live on the document's own flow nodes, not on the derived
    // reactflow ones (where they sit under data).
    const ref = flow.nodes.find((n) => n.id === id)?.ref;
    const grouped = ungroupStatus(doc.chain, id);
    const close = <T,>(run: (nodeId: string) => T) => () => {
      run(id);
      setMenu(null);
    };

    /**
     * A second member: one item per existing group, named by its members
     * ("Add to { A, B }") — or a single greyed item saying why no group can
     * take this event, rather than offering a row that would no-op.
     * Absent entirely once the event is in a group (that's the Ungroup
     * slot) or when there is no group to add to.
     */
    const groups = chainNodes(doc.chain).filter(
      (n): n is Chain & { kind: 'group' } => n.kind === 'group',
    );
    const moveRefusal =
      groups.length > 0 && !grouped.inGroup ? moveIntoGroupRefusal(doc, id) : null;
    const addToItems: MenuItem[] =
      groups.length === 0 || grouped.inGroup
        ? []
        : moveRefusal
          ? [
              {
                id: 'add-to',
                label: 'Add to group',
                glyph: '{ }',
                disabledReason: moveRefusal,
              },
            ]
          : groups.map((g, i) => {
              const names = chainEvents(g).map((r) => r.name);
              const via = groupHandle(doc.chain!, g);
              return {
                id: `add-to-${i}`,
                label: `Add to { ${names.slice(0, 2).join(', ')}${names.length > 2 ? ', …' : ''} }`,
                glyph: '{ }',
                // The frame keeps its wiring, so the reason covers the
                // frame-side facts too (a fan frame, or an event that is not
                // wired to the frame's edge).
                disabledReason: via
                  ? addToGroupRefusal(doc, id, via) ?? undefined
                  : 'That group has no member to act through.',
                onSelect: close((nodeId) => {
                  if (via) addToGroup(nodeId, via);
                }),
              };
            });

    /**
     * "Remove from { A, B }" — one member leaves, the frame and the rest
     * stay. Only when the group has someone left after the exit: a lone
     * member is exactly what Ungroup dissolves, so the row would be a
     * second door to the same room.
     */
    const removeLabel = removeFromGroupLabel(doc.chain, id);
    const removeItems: MenuItem[] = removeLabel
      ? [
          {
            id: 'remove-from-group',
            label: `Remove from ${removeLabel}`,
            glyph: '{ }',
            onSelect: close(removeFromGroup),
          },
        ]
      : [];

    return [
      {
        id: 'define',
        label: 'Add event definition',
        shortcut: '⌘E',
        glyph: '✎',
        disabledReason:
          ref && ref.namespace !== 'local'
            ? `${ref.namespace}:: events are resolved from the registry, so their Python lives with the package.`
            : undefined,
        onSelect: close(addDefinition),
      },
      {
        id: 'branch',
        label: 'Convert to branch',
        glyph: '◆',
        onSelect: close(toBranch),
      },
      grouped.inGroup
        ? {
            id: 'group',
            label: 'Ungroup',
            shortcut: '⌘G',
            glyph: '{ }',
            disabledReason: grouped.refusal ?? undefined,
            onSelect: close(ungroup),
          }
        : {
            id: 'group',
            label: 'Wrap in group',
            shortcut: '⌘G',
            glyph: '{ }',
            // The one rule the canvas enforces rather than reports.
            disabledReason: parallelMember
              ? 'This event runs in a || parallel pair. A { } group is an orchestrator and cannot be a process — the parser rejects it.'
              : undefined,
            onSelect: close(wrap),
          },
      ...removeItems,
      ...addToItems,
      {
        id: 'retry',
        label: ref?.retry ? 'Retry set — adjust in the inspector' : 'Add retry (×2)',
        glyph: '↻',
        // 2 is the minimum a numeric retry may be; the stepper takes it further.
        disabledReason: ref?.retry ? 'This event already retries.' : undefined,
        onSelect: close((nodeId) => changeRetry(nodeId, 2)),
      },
      { id: '__sep', label: '' },
      {
        id: 'copy',
        label: 'Copy',
        shortcut: '⌘C',
        glyph: '📋',
        onSelect: close((nodeId) => {
          if (ref) {
            const pos = flow.nodes.find((n) => n.id === nodeId)?.position ?? doc.layout[nodeId];
            canvasClipboard.copy(ref, pos);
            pasteCountRef.current = 1;
            lastPastedCursorRef.current = null;
          }
        }),
      },
      {
        id: 'duplicate',
        label: 'Duplicate',
        shortcut: '⌘D',
        glyph: '⧉',
        onSelect: close(duplicate),
      },
      {
        id: 'delete',
        label: 'Delete node',
        shortcut: '⌫',
        glyph: '✕',
        destructive: true,
        onSelect: close(remove),
      },
    ];
  }, [
    menu,
    inParallel,
    doc,
    flow.nodes,
    remove,
    wrap,
    ungroup,
    addToGroup,
    removeFromGroup,
    toBranch,
    duplicate,
    addDefinition,
    changeRetry,
  ]);

  /** The menu's header: the event's name (the frame itself never opens one). */
  const menuTitle = flow.nodes.find((n) => n.id === menu?.nodeId)?.ref.name ?? 'Event';

  if (flow.nodes.length === 0) {
    return (
      <div
        className="relative h-full w-full"
        onPointerEnter={() => {
          isPointerOverRef.current = true;
        }}
        onPointerLeave={() => {
          isPointerOverRef.current = false;
        }}
        onPointerMove={(e) => {
          pointerPosRef.current = { x: e.clientX, y: e.clientY };
          isPointerOverRef.current = true;
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'copy';
        }}
        onDrop={onDrop}
      >
        <EmptyState />
        <ToolPill
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
        onTidy={tidyLayout}
      />
        <OperatorLegend />
        <Notice message={notice} onDismiss={dismissNotice} />
      </div>
    );
  }

  return (
    <div
      className="relative h-full w-full"
      onPointerEnter={() => {
        isPointerOverRef.current = true;
      }}
      onPointerLeave={() => {
        isPointerOverRef.current = false;
      }}
      onPointerMove={(e) => {
        pointerPosRef.current = { x: e.clientX, y: e.clientY };
        isPointerOverRef.current = true;
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={onDrop}
    >
      <ReactFlow
        nodes={rfNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onNodeDragStop={onNodeDragStop}
        onConnect={onConnect}
        onConnectStart={onConnectStart}
        onConnectEnd={onConnectEnd}
        connectionLineComponent={connectionLineComponent}
        onEdgeClick={(_, edge) =>
          selectWire({
            id: edge.id,
            source: edge.source,
            target: edge.target,
            operator: (edge.data as WireData)?.operator ?? 'seq',
          })
        }
        onNodeContextMenu={(e, node) => {
          e.preventDefault();
          openMenuFor(node.id, e.clientX, e.clientY);
          selectEvent(node.id);
        }}
        onNodeClick={(_, node) => {
          selectEvent(node.id);
        }}
        onPaneClick={() => {
          selectEvent(null);
          selectWire(null);
          setMenu(null);
        }}
        onMoveEnd={onMoveEnd}
        proOptions={{ hideAttribution: true }}
        minZoom={0.3}
        maxZoom={2}
        defaultViewport={{ x: 0, y: 0, zoom: 0.92 }}
        className="bg-bg-canvas"
      >
        {/* The dot grid reads off the theme token rather than a fixed grey, so it
            stays legible on both grounds. */}
        <Background
          variant={BackgroundVariant.Dots}
          gap={24}
          size={1.2}
          color="var(--canvas-dot)"
        />
      </ReactFlow>

      <ToolPill
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
        onTidy={tidyLayout}
      />
      <OperatorLegend />

      <Notice message={notice} onDismiss={dismissNotice} />

      {/* Screen 07: the wire operator popover, anchored to the selected wire's
          midpoint. Gated on the selection — pane click and Escape both clear
          it, which closes the popover with no separate open state to sync. */}
      {selectedWire && wireMid && (
        <WirePopover
          title={`${nodeName(selectedWire.source)} → ${nodeName(selectedWire.target)}`}
          operator={selectedWire.operator as WireOperator}
          anchor={wireMid}
          onSetOperator={(op) =>
            changeWireOperator(selectedWire.source, selectedWire.target, op)
          }
          onDelete={() => disconnectWire(selectedWire.source, selectedWire.target)}
          onClose={() => selectWire(null)}
        />
      )}

      {menu && (
        <NodeContextMenu
          title={menuTitle}
          items={menuItems}
          position={{ x: menu.x, y: menu.y }}
          onClose={() => setMenu(null)}
        />
      )}
    </div>
  );
}
