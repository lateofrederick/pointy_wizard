import type {
  Attr,
  Chain,
  Descriptor,
  EventRef,
  Expr,
  PointyDocument,
} from '../../types/pointy';
import { entries, events, exits, mapEvents, nodes } from './walk';
import { scaffoldFor, type TemplateId } from '../definition/scaffolds';

/**
 * Chain surgery — the authoring operations.
 *
 * Phase 2 shipped the read side and the edits that leave structure alone. These
 * are the ones that restructure the program, and they are the reason the model
 * is a tree rather than an edge list: promoting a node to a branch is a local
 * rewrite here, and would be an ambiguous mess on a flat list of adjacencies.
 *
 * All pure. Every function returns a new document.
 */

let counter = 0;
export function newEventId(): string {
  counter += 1;
  return `e${Date.now().toString(36)}${counter.toString(36)}`;
}

/* ------------------------------------------------------------------ helpers */

/** Replace the event leaf with the given id by whatever `make` returns. */
function replaceEventLeaf(
  chain: Chain,
  id: string,
  make: (ref: EventRef) => Chain,
): Chain {
  switch (chain.kind) {
    case 'event':
      return chain.ref.id === id ? make(chain.ref) : chain;
    case 'seq':
    case 'pipe':
      return {
        ...chain,
        left: replaceEventLeaf(chain.left, id, make),
        right: replaceEventLeaf(chain.right, id, make),
      };
    case 'parallel':
    case 'group':
      return { ...chain, members: chain.members.map((m) => replaceEventLeaf(m, id, make)) };
    case 'branch':
      return {
        ...chain,
        paths: chain.paths.map((p) => ({ ...p, body: replaceEventLeaf(p.body, id, make) })),
      };
  }
}

function lastEventId(chain: Chain): string | undefined {
  switch (chain.kind) {
    case 'event':
      return chain.ref.id;
    case 'seq':
    case 'pipe':
      return lastEventId(chain.right);
    case 'parallel':
    case 'group':
      return chain.members.length ? lastEventId(chain.members[chain.members.length - 1]) : undefined;
    case 'branch':
      return chain.on.id;
  }
}

/**
 * Does anything already flow out of this event?
 *
 * A node has one flow-out port. Dragging a second wire from it is what promotes
 * it to a branch, so this is the test that decides between splice and promote.
 */
export function hasSuccessor(chain: Chain | null, id: string): boolean {
  if (!chain) return false;
  switch (chain.kind) {
    case 'event':
      return false;
    case 'seq':
    case 'pipe':
      return (
        lastEventId(chain.left) === id ||
        hasSuccessor(chain.left, id) ||
        hasSuccessor(chain.right, id)
      );
    case 'parallel':
    case 'group':
      return chain.members.some((m) => hasSuccessor(m, id));
    case 'branch':
      return chain.on.id === id || chain.paths.some((p) => hasSuccessor(p.body, id));
  }
}

/* -------------------------------------------------------------------- staging */

/** Drop an event on the canvas without connecting it (screen 06). */
/**
 * Put an event on the canvas.
 *
 * THE FIRST EVENT BECOMES THE CHAIN. A single event is a valid Pointy program,
 * and staging it instead would be a dead end: `connect` can only extend from
 * something already in the chain, so an empty document with only staged events
 * could never become a program at all. Everything after the first is staged
 * until a wire reaches it.
 */
export function stageEvent(
  doc: PointyDocument,
  ref: EventRef,
  position: { x: number; y: number },
): PointyDocument {
  const layout = { ...doc.layout, [ref.id]: position };
  let sources = doc.sources;
  if (ref.namespace !== 'local' && !sources.some((s) => s.namespace === ref.namespace)) {
    sources = [
      ...sources,
      {
        namespace: ref.namespace,
        package: ref.name,
        version: ref.version || 'latest',
      },
    ];
  }

  if (!doc.chain) return { ...doc, sources, chain: { kind: 'event', ref }, layout };

  return { ...doc, sources, staged: [...doc.staged, ref], layout };
}

export function updateStaged(
  doc: PointyDocument,
  id: string,
  patch: Partial<Omit<EventRef, 'id'>>,
): PointyDocument {
  return {
    ...doc,
    staged: doc.staged.map((s) => (s.id === id ? { ...s, ...patch } : s)),
  };
}

export function discardStaged(doc: PointyDocument, id: string): PointyDocument {
  const layout = { ...doc.layout };
  delete layout[id];
  return { ...doc, staged: doc.staged.filter((s) => s.id !== id), layout };
}

/* ----------------------------------------------------------------- connecting */

export interface ConnectResult {
  doc: PointyDocument;
  /** What the gesture actually did, so the UI can explain itself. */
  outcome: 'spliced' | 'promoted-to-branch' | 'new-traversal' | 'rejected';
  reason?: string;
}

/**
 * Draw a wire from `sourceId` to `targetId`.
 *
 * A new connection is always sequential — that is settled; the operator is
 * changed afterwards, never chosen at draw time.
 *
 * Three things can happen:
 *   - the source has no successor yet          -> splice the target in after it
 *   - the source already flows somewhere       -> promote it to a branch
 *   - the target is already in the chain       -> a second traversal (CFG only)
 */
export function connect(
  doc: PointyDocument,
  sourceId: string,
  targetId: string,
  operator: 'seq' | 'pipe' = 'seq',
): ConnectResult {
  if (sourceId === targetId) {
    return { doc, outcome: 'rejected', reason: 'An event cannot connect to itself.' };
  }

  // An empty document with two staged events is seeded by the first wire drawn
  // between them. Without this the document can never acquire a chain.
  if (!doc.chain) {
    const from = doc.staged.find((s) => s.id === sourceId);
    const to = doc.staged.find((s) => s.id === targetId);
    if (!from || !to) {
      return { doc, outcome: 'rejected', reason: 'Put both events on the canvas first.' };
    }
    return {
      doc: {
        ...doc,
        chain: {
          kind: operator,
          left: { kind: 'event', ref: from },
          right: { kind: 'event', ref: to },
        },
        staged: doc.staged.filter((s) => s.id !== sourceId && s.id !== targetId),
      },
      outcome: 'spliced',
    };
  }

  const inChain = new Map(events(doc.chain).map((e) => [e.id, e]));
  if (!inChain.has(sourceId)) {
    return {
      doc,
      outcome: 'rejected',
      // Naming the direction matters: the gesture is reversible and people
      // routinely draw it the other way round.
      reason: inChain.has(targetId)
        ? 'Wires run from an event in the pipeline outwards. Drag from the connected event to this one.'
        : 'Connect one of these to the pipeline first — a wire has to start from something that already runs.',
    };
  }

  const stagedRef = doc.staged.find((s) => s.id === targetId);
  const existing = inChain.get(targetId);

  // Connecting to an event already in the chain means running it again. Under
  // CFG that is legitimate — it is how loops and agent handoffs are expressed —
  // and it needs a *new occurrence*, because each traversal is discrete.
  let targetRef: EventRef;
  let outcome: ConnectResult['outcome'];

  if (stagedRef) {
    targetRef = stagedRef;
    outcome = 'spliced';
  } else if (existing) {
    if ((doc.directives.mode ?? 'CFG') === 'DAG') {
      return {
        doc,
        outcome: 'rejected',
        reason: `@mode: "DAG" forbids running ${existing.name} twice. Switch to CFG to allow reuse.`,
      };
    }
    targetRef = { ...existing, id: newEventId() };
    outcome = 'new-traversal';
  } else {
    return { doc, outcome: 'rejected', reason: 'Unknown target.' };
  }

  const promoting = hasSuccessor(doc.chain, sourceId);
  const chain = promoting
    ? promoteToBranchChain(doc.chain, sourceId, targetRef)
    : replaceEventLeaf(doc.chain, sourceId, (ref) => ({
        kind: operator,
        left: { kind: 'event', ref },
        right: { kind: 'event', ref: targetRef },
      }));

  const next: PointyDocument = {
    ...doc,
    chain,
    staged: doc.staged.filter((s) => s.id !== targetId),
    // A new traversal is a new node and needs somewhere to sit.
    layout:
      outcome === 'new-traversal'
        ? { ...doc.layout, [targetRef.id]: offsetFrom(doc.layout[targetId]) }
        : doc.layout,
  };

  return { doc: next, outcome: promoting ? 'promoted-to-branch' : outcome };
}

