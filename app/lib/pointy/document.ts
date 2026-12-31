import type {
  Chain,
  EventRef,
  Expr,
  PointyDocument,
  RegistrySource,
} from '../../types/pointy';
import { events, mapEvents } from './walk';

/**
 * Document operations.
 *
 * All of these are pure: they return a new document and never mutate the one
 * passed in, so the caller can hold history for undo without extra work.
 *
 * Phase 2 ships what phase 3 needs — render, drag, select, inspect, and change
 * an operator. The richer authoring operations (splice a node into a chain,
 * promote to branch, wrap in a group) belong to phase 4, where the gestures
 * that drive them are designed.
 */

/**
 * Node drag. Writes `layout` and nothing else.
 *
 * This is the one function most likely to be "improved" into something that
 * also reorders the chain. It must not. Position is presentation; the chain is
 * the program. See docs/ui-migration.md §4.
 */
export function setNodePosition(
  doc: PointyDocument,
  eventId: string,
  position: { x: number; y: number },
): PointyDocument {
  return { ...doc, layout: { ...doc.layout, [eventId]: position } };
}

/** Edit one event occurrence in place. Structure is untouched. */
export function updateEvent(
  doc: PointyDocument,
  eventId: string,
  patch: Partial<Omit<EventRef, 'id'>>,
): PointyDocument {
  if (!doc.chain) return doc;
  const nextDoc = {
    ...doc,
    chain: mapEvents(doc.chain, (ref) => (ref.id === eventId ? { ...ref, ...patch } : ref)),
  };
  if (patch.name && doc.layout[eventId]) {
    return {
      ...nextDoc,
      layout: {
        ...nextDoc.layout,
        [patch.name]: doc.layout[eventId],
      },
    };
  }
  return nextDoc;
}

/**
 * Change a wire's operator between sequential and streaming.
 *
 * Identified by the pair it joins, because that is what the user clicked. `||`
 * and branch wires are not reachable this way — turning a pair parallel is a
 * chain rewrite and lives in edit.ts (`setParallel`).
 */
export function setWireOperator(
  doc: PointyDocument,
  sourceId: string,
  targetId: string,
  operator: 'seq' | 'pipe',
): PointyDocument {
  if (!doc.chain) return doc;

  const rewrite = (chain: Chain): Chain => {
    if (chain.kind === 'seq' || chain.kind === 'pipe') {
      const joinsThisPair =
        lastEventId(chain.left) === sourceId && firstEventId(chain.right) === targetId;
      const next: Chain = {
        kind: joinsThisPair ? operator : chain.kind,
        left: rewrite(chain.left),
        right: rewrite(chain.right),
      };
      return next;
    }
    if (chain.kind === 'parallel') return { ...chain, members: chain.members.map(rewrite) };
    if (chain.kind === 'group') return { ...chain, members: chain.members.map(rewrite) };
    if (chain.kind === 'branch') {
      return { ...chain, paths: chain.paths.map((p) => ({ ...p, body: rewrite(p.body) })) };
    }
    return chain;
  };

  return { ...doc, chain: rewrite(doc.chain) };
}

function firstEventId(chain: Chain): string | undefined {
  switch (chain.kind) {
    case 'event':
      return chain.ref.id;
    case 'seq':
    case 'pipe':
      return firstEventId(chain.left);
    case 'parallel':
    case 'group':
      return chain.members[0] ? firstEventId(chain.members[0]) : undefined;
    case 'branch':
      return chain.on.id;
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
    case 'group': {
      const last = chain.members[chain.members.length - 1];
      return last ? lastEventId(last) : undefined;
    }
    case 'branch': {
      const last = chain.paths[chain.paths.length - 1];
      return last ? lastEventId(last.body) : undefined;
    }
  }
}

/** Append an event to the end of the chain with the given operator. */
export function appendEvent(
  doc: PointyDocument,
  ref: EventRef,
  operator: 'seq' | 'pipe' = 'seq',
): PointyDocument {
  const leaf: Chain = { kind: 'event', ref };
  return {
    ...doc,
    chain: doc.chain ? { kind: operator, left: doc.chain, right: leaf } : leaf,
  };
}

export function setDirective<K extends keyof PointyDocument['directives']>(
  doc: PointyDocument,
  key: K,
  value: PointyDocument['directives'][K],
): PointyDocument {
  return { ...doc, directives: { ...doc.directives, [key]: value } };
}

/* --- variables --------------------------------------------------------------
 *
 * `@name = expr`, emitted above the chain. A variable is referenced from an
 * attribute as `$name`, so renaming one does NOT rewrite the references: the
 * lint's `undefined-variable` is what tells the user the reference is now
 * dangling, and it names the variable that went missing. Silently rewriting
 * the program from a rename in a side panel would be a worse surprise.
 */

