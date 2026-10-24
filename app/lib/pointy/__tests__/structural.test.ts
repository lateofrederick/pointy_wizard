import { describe, expect, it } from 'vitest';
import {
  addBranchPath,
  attachDefinition,
  blankEvent,
  connect,
  convertToBranch,
  duplicateEvent,
  groupHandle,
  moveIntoGroupRefusal,
  stageEvent,
  ungroup,
  ungroupStatus,
  wrapInGroup,
  addToGroup,
  removeFromGroup,
  removeFromGroupLabel,
} from '../edit';
import { emit } from '../emit';
import { parse } from '../parse';
import { chainToFlow } from '../flow';
import { events, nodes } from '../walk';
import { emptyDocument } from '../../../types/pointy';
import type { Attr, Chain, EventRef, PointyDocument } from '../../../types/pointy';
import { screen03 } from './fixtures';

/**
 * Authoring from nothing, and the context-menu operations.
 *
 * The first group exists because of a real dead end: `connect` could only
 * extend from an event already in the chain, and an empty document has none —
 * so a new pipeline could never acquire its first event, and every gesture
 * after that appeared broken. These assert the way out.
 */

const at = (x = 0, y = 0) => ({ x, y });
const e = (r: EventRef): Chain => ({ kind: 'event', ref: r });

describe('starting from an empty document', () => {
  it('puts the first event straight into the chain, not into staging', () => {
    const doc = stageEvent(emptyDocument(), blankEvent('Extract'), at());
    expect(doc.chain).toEqual({ kind: 'event', ref: expect.objectContaining({ name: 'Extract' }) });
    expect(doc.staged).toEqual([]);
    expect(emit(doc)).toContain('Extract');
  });

  it('stages the second, then a wire splices it in', () => {
    const first = blankEvent('Extract');
    const second = blankEvent('Transform');

    let doc = stageEvent(emptyDocument(), first, at());
    doc = stageEvent(doc, second, at(300));
    expect(doc.staged.map((s) => s.name)).toEqual(['Transform']);

    const result = connect(doc, first.id, second.id, 'seq');
    expect(result.outcome).toBe('spliced');
    expect(result.doc.staged).toEqual([]);
    expect(emit(result.doc)).toContain('Extract\n  -> Transform');
  });

  it('seeds the chain from a wire between two staged events', () => {
    // Reachable from a draft saved before the first-event rule existed.
    const a = blankEvent('A');
    const b = blankEvent('B');
    const doc = { ...emptyDocument(), staged: [a, b] };

    const result = connect(doc, a.id, b.id, 'pipe');
    expect(result.outcome).toBe('spliced');
    expect(result.doc.staged).toEqual([]);
    expect(emit(result.doc)).toContain('A\n  |-> B');
  });

  it('explains a backwards wire instead of refusing silently', () => {
    const inChain = blankEvent('InChain');
    const loose = blankEvent('Loose');
    let doc = stageEvent(emptyDocument(), inChain, at());
    doc = stageEvent(doc, loose, at(300));

    const result = connect(doc, loose.id, inChain.id);
    expect(result.outcome).toBe('rejected');
    expect(result.reason).toMatch(/Drag from the connected event/);
  });
});

describe('wrapInGroup', () => {
  it('wraps one event', () => {
    const target = events(screen03.chain).find((e) => e.name === 'ClassifyIntent')!;
    const { doc, refused } = wrapInGroup(screen03, target.id);
    expect(refused).toBeUndefined();
    expect(emit(doc)).toContain('{ hub::ClassifyIntent');
  });

  it('refuses an event already in a group', () => {
    // screen03 already wraps GPT4Transform in { }.
    const target = events(screen03.chain).find((e) => e.name === 'GPT4Transform')!;
    expect(wrapInGroup(screen03, target.id).refused).toBe('Already in a group.');
  });

  it('refuses a || member, with the rule', () => {
    const a = blankEvent('A');
    const b = blankEvent('B');
    const doc = {
      ...emptyDocument(),
      chain: {
        kind: 'parallel' as const,
        members: [
          { kind: 'event' as const, ref: a },
          { kind: 'event' as const, ref: b },
        ],
      },
    };
    const { refused } = wrapInGroup(doc, a.id);
    expect(refused).toMatch(/cannot be a process/);
  });
});