function offsetFrom(p?: { x: number; y: number }) {
  return p ? { x: p.x + 40, y: p.y + 40 } : { x: 120, y: 120 };
}

/**
 * Turn the event into a branch carrying its existing successor on descriptor 0
 * and the new target on 1.
 *
 * 0 is success and 1 is failure by convention, assigned by position. They are
 * never free text — a descriptor is an integer the runtime returns.
 */
function promoteToBranchChain(chain: Chain, eventId: string, newTarget: EventRef): Chain {
  const rewrite = (node: Chain): Chain => {
    if (node.kind === 'seq' || node.kind === 'pipe') {
      if (lastEventId(node.left) === eventId) {
        // Swapping the leaf for the branch keeps whatever preceded it intact,
        // whatever shape the left side happens to be.
        return replaceEventLeaf(node.left, eventId, (ref) => ({
          kind: 'branch',
          on: ref,
          paths: [
            { descriptor: 0, label: 'success', body: node.right },
            { descriptor: 1, label: 'failure', body: { kind: 'event', ref: newTarget } },
          ],
        }));
      }
      return { ...node, left: rewrite(node.left), right: rewrite(node.right) };
    }
    if (node.kind === 'parallel' || node.kind === 'group') {
      return { ...node, members: node.members.map(rewrite) };
    }
    if (node.kind === 'branch') {
      // Already a branch: the new wire becomes the next free descriptor.
      if (node.on.id === eventId) {
        const used = new Set(node.paths.map((p) => p.descriptor));
        const free = ([0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as Descriptor[]).find((d) => !used.has(d));
        if (free === undefined) return node; // capped at ten; lint explains why
        return {
          ...node,
          paths: [
            ...node.paths,
            { descriptor: free, body: { kind: 'event', ref: newTarget } },
          ],
        };
      }
      return { ...node, paths: node.paths.map((p) => ({ ...p, body: rewrite(p.body) })) };
    }
    return node;
  };

  return rewrite(chain);
}

/* ------------------------------------------------------------------ branches */

export function setBranchLabel(
  doc: PointyDocument,
  branchId: string,
  descriptor: Descriptor,
  label: string,
): PointyDocument {
  if (!doc.chain) return doc;
  const rewrite = (node: Chain): Chain => {
    if (node.kind === 'branch') {
      const paths =
        node.on.id === branchId
          ? node.paths.map((p) => (p.descriptor === descriptor ? { ...p, label } : p))
          : node.paths;
      return { ...node, paths: paths.map((p) => ({ ...p, body: rewrite(p.body) })) };
    }
    if (node.kind === 'seq' || node.kind === 'pipe') {
      return { ...node, left: rewrite(node.left), right: rewrite(node.right) };
    }
    if (node.kind === 'parallel' || node.kind === 'group') {
      return { ...node, members: node.members.map(rewrite) };
    }
    return node;
  };
  return { ...doc, chain: rewrite(doc.chain) };
}

/* ---------------------------------------------------------------- attributes */

export function setAttribute(
  doc: PointyDocument,
  eventId: string,
  name: string,
  value: Expr,
): PointyDocument {
  return patchRef(doc, eventId, (ref) => {
    const attributes = ref.attributes.some((a) => a.name === name)
      ? ref.attributes.map((a) => (a.name === name ? { name, value } : a))
      : [...ref.attributes, { name, value }];
    return { ...ref, attributes };
  });
}

export function removeAttribute(
  doc: PointyDocument,
  eventId: string,
  name: string,
): PointyDocument {
  return patchRef(doc, eventId, (ref) => ({
    ...ref,
    attributes: ref.attributes.filter((a) => a.name !== name),
  }));
}

export function renameAttribute(
  doc: PointyDocument,
  eventId: string,
  from: string,
  to: string,
): PointyDocument {
  return patchRef(doc, eventId, (ref) => ({
    ...ref,
    attributes: ref.attributes.map((a) => (a.name === from ? { ...a, name: to } : a)),
  }));
}

/** Retry is off, or at least 2 — there is no such thing as retrying once. */
export function setRetry(
  doc: PointyDocument,
  eventId: string,
  retry: number | 'default' | undefined,
): PointyDocument {
  return patchRef(doc, eventId, (ref) => ({ ...ref, retry }));
}

/** Edit an event wherever it lives — in the chain or still staged. */
function patchRef(
  doc: PointyDocument,
  eventId: string,
  fn: (ref: EventRef) => EventRef,
): PointyDocument {
  const staged = doc.staged.map((s) => (s.id === eventId ? fn(s) : s));
  const chain = doc.chain
    ? mapEvents(doc.chain, (ref) => (ref.id === eventId ? fn(ref) : ref))
    : null;
  return { ...doc, chain, staged };
}

/* -------------------------------------------------------------------- delete */

/**
 * Remove an event. Its successor takes its place, so the chain stays connected.
 * A branch subject cannot be removed this way — that would orphan every path.
 */
export function removeEvent(doc: PointyDocument, eventId: string): PointyDocument {
  if (doc.staged.some((s) => s.id === eventId)) return discardStaged(doc, eventId);
  if (!doc.chain) return doc;

  const prune = (node: Chain): Chain | null => {
    switch (node.kind) {
      case 'event':
        return node.ref.id === eventId ? null : node;
      case 'seq':
      case 'pipe': {
        const left = prune(node.left);
        const right = prune(node.right);
        if (left && right) return { ...node, left, right };
        return left ?? right;
      }
      case 'parallel':
      case 'group': {
        const members = node.members.map(prune).filter((m): m is Chain => m !== null);
        if (members.length === 0) return null;
        if (members.length === 1 && node.kind === 'parallel') return members[0];
        return { ...node, members };
      }
      case 'branch': {
        if (node.on.id === eventId) return node; // refuse: paths would be orphaned
        const paths = node.paths
          .map((p) => ({ ...p, body: prune(p.body) }))
          .filter((p): p is typeof p & { body: Chain } => p.body !== null);
        if (paths.length === 0) return { kind: 'event', ref: node.on };
        return { ...node, paths };
      }
    }
  };

  const chain = prune(doc.chain);
  const layout = { ...doc.layout };
  delete layout[eventId];
  return { ...doc, chain, layout };
}

/**
 * Delete a connection — the wire popover's "Delete connection".
 *
 * Wires are not stored anywhere: they are the shape of the chain tree
 * (`edgesOf` derives them), so removing one is a structural edit. The join the
 * wire came from goes away, and whatever left the program as a result comes
 * back as *staged* events on the canvas — the inverse of `connect`'s splice,
 * which pulls staged events in. Layout is kept, so the events do not jump, and
 * lint's `unconnected-event` warns they will not run, exactly as for any
 * staged node.
 *
 * Two kinds of wire cannot be cut alone, and are refused with the rule the way
 * other operations refuse rather than handed back a document that lies:
 *
 *   - a strand of a fan-out/fan-in join — a `{ }` group or `||` head on one
 *     side draws ONE wire per exit × entry from a single join node, so no
 *     individual strand exists to remove;
 *   - a `||` pair wire — it *is* the pair. Structural, not a relabelled
 *     connection (the same rule the Connection inspector states).
 *
 * Which side of the cut leaves the program is a size decision, because a
 * linear chain nests to the LEFT (`A -> B -> C` is `seq(seq(A,B),C)`): the
 * join that draws `A -> B` sits at the bottom of that nest, and keeping its
 * left arm would tear B out from under C and re-invent an `A -> C` wire that
 * nobody drew — the cut's tail then reads as "deleting the first wire also
 * deleted the rest". So the cut compares BOTH full sides — the join's own
 * arm plus whatever sits before/after it in the enclosing chain — and stages
 * the smaller one; on a tie the right side goes, matching end-of-chain cuts
 * returning "the tail to staging". The side that stays keeps its own
 * structure, so the connections inside it never move.
 *
 * A branch wire deletes its path and returns the path's events to staging. A
 * branch left on one path stays a branch: `single-path-branch` is the lint
 * warning `removeEvent` already produces for the same shape, so both ways of
 * removing a path land on one consistent model.
 */
export function disconnect(
  doc: PointyDocument,
  sourceId: string,
  targetId: string,
): StructuralResult {
  if (!doc.chain) return { doc, refused: 'Nothing to disconnect.' };

  const names = new Map(events(doc.chain).map((e) => [e.id, e.name]));
  if (!names.has(sourceId) || !names.has(targetId)) {
    return { doc, refused: 'That connection is not in the pipeline.' };
  }

  const count = (n: Chain) => events(n).length;

  let cut = false;
  let freed: EventRef[] = [];
  let refused: string | undefined;

  const fanReason = (outs: number, ins: number) =>
    `This join draws ${outs * ins} wires at once (a fan of ${outs} × ${ins}), ` +
    `so one cannot be deleted on its own. Delete one of the events instead.`;

  /**
   * Replace the node the wire lives in; leave everything else structurally
   * alone. `before`/`after` count the events sitting on this node's side of
   * every enclosing seq/pipe — the full picture the local join cannot see.
   * Cuts inside a group/branch/parallel member are judged within that member,
   * where its own first and last wires are the edges that exist.
   */
  const rewrite = (node: Chain, before: number, after: number): Chain => {
    switch (node.kind) {
      case 'seq':
      case 'pipe': {
        // `flow.ts` derives this join's wires as exits(left) × entries(right),
        // so the pair is a wire of THIS node iff it appears in that product.
        const outs = exits(node.left);
        const ins = entries(node.right);
        if (outs.includes(sourceId) && ins.includes(targetId)) {
          if (outs.length > 1 || ins.length > 1) {
            refused = fanReason(outs.length, ins.length);
            return node;
          }
          const leftSize = count(node.left) + before;
          const rightSize = count(node.right) + after;
          cut = true;
          // Stage the smaller side, tie to the right. Keeping one side whole
          // means the cut node is replaced by that arm and the parent chain
          // carries the survivors — no wire inside them ever changes.
          if (leftSize <= rightSize) {
            freed = events(node.left);
            return node.right;
          }
          freed = events(node.right);
          return node.left;
        }
        const rSize = count(node.right);
        return {
          ...node,
          left: rewrite(node.left, before, rSize + after),
          right: rewrite(node.right, before + count(node.left), after),
        };
      }

      case 'branch': {
        const hit = node.paths.findIndex(
          (p) => node.on.id === sourceId && entries(p.body).includes(targetId),
        );
        if (hit !== -1) {
          const ins = entries(node.paths[hit].body);
          if (ins.length > 1) {
            refused = fanReason(1, ins.length);
            return node;
          }
          cut = true;
          freed = events(node.paths[hit].body);
          const paths = node.paths.filter((_, i) => i !== hit);
          // The last path going takes the branch with it — the same rule
          // `removeEvent` applies when every path has been pruned.
          if (paths.length === 0) return { kind: 'event', ref: node.on };
          return { ...node, paths };
        }
        return { ...node, paths: node.paths.map((p) => ({ ...p, body: rewrite(p.body, 0, 0) })) };
      }

      case 'parallel': {
        const between = node.members.some(
          (m, i) =>
            i > 0 &&
            exits(node.members[i - 1]).includes(sourceId) &&
            entries(m).includes(targetId),
        );
        if (between) {
          refused =
            'A || pair is structural — its wire is the pair, not a connection ' +
            'between two events. Delete one of the events instead.';
          return node;
        }
        return { ...node, members: node.members.map((m) => rewrite(m, 0, 0)) };
      }

      case 'group':
        return { ...node, members: node.members.map((m) => rewrite(m, 0, 0)) };

      case 'event':
        return node;
    }
  };

  const chain = rewrite(doc.chain, 0, 0);
  if (refused) return { doc, refused };
  // Both events are live but no join drew this wire — a stale selection.
  // Refusing beats reporting a delete that changed nothing.
  if (!cut) return { doc, refused: 'That connection is not in the pipeline.' };

  const remaining = new Set(events(chain).map((e) => e.id));
  return {
    doc: {
      ...doc,
      chain,
      staged: [...doc.staged, ...freed.filter((r) => !remaining.has(r.id))],
    },
  };
}

/**
 * Flip a connection between a || pair and a sequence — the wire popover's
 * Parallel row, in both directions.
 *
 * `||` is structure, not a relabel: making a pair parallel rewrites the seq or
 * pipe node that joins them into a parallel node, and taking a pair out of `||`
 * rewrites the two adjacent members back into a seq or pipe node (any further
 * members of the pair stay parallel with the combined unit). The join is found
 * the same way `flow.ts` draws it — exits × entries — so the wire the user
 * clicked identifies the join it came from, fans included.
 *
 * A complex member is safe: `emit` wraps a non-atomic parallel member in
 * parens and the parser reads `(...)` back, so emit → parse → emit holds.
 * A `{ }` group inside a `||` pair trips lint's `group-in-parallel` — the rule
 * is reported, not silently applied, same as a retry below the minimum.
 */
export function setParallel(
  doc: PointyDocument,
  sourceId: string,
  targetId: string,
  operator: 'parallel' | 'seq' | 'pipe',
): StructuralResult {
  if (!doc.chain) return { doc, refused: 'Nothing is connected yet.' };

  const joinsPair = (outs: string[], ins: string[]) =>
    outs.includes(sourceId) && ins.includes(targetId);

  let changed = false;

  const rewrite = (node: Chain): Chain => {
    if (changed) return node;

    switch (node.kind) {
      case 'seq':
      case 'pipe': {
        if (operator === 'parallel' && joinsPair(exits(node.left), entries(node.right))) {
          changed = true;
          return { kind: 'parallel', members: [node.left, node.right] };
        }
        return { ...node, left: rewrite(node.left), right: rewrite(node.right) };
      }

      case 'parallel': {
        if (operator !== 'parallel') {
          for (let i = 0; i < node.members.length - 1; i += 1) {
            if (joinsPair(exits(node.members[i]), entries(node.members[i + 1]))) {
              changed = true;
              const combined: Chain = {
                kind: operator,
                left: node.members[i],
                right: node.members[i + 1],
              };
              const members = [
                ...node.members.slice(0, i),
                combined,
                ...node.members.slice(i + 2),
              ];
              return members.length === 1 ? members[0] : { kind: 'parallel', members };
            }
          }
        }
        return { ...node, members: node.members.map(rewrite) };
      }

      case 'group':
        return { ...node, members: node.members.map(rewrite) };

      case 'branch':
        return { ...node, paths: node.paths.map((p) => ({ ...p, body: rewrite(p.body) })) };

      case 'event':
        return node;
    }
  };

  const chain = rewrite(doc.chain);
  if (!changed) {
    return {
      doc,
      refused:
        operator === 'parallel'
          ? 'Only a sequential or streaming connection can become a || pair.'
          : 'Only a || pair can become a sequence.',
    };
  }
  return { doc: { ...doc, chain } };
}

/** Is this pair joined by a || adjacency rather than a seq/pipe wire? */
export function isParallelJoin(
  doc: PointyDocument,
  sourceId: string,
  targetId: string,
): boolean {
  if (!doc.chain) return false;
  let found = false;

  const walkChain = (node: Chain): void => {
    if (found) return;
    switch (node.kind) {
      case 'parallel':
        for (let i = 0; i < node.members.length - 1; i += 1) {
          if (
            exits(node.members[i]).includes(sourceId) &&
            entries(node.members[i + 1]).includes(targetId)
          ) {
            found = true;
            return;
          }
        }
        node.members.forEach(walkChain);
        return;
      case 'seq':
      case 'pipe':
        walkChain(node.left);
        walkChain(node.right);
        return;
      case 'group':
        node.members.forEach(walkChain);
        return;
      case 'branch':
        node.paths.forEach((p) => walkChain(p.body));
        return;
      case 'event':
        return;
    }
  };

  walkChain(doc.chain);
  return found;
}

/* ------------------------------------------------- structural context menu */

/** A fresh local event, ready to be named in place. */
export function blankEvent(name = 'NewEvent'): EventRef {
  return { id: newEventId(), name, namespace: 'local', attributes: [] };
}

/**
 * A blank event whose name is not already taken in this document.
 *
 * Identity is name + namespace, so two events both called `NewEvent` are the
 * SAME event appearing twice — which under CFG is a legitimate thing to write
 * and emphatically not what someone pressing "New custom event" twice meant.
 */
export function uniqueBlankEvent(doc: PointyDocument, base = 'NewEvent'): EventRef {
  const taken = new Set([
    ...(doc.chain ? events(doc.chain) : []).map((e) => e.name),
    ...doc.staged.map((s) => s.name),
  ]);

  if (!taken.has(base)) return blankEvent(base);
  for (let n = 2; ; n += 1) {
    if (!taken.has(`${base}${n}`)) return blankEvent(`${base}${n}`);
  }
}

export interface StructuralResult {
  doc: PointyDocument;
  /** The event the caller should select and, for a new one, focus for renaming. */
  focusId?: string;
  /** Set when nothing was changed, and why. */
  refused?: string;
}

/**
 * `{ Event }` — wrap one event in a concurrency group.
 *
 * A group is an orchestrator, so it may not appear inside a `||` pair; that is
 * the one structural rule the canvas refuses outright rather than reporting,
 * and the caller checks it before offering the action. Checked again here,
 * because a model operation should not rely on its caller's manners.
 */
export function wrapInGroup(doc: PointyDocument, eventId: string): StructuralResult {
  if (!doc.chain) return { doc, refused: 'Nothing to wrap.' };

  if (isInsideParallel(doc.chain, eventId)) {
    return {
      doc,
      refused:
        'This event runs in a || parallel pair. A { } group is an orchestrator and cannot be a process — the parser rejects it.',
    };
  }

  if (isDirectGroupMember(doc.chain, eventId)) {
    return { doc, refused: 'Already in a group.' };
  }

  const chain = replaceEventLeaf(doc.chain, eventId, (ref) => ({
    kind: 'group',
    members: [{ kind: 'event', ref }],
    attributes: [],
  }));

  return { doc: { ...doc, chain }, focusId: eventId };
}

/**
 * The inverse of wrapInGroup: dissolve the `{ }` around this event, keeping
 * what was inside.
 *
 * A pure wrapper dissolves to its member, and a multi-member group dissolves
 * to its members joined in sequence — the frame's job (holding them together)
 * is done by the chain again. That is the shape "Wrap in group" and "Add to
 * group" build, so wrap → add → ungroup returns every event to the chain in
 * order. A source-authored `{ A, B }[timeout=60]` carries meaning of its own:
 * its attributes are directives about the concurrency boundary, and
 * unwrapping them away would silently drop them — so attributes still refuse
 * with the reason, the same rule-the-canvas-enforces-says-why shape as every
 * other structural action here.
 */
export function ungroup(doc: PointyDocument, eventId: string): StructuralResult {
  if (!doc.chain) return { doc, refused: 'Nothing to ungroup.' };

  const group = findOwningGroup(doc.chain, eventId);
  if (!group) return { doc, refused: 'This event is not in a group.' };

  const refusal = ungroupRefusalForGroup(group);
  if (refusal) return { doc, refused: refusal };

  // The members take the group's slot in the chain — spliced into the
  // left-associated spine the way the parser reads `A -> B -> C`, so
  // emit → parse → emit holds wherever the frame sat.
  const chain = spliceReplace(doc.chain, group, group.members);
  if (!chain) return { doc, refused: 'This event is not in a group.' };
  return { doc: { ...doc, chain }, focusId: eventId };
}

/**
 * Move an event into `{ }` — how a frame grows past one event, without
 * moving a wire.
 *
 * `viaMemberId` identifies the target the way ungroup identifies its group:
 * through an event that lives inside it. Groups are structural and carry no
 * id of their own, and the menu already speaks member names ("Add to
 * { A, B }").
 *
 * The join is WIRING-NEUTRAL, the frame being a folder rather than a fan:
 * an event wired to the frame's edge merges into its sequence —
 * `{ Extract } -> Transform` plus add gives `{ Extract -> Transform }` —
 * and every wire reads the same before and after. addToGroupRefusal states
 * the two rules the canvas greys the row with: a frame whose members fan
 * (source-authored `{ A, B }`) cannot take anyone without rewiring, and
 * neither can an event that is not wired to the frame's edge. A branch head
 * at the frame's exit moves WHOLE, paths attached, because delete already
 * refuses to separate them.
 */
/**
 * Where an event could join a frame without moving a wire: directly after
 * it (the frame feeds it) or directly before (it feeds the frame), judged on
 * the spine units that hold the frame. A branch whose HEAD is the event
 * counts on the after side — branches move whole. Null when joining would
 * rewire the pipeline.
 */
function adjacencySide(
  chain: Chain,
  target: Chain & { kind: 'group' },
  eventId: string,
): 'after' | 'before' | null {
  const spine = spineOf(chain, target);
  if (!spine) return null;
  const after = spine.index + 1 < spine.units.length ? spine.units[spine.index + 1] : null;
  const before = spine.index > 0 ? spine.units[spine.index - 1] : null;
  const isBranchHead = (n: Chain): boolean => n.kind === 'branch' && n.on.id === eventId;
  const isEvent = (n: Chain): boolean => n.kind === 'event' && n.ref.id === eventId;

  if (
    after &&
    (isEvent(after) ||
      isBranchHead(after) ||
      ((after.kind === 'seq' || after.kind === 'pipe') &&
        entries(after).length === 1 &&
        entries(after)[0] === eventId))
  ) {
    return 'after';
  }
  if (
    before &&
    (isEvent(before) ||
      ((before.kind === 'seq' || before.kind === 'pipe') &&
        exits(before).length === 1 &&
        exits(before)[0] === eventId))
  ) {
    return 'before';
  }
  return null;
}

/**
 * Why this event cannot join this frame without moving a wire — the
 * event-side facts and the frame-side facts in one sentence each, shared by
 * addToGroup (which enforces them) and the menu (which greys the row and
 * prints the same sentence). A frame keeps its wiring, so the only events
 * that can join are the ones already wired to its edge.
 */
export function addToGroupRefusal(
  doc: PointyDocument,
  eventId: string,
  viaMemberId: string,
): string | null {
  const eventSide = moveIntoGroupRefusal(doc, eventId);
  if (eventSide) return eventSide;
  if (!doc.chain) return 'Nothing to add to.';

  const target = findOwningGroup(doc.chain, viaMemberId);
  if (!target) return 'That group is gone.';
  if (target.members.length > 1) {
    return 'Its members fan out of the frame — joining it would rewire the pipeline.';
  }
  if (!adjacencySide(doc.chain, target, eventId)) {
    return 'Only an event the frame directly feeds — or is directly fed by — can join without rewiring the pipeline.';
  }
  return null;
}

export function addToGroup(
  doc: PointyDocument,
  eventId: string,
  viaMemberId: string,
): StructuralResult {
  if (!doc.chain) return { doc, refused: 'Nothing to add to.' };

  const target = findOwningGroup(doc.chain, viaMemberId);
  if (!target) return { doc, refused: 'That group is gone.' };

  const owner = findOwningGroup(doc.chain, eventId);
  if (owner === target) return { doc, refused: 'Already in that group.' };

  const refusal = addToGroupRefusal(doc, eventId, viaMemberId);
  if (refusal) return { doc, refused: refusal };

  /**
   * Wiring-neutral join: the event merges into the frame's sequence —
   * `{ Extract } -> Transform` plus add gives `{ Extract -> Transform }` —
   * so every wire reads the same before and after. The frame is a folder,
   * not a fan; adjacencySide has already ruled out anything that would
   * rewire.
   */
  const side = adjacencySide(doc.chain, target, eventId);
  if (!side) return { doc, refused: 'Joining would rewire the pipeline.' };

  // What moves: the event leaf — or the whole branch when the event IS the
  // head (branches are units; a head without its paths is not a thing).
  const moving = nodes(doc.chain).find(
    (n) =>
      (n.kind === 'event' && n.ref.id === eventId) ||
      (n.kind === 'branch' && n.on.id === eventId),
  );
  if (!moving) return { doc, refused: 'That event is not in the chain.' };

  const rest = pruneSubtree(doc.chain, (n) => n === moving);
  if (!rest) return { doc, refused: 'The move would leave nothing behind.' };

  // Re-find in the pruned tree: pruning rebuilds the nodes on its path, so
  // the target's identity from the original chain may no longer be the one
  // sitting in `rest`. The handle still resolves it — the guard above
  // guarantees the group survived the prune.
  const target2 = findOwningGroup(rest, viaMemberId);
  if (!target2) return { doc, refused: 'That group is gone.' };

  const merged: Chain =
    side === 'after'
      ? { kind: 'seq', left: target2.members[0], right: moving }
      : { kind: 'seq', left: moving, right: target2.members[0] };
  const chain = replaceSubtree(rest, (n) => n === target2, {
    ...target2,
    members: [merged],
  });
  return { doc: { ...doc, chain }, focusId: eventId };
}

/**
 * Take one member out of `{ }` — the inverse of addToGroup, for undoing a
 * single "Add to { A }".
 *
 * The frame stays: the group keeps its remaining members, its attributes and
 * its place in the chain, and the removed event rejoins the chain beside it
 * — after the frame when it was the frame's exit-side event, before it when
 * it sat at the entry side — the same side it was wired on, so the wires
 * read the same before and after. Attributes are no obstacle, unlike
 * ungroup: they are directives about the boundary, and the boundary stays.
 * What leaves is the event leaf — or the whole branch when the event is a
 * branch head, since delete refuses to separate those — found anywhere in
 * the group's subtree, so a leaf inside a composite member (`{ A -> B, C }`)
 * leaves on its own and the member collapses around it by the same rules
 * removeEvent applies. An event that sits BETWEEN two members of a sequence
 * frame has no wire-neutral exit — either neighbour would rewire — so it
 * refuses, the way every structural action states its rule.
 */
export function removeFromGroup(doc: PointyDocument, eventId: string): StructuralResult {
  if (!doc.chain) return { doc, refused: 'Nothing to remove from.' };

  const group = findOwningGroup(doc.chain, eventId);
  if (!group) return { doc, refused: 'This event is not in a group.' };
  if (events(group).length < 2) {
    return { doc, refused: 'It is the only member — ungroup instead.' };
  }

  const moving = nodes(group).find(
    (n) =>
      (n.kind === 'event' && n.ref.id === eventId) ||
      (n.kind === 'branch' && n.on.id === eventId),
  );
  if (!moving) return { doc, refused: 'That event is not in the group.' };

  // Which side of the frame the event re-enters the chain on: the exit-side
  // event of a sequence member leaves after the frame, everything else
  // before it — the side it was wired on. A direct member of a fan frame has
  // both sides wired (the fan is the frame) and leaves after, as it always
  // has; the fan collapses either way.
  const directMember = group.members.some(
    (m) =>
      (m.kind === 'event' && m.ref.id === eventId) ||
      (m.kind === 'branch' && m.on.id === eventId),
  );
  const host = group.members.find((m) => subtreeHasEvent(m, eventId));
  const exitsLast =
    host &&
    (host.kind === 'seq' || host.kind === 'pipe') &&
    exits(host).length === 1 &&
    exits(host)[0] === eventId;
  const entriesFirst =
    host &&
    (host.kind === 'seq' || host.kind === 'pipe') &&
    entries(host).length === 1 &&
    entries(host)[0] === eventId;
  if (host && (host.kind === 'seq' || host.kind === 'pipe') && !exitsLast && !entriesFirst) {
    return {
      doc,
      refused:
        'It sits between two members of the frame — removing it would rewire them. Remove the frame with Ungroup instead.',
    };
  }

  const members = group.members
    .map((m) => pruneSubtree(m, (n) => n === moving))
    .filter((m): m is Chain => m !== null);
  if (members.length === 0) {
    return { doc, refused: 'The frame would go with it — ungroup instead.' };
  }

  // The frame stays where it was; the event rejoins on its wired side.
  const frame: Chain = { ...group, members };
  const chain =
    directMember || exitsLast
      ? spliceReplace(doc.chain, group, [frame, moving])
      : spliceReplace(doc.chain, group, [moving, frame]);
  if (!chain) return { doc, refused: 'That group is gone.' };
  return { doc: { ...doc, chain }, focusId: eventId };
}

/**
 * Why this event cannot move into ANY group — the event-side facts, shared
 * by addToGroup (which enforces them) and the menu (which greys the item
 * and prints this exact sentence).
 */
export function moveIntoGroupRefusal(doc: PointyDocument, eventId: string): string | null {
  if (doc.staged.some((s) => s.id === eventId)) {
    return 'Staged events have no place in the chain yet — wire it in first.';
  }
  if (!doc.chain) return 'Nothing to add to.';
  if (isInsideParallel(doc.chain, eventId)) {
    return 'A || member is half of a pair — the wire is the pair. Break the pair before moving it.';
  }
  if (findOwningGroup(doc.chain, eventId)) {
    return 'It is already inside a group — ungroup it first.';
  }
  return null;
}

/**
 * An event id whose nearest enclosing group is exactly this one — the handle
 * addToGroup takes. A direct member leaf always qualifies; source-authored
 * composite members (`{ A -> B, C }`) are searched event by event.
 */
export function groupHandle(
  chain: Chain,
  group: Chain & { kind: 'group' },
): string | undefined {
  for (const member of group.members) {
    if (member.kind === 'event') return member.ref.id;
    for (const r of events(member)) {
      if (findOwningGroup(chain, r.id) === group) return r.id;
    }
  }
  return undefined;
}

/**
 * Why this group cannot be unwrapped, or null when it can. Shared by ungroup
 * (which checks again, because a model op should not trust its caller) and
 * by the canvas, which greys the menu item and shows the same sentence.
 */
export function ungroupRefusalForGroup(group: Chain & { kind: 'group' }): string | null {
  if (group.attributes.length > 0) {
    return 'This group carries attributes — unwrapping it would drop them. Remove the attributes first.';
  }
  if (group.members.length > 1) {
    return `A { } with ${group.members.length} members draws their wires as a fan — unwrapping it would rewire the pipeline. Remove members one by one instead.`;
  }
  return null;
}

/**
 * What the canvas needs to draw the menu item: is this event inside a group
 * at all, and if so, can that group be unwrapped right now.
 */
export function ungroupStatus(
  chain: Chain | null,
  eventId: string,
): { inGroup: false } | { inGroup: true; refusal: string | null } {
  if (!chain) return { inGroup: false };
  const group = findOwningGroup(chain, eventId);
  if (!group) return { inGroup: false };
  return { inGroup: true, refusal: ungroupRefusalForGroup(group) };
}

/**
 * What the canvas needs for the "Remove from { … }" row: the owning group
 * named by its events, when this event can leave on its own — a frame
 * holding two or more events, since a lone member is exactly what Ungroup
 * dissolves. Null when the row has nothing to offer.
 */
export function removeFromGroupLabel(chain: Chain | null, eventId: string): string | null {
  if (!chain) return null;
  const group = findOwningGroup(chain, eventId);
  if (!group) return null;
  const names = group.members.flatMap((m) => events(m).map((r) => r.name));
  if (names.length < 2) return null;
  return `{ ${names.slice(0, 2).join(', ')}${names.length > 2 ? ', …' : ''} }`;
}

/**
 * The nearest group whose subtree contains this event — nearest first, so a
 * group nested inside a group resolves to the inner one, the one unwrap
 * would actually touch. Mirrors isDirectGroupMember's depth rules: a member
 * may be the event itself, or anything under it (a branch head, a branch
 * body, a leaf-level parallel).
 */
function findOwningGroup(chain: Chain, eventId: string): (Chain & { kind: 'group' }) | null {
  switch (chain.kind) {
    case 'group': {
      for (const member of chain.members) {
        const nested = findOwningGroup(member, eventId);
        if (nested) return nested;
      }
      return chain.members.some((m) => subtreeHasEvent(m, eventId)) ? chain : null;
    }
    case 'seq':
    case 'pipe':
      return findOwningGroup(chain.left, eventId) ?? findOwningGroup(chain.right, eventId);
    case 'parallel':
      for (const member of chain.members) {
        const found = findOwningGroup(member, eventId);
        if (found) return found;
      }
      return null;
    case 'branch':
      for (const path of chain.paths) {
        const found = findOwningGroup(path.body, eventId);
        if (found) return found;
      }
      return null;
    case 'event':
      return null;
  }
}

function subtreeHasEvent(chain: Chain | null, eventId: string): boolean {
  if (!chain) return false;
  switch (chain.kind) {
    case 'event':
      return chain.ref.id === eventId;
    case 'seq':
    case 'pipe':
      return subtreeHasEvent(chain.left, eventId) || subtreeHasEvent(chain.right, eventId);
    case 'parallel':
    case 'group':
      return chain.members.some((m) => subtreeHasEvent(m, eventId));
    case 'branch':
      return (
        chain.on.id === eventId || chain.paths.some((p) => subtreeHasEvent(p.body, eventId))
      );
  }
}

/**
 * Replace the subtree for which `match` holds, once — the first hit wins,
 * and an unmatched tree comes back identity-equal (returning `chain` itself,
 * not a copy), so callers can assert nothing moved.
 */
function replaceSubtree(
  chain: Chain,
  match: (node: Chain) => boolean,
  replacement: Chain,
): Chain {
  if (match(chain)) return replacement;
  switch (chain.kind) {
    case 'event':
      return chain;
    case 'seq':
    case 'pipe': {
      const left = replaceSubtree(chain.left, match, replacement);
      const right = replaceSubtree(chain.right, match, replacement);
      if (left === chain.left && right === chain.right) return chain;
      return { ...chain, left, right };
    }
    case 'parallel':
    case 'group': {
      let changed = false;
      const members = chain.members.map((m) => {
        const next = replaceSubtree(m, match, replacement);
        if (next !== m) changed = true;
        return next;
      });
      return changed ? { ...chain, members } : chain;
    }
    case 'branch': {
      let changed = false;
      const paths = chain.paths.map((p) => {
        const body = replaceSubtree(p.body, match, replacement);
        if (body !== p.body) changed = true;
        return { ...p, body };
      });
      return changed ? { ...chain, paths } : chain;
    }
  }
}

/**
 * Flatten a seq/pipe spine into its units in order, `ops[i]` the join
 * between unit i and i+1. A non-spine chain is a single unit.
 */
function flattenSpine(
  chain: Chain,
): { units: Chain[]; ops: ('seq' | 'pipe')[] } {
  const units: Chain[] = [];
  const ops: ('seq' | 'pipe')[] = [];
  const walk = (n: Chain): void => {
    if (n.kind === 'seq' || n.kind === 'pipe') {
      walk(n.left);
      ops.push(n.kind);
      walk(n.right);
    } else {
      units.push(n);
    }
  };
  walk(chain);
  return { units, ops };
}

/**
 * The spine units that hold `target`, with its index — searching through
 * group/parallel members and branch bodies, since a frame may sit nested.
 * Null when the target is not in this chain.
 */
function spineOf(
  chain: Chain,
  target: Chain,
): { units: Chain[]; ops: ('seq' | 'pipe')[]; index: number } | null {
  if (chain === target) return { units: [chain], ops: [], index: 0 };
  if (chain.kind === 'seq' || chain.kind === 'pipe') {
    const { units, ops } = flattenSpine(chain);
    const index = units.indexOf(target);
    if (index !== -1) return { units, ops, index };
    for (const unit of units) {
      const found = spineOf(unit, target);
      if (found) return found;
    }
    return null;
  }
  switch (chain.kind) {
    case 'group':
    case 'parallel':
      for (const member of chain.members) {
        const found = spineOf(member, target);
        if (found) return found;
      }
      return null;
    case 'branch':
      for (const path of chain.paths) {
        const found = spineOf(path.body, target);
        if (found) return found;
      }
      return null;
    case 'event':
      return null;
  }
}

/**
 * Re-fold a run of units into the left-associated spine the parser reads:
 * `A -> B -> C` is `seq(seq(A,B),C)`, and `emit` only round-trips that shape
 * (a right-nested arm renders inline — `-> { A } -> B` — and re-parses as a
 * different tree). `ops[i]` is the join between unit i and i+1; a missing
 * entry folds as `seq`.
 */
function refoldSpine(units: Chain[], ops: ('seq' | 'pipe')[]): Chain {
  return units.slice(1).reduce<Chain>(
    (acc, unit, i) => ({ kind: ops[i] ?? 'seq', left: acc, right: unit }),
    units[0],
  );
}

/**
 * Replace one node in the chain with a RUN of nodes, spliced into the
 * left-associated spine at its position — the structural inverse of pulling
 * a run out. Swapping a node for a `seq` in place would nest to the right
 * where the parser nests left (see refoldSpine), so the spine holding the
 * target is flattened to its units, the run takes the target's slot, and
 * the whole spine re-folds. A run member that is itself a seq/pipe flattens
 * into the spine too, so the fold stays canonical. Joins the run introduces
 * carry the operator of the join the target had to its successor — one run,
 * one continued op — and fold as `seq` when the target ended the chain.
 * Returns null when the target is not in this chain.
 */
function spliceReplace(chain: Chain, target: Chain, replacements: Chain[]): Chain | null {
  if (chain === target) {
    const run = flattenSpineRun(replacements);
    return refoldSpine(run.units, run.ops);
  }
  switch (chain.kind) {
    case 'seq':
    case 'pipe': {
      const { units, ops } = flattenSpine(chain);
      const at = units.indexOf(target);
      if (at !== -1) {
        const run = flattenSpineRun(replacements);
        units.splice(at, 1, ...run.units);
        if (at < ops.length) {
          // the join target had to its successor now leaves the run's end
          ops.splice(at, 1, ...run.ops, ops[at]);
        } else {
          ops.push(...run.ops);
        }
        return refoldSpine(units, ops);
      }
      for (let i = 0; i < units.length; i++) {
        const spliced = spliceReplace(units[i], target, replacements);
        if (spliced) {
          units[i] = spliced;
          return refoldSpine(units, ops);
        }
      }
      return null;
    }
    case 'group':
    case 'parallel': {
      for (let i = 0; i < chain.members.length; i++) {
        const spliced = spliceReplace(chain.members[i], target, replacements);
        if (spliced) {
          const members = [...chain.members];
          members[i] = spliced;
          return { ...chain, members };
        }
      }
      return null;
    }
    case 'branch': {
      for (let i = 0; i < chain.paths.length; i++) {
        const spliced = spliceReplace(chain.paths[i].body, target, replacements);
        if (spliced) {
          const paths = [...chain.paths];
          paths[i] = { ...paths[i], body: spliced };
          return { ...chain, paths };
        }
      }
      return null;
    }
    case 'event':
      return null;
  }
}

/** Flatten a run of replacements into spine units + their internal joins. */
function flattenSpineRun(replacements: Chain[]): {
  units: Chain[];
  ops: ('seq' | 'pipe')[];
} {
  const units: Chain[] = [];
  const ops: ('seq' | 'pipe')[] = [];
  for (const replacement of replacements) {
    const { units: runUnits, ops: runOps } = flattenSpine(replacement);
    if (units.length > 0) ops.push('seq');
    units.push(...runUnits);
    ops.push(...runOps);
  }
  return { units, ops };
}

/**
 * The inverse shaping of replaceSubtree: delete the subtree for which
 * `match` holds and splice its neighbours together. The collapse rules are
 * removeEvent's, deliberately — moving an event out must leave exactly the
 * structure deleting it would, only without the absence (an empty group
 * goes, a lone parallel pair collapses to its member, a group of one stays
 * a group, a branch that loses all its paths falls back to its head event).
 */
function pruneSubtree(chain: Chain, match: (node: Chain) => boolean): Chain | null {
  if (match(chain)) return null;
  switch (chain.kind) {
    case 'event':
      return chain;
    case 'seq':
    case 'pipe': {
      const left = pruneSubtree(chain.left, match);
      const right = pruneSubtree(chain.right, match);
      if (left && right) return { ...chain, left, right };
      return left ?? right;
    }
    case 'parallel':
    case 'group': {
      const members = chain.members
        .map((m) => pruneSubtree(m, match))
        .filter((m): m is Chain => m !== null);
      if (members.length === 0) return null;
      if (members.length === 1 && chain.kind === 'parallel') return members[0];
      return { ...chain, members };
    }
    case 'branch': {
      const paths = chain.paths
        .map((p) => {
          const body = pruneSubtree(p.body, match);
          return body ? { ...p, body } : null;
        })
        .filter((p): p is NonNullable<typeof p> => p !== null);
      if (paths.length === 0) return { kind: 'event', ref: chain.on };
      return { ...chain, paths };
    }
  }
}

/**
 * Turn an event into a branch.
 *
 * Descriptors are integers assigned by position: whatever already followed the
 * event becomes 0 (success) and a new event becomes 1 (failure). An event with
 * no successor has nothing to put on 0, and a branch with one path is a lint
 * error, so that case is refused with the reason rather than producing an
 * invalid program.
 */
export function convertToBranch(doc: PointyDocument, eventId: string): StructuralResult {
  if (!doc.chain) return { doc, refused: 'Nothing to convert.' };

  if (isBranchOn(doc.chain, eventId)) {
    return { doc, refused: 'Already a branch. Use ＋ add branch for another path.' };
  }

  if (!hasSuccessor(doc.chain, eventId)) {
    return {
      doc,
      refused:
        'Connect this event to the next one first. A branch needs something on descriptor 0 — a single-path branch is not valid Pointy.',
    };
  }

  const failure = blankEvent('OnFailure');
  const chain = promoteToBranchChain(doc.chain, eventId, failure);

  return {
    doc: { ...doc, chain, layout: withOffsetFrom(doc.layout, eventId, failure.id, 0, 120) },
    focusId: failure.id,
  };
}

/**
 * Another path on an existing branch — the `＋ add branch` row.
 *
 * The next free descriptor, which is why a branch caps at ten paths: a
 * descriptor is a single digit, 0–9, by design.
 */
export function addBranchPath(doc: PointyDocument, branchEventId: string): StructuralResult {
  if (!doc.chain) return { doc, refused: 'Nothing to add to.' };

  let refused: string | undefined;
  let focusId: string | undefined;

  const rewrite = (node: Chain): Chain => {
    switch (node.kind) {
      case 'branch': {
        if (node.on.id !== branchEventId) {
          return { ...node, paths: node.paths.map((p) => ({ ...p, body: rewrite(p.body) })) };
        }

        const used = new Set(node.paths.map((p) => p.descriptor));
        const free = ([0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as Descriptor[]).find((d) => !used.has(d));
        if (free === undefined) {
          refused = 'A branch can carry ten paths — descriptors are the integers 0 to 9.';
          return node;
        }

        const ref = blankEvent(free === 1 ? 'OnFailure' : `OnDescriptor${free}`);
        focusId = ref.id;
        return {
          ...node,
          paths: [
            ...node.paths,
            {
              descriptor: free,
              label: free === 0 ? 'success' : free === 1 ? 'failure' : undefined,
              body: { kind: 'event', ref },
            },
          ],
        };
      }
      case 'seq':
      case 'pipe':
        return { ...node, left: rewrite(node.left), right: rewrite(node.right) };
      case 'parallel':
      case 'group':
        return { ...node, members: node.members.map(rewrite) };
      case 'event':
        return node;
    }
  };

  const chain = rewrite(doc.chain);
  if (refused || !focusId) return { doc, refused: refused ?? 'That is not a branch.' };

  return {
    doc: {
      ...doc,
      chain,
      layout: withOffsetFrom(doc.layout, branchEventId, focusId, 260, 120),
    },
    focusId,
  };
}

/**
 * A copy of an event, staged beside the original.
 *
 * Staged rather than spliced: where the copy belongs in the program is a
 * decision only the user can make, and they make it by drawing a wire.
 */
export function duplicateEvent(doc: PointyDocument, eventId: string): StructuralResult {
  const source =
    findEventRef(doc.chain, eventId) ?? doc.staged.find((s) => s.id === eventId);
  if (!source) return { doc, refused: 'No such event.' };

  // A fresh id and no definition link: two events sharing one definition file
  // would make editing either of them edit both.
  const copy: EventRef = { ...source, id: newEventId(), definitionId: undefined };

  return {
    doc: {
      ...doc,
      staged: [...doc.staged, copy],
      layout: withOffsetFrom(doc.layout, eventId, copy.id, 40, 40),
    },
    focusId: copy.id,
  };
}

/**
 * Attach a Python definition to a local event, creating the stub if needed.
 *
 * Only `local::` events have their Python here — anything from a registry is
 * resolved from the package, so its source lives with the package.
 */
export function attachDefinition(doc: PointyDocument, eventId: string): StructuralResult {
  const ref = findEventRef(doc.chain, eventId) ?? doc.staged.find((s) => s.id === eventId);
  if (!ref) return { doc, refused: 'No such event.' };

  if (ref.namespace !== 'local') {
    return {
      doc,
      refused: `${ref.namespace}::${ref.name} is resolved from the registry, so its Python lives with the package.`,
    };
  }

  if (ref.definitionId && doc.definitions[ref.definitionId]) {
    return { doc, focusId: eventId };
  }

  const filename = `${snake(ref.name)}.py`;
  return {
    doc: {
      ...patchRef(doc, eventId, (r) => ({ ...r, definitionId: filename })),
      definitions: {
        ...doc.definitions,
        [filename]: { filename, source: scaffoldFor('blank', ref.name) },
      },
    },
    focusId: eventId,
  };
}

function snake(name: string): string {
  return (
    name
      .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
      .replace(/[^A-Za-z0-9]+/g, '_')
      .toLowerCase()
      .replace(/^_+|_+$/g, '') || 'event'
  );
}

/**
 * Why this name cannot be the next custom event, or null when it can —
 * the New custom event dialog's live validation. A name must be a Python
 * class name in PascalCase (the scaffold declares `class Name(EventBase)`)
 * and must not collide with an event already in this pipeline, staged or
 * wired, or with a definition file that already exists.
 */
export function eventAvailable(doc: PointyDocument, name: string): string | null {
  if (!name) return 'Name the event.';
  if (!/^[A-Z][A-Za-z0-9]+$/.test(name)) return 'Name must be PascalCase, like ClassifyTone.';
  if (events(doc.chain).some((e) => e.name === name)) {
    return 'That name is already used in this pipeline.';
  }
  if (doc.staged.some((s) => s.name === name)) {
    return 'That name is already used in this pipeline.';
  }
  if (doc.definitions[`${snake(name)}.py`]) {
    return 'That name is already used in this pipeline.';
  }
  return null;
}

/** Everything the New custom event dialog gathers, as one value. */
export interface CustomEventSpec {
  name: string;
  /** EXTRACT / TRANSFORM / AI & AGENTS — the palette section it files under. */
  category: string;
  /** Template-level attribute: `executor=THREADPOOL_EXECUTOR`. */
  executor: string;
  /** Class-level directive, written into the scaffold. */
  resultEvaluation: string;
  /** Numeric retry must be >= 2 when set; anything less means off. */
  retry?: number;
  template: TemplateId;
  placeOnCanvas: boolean;
  /**
   * The editor's content when the user touched it — the preview IS the
   * editor, so Create writes what it holds. Falls back to the scaffold the
   * form derives.
   */
  source?: string;
}

/**
 * The dialog's Create: write the definition file the scaffold preview showed
 * and, when asked, stage the event on the canvas — named, attributed and
 * already linked to its file, so the first click on it opens real Python.
 *
 * `eventAvailable` has vetted the name by the time this runs; the op is pure
 * and trusts its caller the way the other authoring ops do.
 */
export function createCustomEvent(
  doc: PointyDocument,
  spec: CustomEventSpec,
  id: string = newEventId(),
): { doc: PointyDocument; id: string } {
  const filename = `${snake(spec.name)}.py`;
  const ref: EventRef = {
    id,
    name: spec.name,
    namespace: 'local',
    attributes: [{ name: 'executor', value: { kind: 'literal', value: spec.executor } }],
    retry: spec.retry !== undefined && spec.retry >= 2 ? spec.retry : undefined,
    category: spec.category,
    definitionId: filename,
  };

  const definitions = {
    ...doc.definitions,
    [filename]: {
      filename,
      // The category lives on the definition — the one record that always
      // exists, placed or not — so the palette can list an unplaced event
      // and nothing the dialog gathered is lost by unchecking the box.
      category: spec.category,
      source:
        spec.source ??
        scaffoldFor(spec.template, spec.name, { resultEvaluation: spec.resultEvaluation }),
    },
  };

  // The same grid the palette's old one-click blank used: cards are 200×82,
  // so a diagonal cascade would stack them; a 3-wide grid never hides one.
  // stageEvent's own rule stands: on an empty pipeline the first event
  // lands in the chain, not in staging — the program needs a first rung.
  const n = Object.keys(doc.layout).length;
  const placed = stageEvent({ ...doc, definitions }, ref, {
    x: 90 + (n % 3) * 250,
    y: 90 + Math.floor(n / 3) * 130,
  });

  return { doc: spec.placeOnCanvas ? placed : { ...doc, definitions }, id: ref.id };
}

/** One custom event the palette can list: a definition file authored here. */
export interface CustomEventTile {
  /** The class name the file declares — what the canvas will run. */
  name: string;
  category?: string;
  definitionId: string;
}

/**
 * This file's custom events, for the palette: every definition is an event
 * someone authored here, placed on the canvas or not. The name reads the
 * CLASS the source declares (the editor may have renamed it) and falls back
 * to the filename's Pascal form when the source has no readable class.
 */
export function customEventTiles(doc: PointyDocument): CustomEventTile[] {
  return Object.values(doc.definitions).map((definition) => ({
    name:
      /class\s+([A-Za-z_][A-Za-z0-9_]*)/.exec(definition.source)?.[1] ??
      definition.filename
        .replace(/\.py$/, '')
        .split('_')
        .filter(Boolean)
        .map((part) => part[0].toUpperCase() + part.slice(1))
        .join('') ??
      'NewEvent',
    category: definition.category,
    definitionId: definition.filename,
  }));
}

function withOffsetFrom(
  layout: PointyDocument['layout'],
  fromId: string,
  toId: string,
  dx: number,
  dy: number,
): PointyDocument['layout'] {
  const anchor = layout[fromId];
  return {
    ...layout,
    [toId]: anchor ? { x: anchor.x + dx, y: anchor.y + dy } : { x: 160, y: 160 },
  };
}

function findEventRef(chain: Chain | null, id: string): EventRef | undefined {
  return chain ? events(chain).find((e) => e.id === id) : undefined;
}

function isBranchOn(chain: Chain, id: string): boolean {
  const walk = (node: Chain): boolean => {
    switch (node.kind) {
      case 'branch':
        return node.on.id === id || node.paths.some((p) => walk(p.body));
      case 'seq':
      case 'pipe':
        return walk(node.left) || walk(node.right);
      case 'parallel':
      case 'group':
        return node.members.some(walk);
      case 'event':
        return false;
    }
  };
  return walk(chain);
}

function isInsideParallel(chain: Chain, id: string): boolean {
  const walk = (node: Chain, within: boolean): boolean => {
    switch (node.kind) {
      case 'event':
        return within && node.ref.id === id;
      case 'seq':
      case 'pipe':
        return walk(node.left, within) || walk(node.right, within);
      case 'parallel':
        return node.members.some((m) => walk(m, true));
      case 'group':
        return node.members.some((m) => walk(m, within));
      case 'branch':
        return (within && node.on.id === id) || node.paths.some((p) => walk(p.body, within));
    }
  };
  return walk(chain, false);
}

function isDirectGroupMember(chain: Chain, id: string): boolean {
  const walk = (node: Chain): boolean => {
    switch (node.kind) {
      case 'group':
        return (
          node.members.some((m) => m.kind === 'event' && m.ref.id === id) ||
          node.members.some(walk)
        );
      case 'seq':
      case 'pipe':
        return walk(node.left) || walk(node.right);
      case 'parallel':
        return node.members.some(walk);
      case 'branch':
        return node.paths.some((p) => walk(p.body));
      case 'event':
        return false;
    }
  };
  return walk(chain);
}

/* --------------------------------------------------------------------- attrs */

export function makeAttr(name: string, value: Expr): Attr {
  return { name, value };
}