/** Add or replace by name. Order is preserved; a new variable goes last. */
export function setVariable(
  doc: PointyDocument,
  name: string,
  value: Expr,
  previousName?: string,
): PointyDocument {
  const key = previousName ?? name;
  const index = doc.variables.findIndex((v) => v.name === key);

  if (index === -1) return { ...doc, variables: [...doc.variables, { name, value }] };

  const variables = [...doc.variables];
  variables[index] = { name, value };
  return { ...doc, variables };
}

export function removeVariable(doc: PointyDocument, name: string): PointyDocument {
  return { ...doc, variables: doc.variables.filter((v) => v.name !== name) };
}

/* --- registry sources -------------------------------------------------------
 *
 * A source registers a namespace, which is what makes `hub::Foo` resolvable.
 * Identity is the package, not the namespace: the same namespace can be
 * registered more than once with different packages.
 */

export function setSource(
  doc: PointyDocument,
  source: RegistrySource,
  previousPackage?: string,
): PointyDocument {
  const key = previousPackage ?? source.package;
  const index = doc.sources.findIndex((s) => s.package === key);

  if (index === -1) return { ...doc, sources: [...doc.sources, source] };

  const sources = [...doc.sources];
  sources[index] = source;
  return { ...doc, sources };
}

export function removeSource(doc: PointyDocument, packageName: string): PointyDocument {
  return { ...doc, sources: doc.sources.filter((s) => s.package !== packageName) };
}

/** Drop layout entries for occurrences that no longer exist. */
export function pruneLayout(doc: PointyDocument, liveIds: Set<string>): PointyDocument {
  const layout: PointyDocument['layout'] = {};
  for (const [id, pos] of Object.entries(doc.layout)) {
    if (liveIds.has(id)) layout[id] = pos;
  }
  return { ...doc, layout };
}

/**
 * Reconcile layout positions across reloads and migrations.
 *
 * Ensures that doc.layout has an entry for every live event in doc.chain and doc.staged.
 * If an exact ref.id is missing in doc.layout, checks:
 *   1. Deterministic occurrence key (occ_${namespace}__${name}_${count})
 *   2. Alternative occurrence keys (${namespace}::${name}#${count}, etc.)
 *   3. Name fallback for the first occurrence (${namespace}::${name}, ${name})
 * If a matching position is found, populates doc.layout[ref.id].
 *
 * Also ensures that if a position was keyed under a temporary ref.id (e.g. from staging),
 * it is mirrored under its canonical occurrence key and name fallback so saving preserves
 * the map across all future loads.
 */
export function reconcileLayout(doc: PointyDocument): PointyDocument {
  if (!doc.chain && doc.staged.length === 0) return doc;

  const refs = events(doc.chain);
  const nextLayout = { ...doc.layout };
  const occurrenceCounts = new Map<string, number>();
  let changed = false;

  const resolveForRef = (ref: EventRef) => {
    const key = `${ref.namespace}::${ref.name}`;
    const occIndex = occurrenceCounts.get(key) ?? 0;
    occurrenceCounts.set(key, occIndex + 1);

    const occKey = `occ_${ref.namespace}__${ref.name}_${occIndex}`;

    if (nextLayout[ref.id]) {
      const pos = nextLayout[ref.id];
      const samePos = (a?: { x: number; y: number }) => a && a.x === pos.x && a.y === pos.y;
      // Always sync canonical occurrence key and name fallbacks to the live
      // ref.id position so dragging a newly created node updates the key that
      // parse() will assign after a page reload.
      if (!samePos(nextLayout[occKey])) {
        nextLayout[occKey] = pos;
        changed = true;
      }
      if (occIndex === 0) {
        if (!samePos(nextLayout[key])) {
          nextLayout[key] = pos;
          changed = true;
        }
        if (!samePos(nextLayout[ref.name])) {
          nextLayout[ref.name] = pos;
          changed = true;
        }
      }
      return;
    }

    if (nextLayout[occKey]) {
      nextLayout[ref.id] = nextLayout[occKey];
      changed = true;
      return;
    }

    const altOccKey = `${ref.namespace}::${ref.name}#${occIndex}`;
    if (nextLayout[altOccKey]) {
      nextLayout[ref.id] = nextLayout[altOccKey];
      changed = true;
      return;
    }

    const altOccKey2 = `${ref.namespace}::${ref.name}_${occIndex}`;
    if (nextLayout[altOccKey2]) {
      nextLayout[ref.id] = nextLayout[altOccKey2];
      changed = true;
      return;
    }

    if (occIndex === 0) {
      if (nextLayout[key]) {
        nextLayout[ref.id] = nextLayout[key];
        changed = true;
        return;
      }
      if (nextLayout[ref.name]) {
        nextLayout[ref.id] = nextLayout[ref.name];
        changed = true;
        return;
      }
    }
  };

  refs.forEach(resolveForRef);
  doc.staged.forEach(resolveForRef);

  return changed ? { ...doc, layout: nextLayout } : doc;
}