describe('ungroup — the inverse of wrap', () => {
  it('round-trips: wrap an event, ungroup it, the document is back', () => {
    const target = events(screen03.chain).find((e) => e.name === 'ClassifyIntent')!;
    const wrapped = wrapInGroup(screen03, target.id);
    expect(wrapped.refused).toBeUndefined();
    expect(emit(wrapped.doc)).toContain('{ hub::ClassifyIntent');

    const { doc, refused, focusId } = ungroup(wrapped.doc, target.id);
    expect(refused).toBeUndefined();
    expect(doc.chain).toEqual(screen03.chain);
    expect(emit(doc)).toBe(emit(screen03));
    expect(focusId).toBe(target.id);
  });

  it('keeps the neighbours when the group sat mid-chain', () => {
    const a = blankEvent('A');
    const b = blankEvent('B');
    const c = blankEvent('C');
    const doc = {
      ...emptyDocument(),
      chain: {
        kind: 'seq' as const,
        left: e(a),
        right: {
          kind: 'seq' as const,
          left: { kind: 'group' as const, members: [e(b)], attributes: [] },
          right: e(c),
        },
      },
    };

    const next = ungroup(doc, b.id);
    expect(next.refused).toBeUndefined();
    // The spine re-folds left-associated, the shape the parser itself reads.
    expect(next.doc.chain).toEqual({
      kind: 'seq',
      left: { kind: 'seq', left: e(a), right: e(b) },
      right: e(c),
    });
  });

  it('dissolves a group that is the whole chain', () => {
    const a = blankEvent('A');
    const doc = {
      ...emptyDocument(),
      chain: { kind: 'group' as const, members: [e(a)], attributes: [] },
    };

    const next = ungroup(doc, a.id);
    expect(next.refused).toBeUndefined();
    expect(next.doc.chain).toEqual(e(a));
  });

  it('takes the innermost group when groups nest', () => {
    const a = blankEvent('A');
    const doc = {
      ...emptyDocument(),
      chain: {
        kind: 'group' as const,
        members: [{ kind: 'group' as const, members: [e(a)], attributes: [] }],
        attributes: [],
      },
    };

    const next = ungroup(doc, a.id);
    expect(next.refused).toBeUndefined();
    expect(next.doc.chain).toEqual({
      kind: 'group',
      members: [e(a)],
      attributes: [],
    });
  });

  it('refuses a group that carries attributes — unwrapping would drop them', () => {
    // screen03 wraps GPT4Transform in { }[timeout=60].
    const target = events(screen03.chain).find((e) => e.name === 'GPT4Transform')!;
    const { refused, doc } = ungroup(screen03, target.id);
    expect(refused).toMatch(/attributes/);
    expect(doc).toBe(screen03);
  });

  it('refuses a multi-member group — the frame draws their fan', () => {
    const a = blankEvent('A');
    const b = blankEvent('B');
    const doc = {
      ...emptyDocument(),
      chain: {
        kind: 'group' as const,
        members: [e(a), e(b)],
        attributes: [],
      },
    };

    const { refused, doc: next } = ungroup(doc, a.id);
    expect(refused).toMatch(/fan/);
    expect(refused).toMatch(/Remove members one by one/);
    expect(next).toBe(doc);
  });

  it('round-trips wrap + add-to-group + ungroup back to the chain', () => {
    const a = blankEvent('A');
    const b = blankEvent('B');
    const start: PointyDocument = {
      ...emptyDocument(),
      chain: { kind: 'seq', left: e(a), right: e(b) },
    };
    const before = emit(start);

    const wrapped = wrapInGroup(start, a.id);
    const grown = addToGroup(wrapped.doc, b.id, a.id);
    expect(grown.refused).toBeUndefined();
    expect(emit(grown.doc)).toContain('{ A -> B }');

    const { doc, refused } = ungroup(grown.doc, a.id);
    expect(refused).toBeUndefined();
    expect(emit(doc)).toBe(before); // both events back in sequence, frame gone
    expect(emit(parse(emit(doc)))).toBe(before); // and it re-parses to itself
  });

  it('is wiring-neutral for a sequence frame mid-chain', () => {
    const X: EventRef = { ...blankEvent('X'), id: 'x' };
    const A: EventRef = { ...blankEvent('A'), id: 'a' };
    const B: EventRef = { ...blankEvent('B'), id: 'b' };
    const Y: EventRef = { ...blankEvent('Y'), id: 'y' };
    const doc = {
      ...emptyDocument(),
      chain: {
        kind: 'seq' as const,
        left: e(X),
        right: {
          kind: 'seq' as const,
          left: {
            kind: 'group' as const,
            members: [{ kind: 'seq' as const, left: e(A), right: e(B) }],
            attributes: [],
          },
          right: e(Y),
        },
      },
    };
    const before = chainToFlow(doc).edges.map((x) => `${x.source}->${x.target}`);

    const { doc: next, refused } = ungroup(doc, A.id);
    expect(refused).toBeUndefined();
    const after = chainToFlow(next).edges.map((x) => `${x.source}->${x.target}`);
    expect([...after].sort()).toEqual([...before].sort()); // x->a, a->b, b->y — untouched
    expect(emit(parse(emit(next)))).toBe(emit(next));
  });

  it('refuses an event that is not in a group', () => {
    const target = events(screen03.chain).find((e) => e.name === 'ClassifyIntent')!;
    expect(ungroup(screen03, target.id).refused).toMatch(/not in a group/);
  });

  it('refuses on an empty document', () => {
    expect(ungroup(emptyDocument(), 'x').refused).toBe('Nothing to ungroup.');
  });

  describe('ungroupStatus — what the menu greys out', () => {
    it('is not in a group for a bare event', () => {
      const target = events(screen03.chain).find((e) => e.name === 'ClassifyIntent')!;
      expect(ungroupStatus(screen03.chain, target.id)).toEqual({ inGroup: false });
    });

    it('is open for a wrapped event', () => {
      const target = events(screen03.chain).find((e) => e.name === 'ClassifyIntent')!;
      const wrapped = wrapInGroup(screen03, target.id).doc;
      expect(ungroupStatus(wrapped.chain, target.id)).toEqual({ inGroup: true, refusal: null });
    });

    it('carries the refusal for a group that cannot dissolve', () => {
      const target = events(screen03.chain).find((e) => e.name === 'GPT4Transform')!;
      const status = ungroupStatus(screen03.chain, target.id);
      expect(status.inGroup).toBe(true);
      if (status.inGroup) expect(status.refusal).toMatch(/attributes/);
    });
  });
});

describe('addToGroup — a second member joins', () => {
  const seq = (l: Chain, r: Chain): Chain => ({ kind: 'seq', left: l, right: r });
  const group = (members: Chain[], attributes: Attr[] = []): Chain => ({
    kind: 'group',
    members,
    attributes,
  });

  /** A -> B -> C, with A wrapped. */
  function wrappedLine() {
    const A = blankEvent('A');
    const B = blankEvent('B');
    const C = blankEvent('C');
    const base = { ...emptyDocument(), chain: seq(seq(e(A), e(B)), e(C)) };
    const wrapped = wrapInGroup(base, A.id);
    expect(wrapped.refused).toBeUndefined();
    return { A, B, C, doc: wrapped.doc };
  }

  it('merges the event into the frame without touching a wire', () => {
    const { A, B, C, doc } = wrappedLine();
    const before = chainToFlow(doc).edges.map((x) => `${x.source}->${x.target}`);

    const result = addToGroup(doc, B.id, A.id);
    expect(result.refused).toBeUndefined();
    expect(result.doc.chain).toEqual(seq(group([seq(e(A), e(B))]), e(C)));
    expect(result.focusId).toBe(B.id);
    // The frame holds a sequence, so emit gives it its own line.
    expect(emit(result.doc)).toContain('{ A -> B }\n  -> C');
    // Wiring-neutral: the wires read the same before and after.
    const after = chainToFlow(result.doc).edges.map((x) => `${x.source}->${x.target}`);
    expect(after).toEqual(before);
  });

  it('is wiring-neutral mid-chain: X -> { A } -> B -> C, add B', () => {
    const A = blankEvent('A');
    const B = blankEvent('B');
    const C = blankEvent('C');
    const base = { ...emptyDocument(), chain: seq(seq(e(A), e(B)), e(C)) };
    const wrapped = wrapInGroup(base, B.id).doc;
    const before = chainToFlow(wrapped).edges.map((x) => `${x.source}->${x.target}`);

    const result = addToGroup(wrapped, A.id, B.id); // A feeds the frame
    expect(result.refused).toBeUndefined();
    const after = chainToFlow(result.doc).edges.map((x) => `${x.source}->${x.target}`);
    expect(after).toEqual(before);
    expect(emit(result.doc)).toContain('{ A -> B }');
  });

  it('emits a member list the parser reads back unchanged', () => {
    const { A, B, doc } = wrappedLine();
    const moved = addToGroup(doc, B.id, A.id).doc;
    expect(emit(parse(emit(moved)))).toBe(emit(moved));
  });

  it('collapses to a root frame when the member was the last thing outside', () => {
    const A = blankEvent('A');
    const B = blankEvent('B');
    const base = { ...emptyDocument(), chain: seq(e(A), e(B)) };
    const wrapped = wrapInGroup(base, A.id).doc;

    const result = addToGroup(wrapped, B.id, A.id);
    expect(result.refused).toBeUndefined();
    expect(result.doc.chain).toEqual(group([seq(e(A), e(B))]));
    expect(emit(result.doc)).toContain('{ A -> B }');
  });

  it('refuses an event that is not wired to the frame’s edge', () => {
    const { A, C, doc } = wrappedLine(); // A wrapped, B between: C is not adjacent
    const result = addToGroup(doc, C.id, A.id);
    expect(result.refused).toMatch(/without rewiring/);
    expect(result.doc).toBe(doc);
  });

  it('refuses a fan frame — its members fan out of the frame', () => {
    const X = blankEvent('X');
    const A = blankEvent('A');
    const B = blankEvent('B');
    const doc: PointyDocument = {
      ...emptyDocument(),
      chain: seq(e(X), group([e(A), e(B)])),
    };

    const result = addToGroup(doc, X.id, A.id);
    expect(result.refused).toMatch(/fan out of the frame/);
    expect(result.doc).toBe(doc);
  });

  it('moves a branch head whole when the frame feeds it', () => {
    const R = blankEvent('Route');
    const A = blankEvent('A');
    const B = blankEvent('B');
    const C = blankEvent('C');
    const branch: Chain = {
      kind: 'branch',
      on: R,
      paths: [
        { descriptor: 0, body: e(B) },
        { descriptor: 1, body: e(C) },
      ],
    };
    const base = { ...emptyDocument(), chain: seq(e(A), branch) };
    const wrapped = wrapInGroup(base, A.id).doc;
    const before = chainToFlow(wrapped).edges.map((x) => `${x.source}->${x.target}`);

    const result = addToGroup(wrapped, R.id, A.id);
    expect(result.refused).toBeUndefined();
    expect(result.doc.chain).toEqual(group([seq(e(A), branch)]));

    // Wiring-neutral: the frame fed the branch before; A -> Route now runs
    // inside it, and the paths still leave the frame.
    const after = chainToFlow(result.doc).edges.map((x) => `${x.source}->${x.target}`);
    expect(after).toEqual(before);
    expect(emit(parse(emit(result.doc)))).toBe(emit(result.doc));
  });

  it('refuses a branch that precedes the frame — its head does not feed it', () => {
    const R = blankEvent('Route');
    const A = blankEvent('A');
    const B = blankEvent('B');
    const D = blankEvent('D');
    const branch: Chain = {
      kind: 'branch',
      on: R,
      paths: [
        { descriptor: 0, body: e(A) },
        { descriptor: 1, body: e(B) },
      ],
    };
    const base = { ...emptyDocument(), chain: seq(branch, e(D)) };
    const wrapped = wrapInGroup(base, D.id).doc;

    const result = addToGroup(wrapped, R.id, D.id);
    expect(result.refused).toMatch(/without rewiring/);
    expect(result.doc).toBe(wrapped);
  });

  it('refuses a frame that sits inside a branch path, out of reach', () => {
    const R = blankEvent('Route');
    const A = blankEvent('A');
    const B = blankEvent('B');
    const branch: Chain = {
      kind: 'branch',
      on: R,
      paths: [
        { descriptor: 0, body: e(A) },
        { descriptor: 1, body: e(B) },
      ],
    };
    const wrapped = wrapInGroup({ ...emptyDocument(), chain: branch }, A.id).doc;

    const result = addToGroup(wrapped, R.id, A.id);
    expect(result.refused).toMatch(/without rewiring/);
    expect(result.doc).toBe(wrapped);
  });

  it('refuses the event that is already in that group', () => {
    const { A, doc } = wrappedLine();
    expect(addToGroup(doc, A.id, A.id).refused).toBe('Already in that group.');
  });

  it('refuses an event in another group — ungroup first', () => {
    const A = blankEvent('A');
    const B = blankEvent('B');
    const base = { ...emptyDocument(), chain: seq(e(A), e(B)) };
    let doc = wrapInGroup(base, A.id).doc;
    doc = wrapInGroup(doc, B.id).doc;

    expect(addToGroup(doc, A.id, B.id).refused).toMatch(/ungroup it first/);
  });

  it('refuses a || member — the wire is the pair', () => {
    const A = blankEvent('A');
    const B = blankEvent('B');
    const C = blankEvent('C');
    const solo = wrapInGroup({ ...emptyDocument(), chain: e(C) }, C.id).doc.chain!;
    const doc: PointyDocument = {
      ...emptyDocument(),
      chain: seq({ kind: 'parallel', members: [e(A), e(B)] }, solo),
    };
    expect(addToGroup(doc, A.id, C.id).refused).toMatch(/half of a pair/);
  });

  it('refuses a staged event — it has no slot to leave', () => {
    const { A, doc } = wrappedLine();
    const loose = blankEvent('Loose');
    const staged = stageEvent(doc, loose, { x: 0, y: 0 });
    expect(addToGroup(staged, loose.id, A.id).refused).toMatch(/wire it in first/);
  });

  it('refuses a handle that is not inside any group', () => {
    const { B, doc } = wrappedLine();
    expect(addToGroup(doc, B.id, B.id).refused).toBe('That group is gone.');
  });

  it('refuses on an empty document', () => {
    expect(addToGroup(emptyDocument(), 'a', 'b').refused).toBe('Nothing to add to.');
  });

  describe('groupHandle and moveIntoGroupRefusal — what the menu reads', () => {
    it('handles through a direct member leaf', () => {
      const { A, doc } = wrappedLine();
      const g = nodes(doc.chain!).find(
        (n): n is Chain & { kind: 'group' } => n.kind === 'group',
      )!;
      expect(groupHandle(doc.chain!, g)).toBe(A.id);
    });

    it('falls through a composite member to an event owned by this group', () => {
      const A = blankEvent('A');
      const B = blankEvent('B');
      const g = group([seq(e(A), e(B))]) as Chain & { kind: 'group' };
      const doc: PointyDocument = {
        ...emptyDocument(),
        chain: seq(g, e(blankEvent('C'))),
      };
      expect(groupHandle(doc.chain!, g)).toBe(A.id);
    });

    it('says why an event cannot move anywhere', () => {
      const { A, B, doc } = wrappedLine();
      expect(moveIntoGroupRefusal(doc, A.id)).toMatch(/ungroup it first/);
      expect(moveIntoGroupRefusal(doc, B.id)).toBeNull();

      const loose = blankEvent('Loose');
      const staged = stageEvent(doc, loose, { x: 0, y: 0 });
      expect(moveIntoGroupRefusal(staged, loose.id)).toMatch(/wire it in first/);
    });
  });
});

describe('removeFromGroup — one member leaves, the frame stays', () => {
  const seq = (l: Chain, r: Chain): Chain => ({ kind: 'seq', left: l, right: r });
  const group = (members: Chain[], attributes: Attr[] = []): Chain => ({
    kind: 'group',
    members,
    attributes,
  });
  const branchOn = (head: EventRef, body: Chain): Chain => ({
    kind: 'branch',
    on: head,
    paths: [{ descriptor: 0, label: 'success', body }],
  });
  const wiresOf = (d: PointyDocument) =>
    chainToFlow(d).edges.map((x) => `${x.source}->${x.target}`);

  it('takes one member out and splices it back into the chain after the frame', () => {
    const A = blankEvent('A');
    const B = blankEvent('B');
    const doc = { ...emptyDocument(), chain: group([e(A), e(B)]) };

    const result = removeFromGroup(doc, B.id);
    expect(result.refused).toBeUndefined();
    expect(result.focusId).toBe(B.id);
    expect(result.doc.chain).toEqual(seq(group([e(A)]), e(B)));
    expect(emit(result.doc)).toContain('{ A }\n  -> B');
  });

  it('keeps the neighbours wired: X -> { A, B } -> Y loses only a wall', () => {
    const X: EventRef = { ...blankEvent('X'), id: 'x' };
    const A: EventRef = { ...blankEvent('A'), id: 'a' };
    const B: EventRef = { ...blankEvent('B'), id: 'b' };
    const Y: EventRef = { ...blankEvent('Y'), id: 'y' };
    const doc = {
      ...emptyDocument(),
      chain: seq(seq(e(X), group([e(A), e(B)])), e(Y)),
    };

    const result = removeFromGroup(doc, B.id);
    expect(result.refused).toBeUndefined();
    expect(wiresOf(result.doc)).toEqual(['x->a', 'a->b', 'b->y']);
    // the frame survives around A
    expect(nodes(result.doc.chain!).some((n) => n.kind === 'group')).toBe(true);
  });

  it('keeps the frame’s attributes — they describe the boundary, which stays', () => {
    const A = blankEvent('A');
    const B = blankEvent('B');
    const attrs: Attr[] = [{ name: 'timeout', value: { kind: 'literal', value: 60 } }];
    const doc = { ...emptyDocument(), chain: group([e(A), e(B)], attrs) };

    const result = removeFromGroup(doc, B.id);
    expect(result.refused).toBeUndefined();
    expect(result.doc.chain).toEqual(seq(group([e(A)], attrs), e(B)));
  });

  it('refuses the only member — that is what Ungroup is for', () => {
    const A = blankEvent('A');
    const doc = { ...emptyDocument(), chain: group([e(A)]) };
    expect(removeFromGroup(doc, A.id).refused).toMatch(/only member/);
  });

  it('refuses an event that is not in a group', () => {
    const A = blankEvent('A');
    const doc = { ...emptyDocument(), chain: e(A) };
    expect(removeFromGroup(doc, A.id).refused).toMatch(/not in a group/);
  });

  it('takes a branch head whole, paths and all', () => {
    const R = blankEvent('Route');
    const A = blankEvent('A');
    const C = blankEvent('C');
    const doc = {
      ...emptyDocument(),
      chain: group([branchOn(R, e(A)), e(C)]),
    };

    const result = removeFromGroup(doc, R.id);
    expect(result.refused).toBeUndefined();
    expect(result.doc.chain).toEqual(seq(group([e(C)]), branchOn(R, e(A))));
  });

  it('collapses a composite member around a leaf that leaves', () => {
    const A = blankEvent('A');
    const B = blankEvent('B');
    const C = blankEvent('C');
    // { A -> B, C }: B is not a direct member, but it can still leave.
    const doc = {
      ...emptyDocument(),
      chain: group([seq(e(A), e(B)), e(C)]),
    };

    const result = removeFromGroup(doc, B.id);
    expect(result.refused).toBeUndefined();
    expect(result.doc.chain).toEqual(seq(group([e(A), e(C)]), e(B)));
  });

  it('re-enters on the wired side: removing the first event splices before the frame', () => {
    const A: EventRef = { ...blankEvent('A'), id: 'a' };
    const B: EventRef = { ...blankEvent('B'), id: 'b' };
    const C: EventRef = { ...blankEvent('C'), id: 'c' };
    const doc = {
      ...emptyDocument(),
      chain: seq(
        {
          kind: 'group' as const,
          members: [{ kind: 'seq' as const, left: e(A), right: e(B) }],
          attributes: [],
        },
        e(C),
      ),
    };
    const before = chainToFlow(doc).edges.map((x) => `${x.source}->${x.target}`);

    const result = removeFromGroup(doc, A.id);
    expect(result.refused).toBeUndefined();
    expect(result.doc.chain).toEqual(seq(seq(e(A), group([e(B)])), e(C)));
    const after = chainToFlow(result.doc).edges.map((x) => `${x.source}->${x.target}`);
    expect([...after].sort()).toEqual([...before].sort()); // a->b, b->c — untouched
  });

  it('refuses an event between two members of a sequence frame', () => {
    const A: EventRef = { ...blankEvent('A'), id: 'a' };
    const B: EventRef = { ...blankEvent('B'), id: 'b' };
    const C: EventRef = { ...blankEvent('C'), id: 'c' };
    const doc = {
      ...emptyDocument(),
      chain: group([
        { kind: 'seq' as const, left: seq(e(A), e(B)), right: e(C) },
      ]),
    };

    const { refused, doc: next } = removeFromGroup(doc, B.id);
    expect(refused).toMatch(/between two members/);
    expect(next).toBe(doc);
  });

  it('re-parses to itself after the splice', () => {
    const X = blankEvent('X');
    const A = blankEvent('A');
    const B = blankEvent('B');
    const Y = blankEvent('Y');
    const doc = {
      ...emptyDocument(),
      chain: seq(seq(e(X), group([e(A), e(B)])), e(Y)),
    };

    const result = removeFromGroup(doc, B.id);
    expect(emit(parse(emit(result.doc)))).toBe(emit(result.doc));
  });

  it('undoes addToGroup: same wire, frame still around the first member', () => {
    const A: EventRef = { ...blankEvent('A'), id: 'a' };
    const B: EventRef = { ...blankEvent('B'), id: 'b' };
    const start: PointyDocument = {
      ...emptyDocument(),
      chain: seq(e(A), e(B)),
    };
    const grown = addToGroup(wrapInGroup(start, A.id).doc, B.id, A.id);
    expect(grown.refused).toBeUndefined();

    const back = removeFromGroup(grown.doc, B.id);
    expect(back.refused).toBeUndefined();
    expect(wiresOf(back.doc)).toEqual(['a->b']);
    expect(back.doc.chain).toEqual(seq(group([e(A)]), e(B)));
  });

  describe('removeFromGroupLabel — what the menu offers', () => {
    it('names the group for a member of two or more', () => {
      const A = blankEvent('A');
      const B = blankEvent('B');
      const C = blankEvent('C');
      const doc = { ...emptyDocument(), chain: group([e(A), e(B), e(C)]) };
      expect(removeFromGroupLabel(doc.chain, B.id)).toBe('{ A, B, … }');
    });

    it('offers nothing for a lone member — Ungroup covers it', () => {
      const A = blankEvent('A');
      const doc = { ...emptyDocument(), chain: group([e(A)]) };
      expect(removeFromGroupLabel(doc.chain, A.id)).toBeNull();
    });
  });
});

describe('convertToBranch', () => {
  it('puts the existing successor on 0 and a new event on 1', () => {
    const first = blankEvent('Extract');
    const second = blankEvent('Transform');
    let doc = stageEvent(emptyDocument(), first, at());
    doc = stageEvent(doc, second, at(300));
    doc = connect(doc, first.id, second.id).doc;

    const { doc: next, refused, focusId } = convertToBranch(doc, first.id);
    expect(refused).toBeUndefined();
    expect(focusId).toBeDefined();

    const source = emit(next);
    expect(source).toContain('0 -> Transform');
    expect(source).toContain('1 -> OnFailure');
  });

  it('refuses an event with nothing after it — a one-path branch is not valid', () => {
    const only = blankEvent('Alone');
    const doc = stageEvent(emptyDocument(), only, at());
    const { refused } = convertToBranch(doc, only.id);
    expect(refused).toMatch(/single-path branch/);
  });
});

describe('addBranchPath', () => {
  it('takes the next free descriptor', () => {
    const first = blankEvent('Extract');
    const second = blankEvent('Transform');
    let doc = stageEvent(emptyDocument(), first, at());
    doc = stageEvent(doc, second, at(300));
    doc = connect(doc, first.id, second.id).doc;
    doc = convertToBranch(doc, first.id).doc;

    const { doc: next, refused } = addBranchPath(doc, first.id);
    expect(refused).toBeUndefined();
    expect(emit(next)).toContain('2 -> OnDescriptor2');
  });

  it('stops at ten, because a descriptor is one digit', () => {
    const first = blankEvent('Extract');
    const second = blankEvent('Transform');
    let doc = stageEvent(emptyDocument(), first, at());
    doc = stageEvent(doc, second, at(300));
    doc = connect(doc, first.id, second.id).doc;
    doc = convertToBranch(doc, first.id).doc;

    for (let i = 2; i < 10; i += 1) doc = addBranchPath(doc, first.id).doc;

    const { refused } = addBranchPath(doc, first.id);
    expect(refused).toMatch(/integers 0 to 9/);
  });
});

describe('duplicateEvent', () => {
  it('stages a copy with its own id and no shared definition', () => {
    const target = events(screen03.chain).find((e) => e.name === 'SlackNotify')!;
    const { doc } = duplicateEvent(screen03, target.id);

    const copy = doc.staged.at(-1)!;
    expect(copy.name).toBe('SlackNotify');
    expect(copy.id).not.toBe(target.id);
    // Sharing a definition file would make editing one edit both.
    expect(copy.definitionId).toBeUndefined();
    // Staged, so the program is unchanged until it is wired.
    expect(emit(doc)).toBe(emit(screen03));
  });
});

describe('attachDefinition', () => {
  it('creates a stub and links it', () => {
    const ref = blankEvent('ValidateRows');
    const doc = stageEvent(emptyDocument(), ref, at());

    const { doc: next, refused } = attachDefinition(doc, ref.id);
    expect(refused).toBeUndefined();

    const definition = next.definitions['validate_rows.py'];
    expect(definition).toBeDefined();
    expect(definition.source).toContain('class ValidateRows(EventBase)');
    // The stub states the contract the model gets wrong most often.
    expect(definition.source).toContain('not a descriptor');
    expect(events(next.chain)[0].definitionId).toBe('validate_rows.py');
  });

  it('refuses a registry event — its Python lives with the package', () => {
    const target = events(screen03.chain).find((e) => e.namespace === 'hub')!;
    const { refused } = attachDefinition(screen03, target.id);
    expect(refused).toMatch(/lives with the package/);
  });
});
