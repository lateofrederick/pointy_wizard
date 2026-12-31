import { describe, expect, it } from 'vitest';
import {
  chainToFlow,
  emit,
  events,
  parse,
  reconcileLayout,
  resolveNodePosition,
  setNodePosition,
  tryParse,
} from '../index';
import type { PointyDocument } from '../../../types/pointy';

describe('Stable Node Identity & Position Persistence Across Reloads', () => {
  it('preserves exact node positions across emit and parse reload', () => {
    // 1. Create a document with nodes placed at specific (x, y) coordinates
    const source = 'RestApiExtract -> ValidateProfile -> SlackNotify\n';
    const initialDoc = parse(source, 'test-pipeline');
    const refs = events(initialDoc.chain);

    expect(refs).toHaveLength(3);
    const [ref1, ref2, ref3] = refs;

    const coords1 = { x: 120, y: 240 };
    const coords2 = { x: 400, y: 180 };
    const coords3 = { x: 720, y: 360 };

    let positionedDoc = setNodePosition(initialDoc, ref1.id, coords1);
    positionedDoc = setNodePosition(positionedDoc, ref2.id, coords2);
    positionedDoc = setNodePosition(positionedDoc, ref3.id, coords3);

    expect(positionedDoc.layout[ref1.id]).toEqual(coords1);
    expect(positionedDoc.layout[ref2.id]).toEqual(coords2);
    expect(positionedDoc.layout[ref3.id]).toEqual(coords3);

    // 2. Emit to source with emit(doc)
    const emitted = emit(positionedDoc);

    // 3. Parse back with tryParse(source)
    const parseResult = tryParse(emitted, 'test-pipeline');
    expect(parseResult.ok).toBe(true);
    if (!parseResult.ok) return;

    // Simulate server / draft reload: apply stored.layout to the parsed document
    const reloadedDoc: PointyDocument = {
      ...parseResult.doc,
      layout: positionedDoc.layout,
    };

    // 4. Assert that the parsed document's event IDs match the layout keys
    const reloadedRefs = events(reloadedDoc.chain);
    expect(reloadedRefs[0].id).toBe(ref1.id);
    expect(reloadedRefs[1].id).toBe(ref2.id);
    expect(reloadedRefs[2].id).toBe(ref3.id);

    expect(reloadedDoc.layout[reloadedRefs[0].id]).toEqual(coords1);
    expect(reloadedDoc.layout[reloadedRefs[1].id]).toEqual(coords2);
    expect(reloadedDoc.layout[reloadedRefs[2].id]).toEqual(coords3);

    // Assert chainToFlow(doc) positions match the original coordinates!
    const flow = chainToFlow(reloadedDoc);
    const flowNode1 = flow.nodes.find((n) => n.id === reloadedRefs[0].id);
    const flowNode2 = flow.nodes.find((n) => n.id === reloadedRefs[1].id);
    const flowNode3 = flow.nodes.find((n) => n.id === reloadedRefs[2].id);

    expect(flowNode1?.position).toEqual(coords1);
    expect(flowNode2?.position).toEqual(coords2);
    expect(flowNode3?.position).toEqual(coords3);
  });

  it('maintains distinct coordinates under CFG reuse across reloads', () => {
    // AnalystAgent appears twice in the pipeline (CFG reuse)
    const cfgSource = 'AnalystAgent -> Reviewer -> AnalystAgent\n';
    const initialDoc = parse(cfgSource, 'cfg-pipeline');
    const refs = events(initialDoc.chain);

    expect(refs).toHaveLength(3);
    const [analyst1, reviewer, analyst2] = refs;

    // Must have different deterministic IDs even though they share the event name
    expect(analyst1.id).not.toBe(analyst2.id);
    expect(analyst1.id).toBe('occ_local__AnalystAgent_0');
    expect(analyst2.id).toBe('occ_local__AnalystAgent_1');

    const posAnalyst1 = { x: 50, y: 100 };
    const posReviewer = { x: 300, y: 100 };
    const posAnalyst2 = { x: 550, y: 250 };

    let positioned = setNodePosition(initialDoc, analyst1.id, posAnalyst1);
    positioned = setNodePosition(positioned, reviewer.id, posReviewer);
    positioned = setNodePosition(positioned, analyst2.id, posAnalyst2);

    // Emit and re-parse
    const emitted = emit(positioned);
    const parseResult = tryParse(emitted, 'cfg-pipeline');
    expect(parseResult.ok).toBe(true);
    if (!parseResult.ok) return;

    const reloaded: PointyDocument = {
      ...parseResult.doc,
      layout: positioned.layout,
    };

    const reloadedRefs = events(reloaded.chain);
    expect(reloadedRefs[0].id).toBe('occ_local__AnalystAgent_0');
    expect(reloadedRefs[1].id).toBe('occ_local__Reviewer_0');
    expect(reloadedRefs[2].id).toBe('occ_local__AnalystAgent_1');

    const flow = chainToFlow(reloaded);
    const nodeA1 = flow.nodes.find((n) => n.id === reloadedRefs[0].id);
    const nodeRev = flow.nodes.find((n) => n.id === reloadedRefs[1].id);
    const nodeA2 = flow.nodes.find((n) => n.id === reloadedRefs[2].id);

    expect(nodeA1?.position).toEqual(posAnalyst1);
    expect(nodeRev?.position).toEqual(posReviewer);
    expect(nodeA2?.position).toEqual(posAnalyst2);

    // Verify CFG reuse flag
    expect(nodeA1?.reused).toBe(false);
    expect(nodeA2?.reused).toBe(true);
  });

  it('generates identical occurrence IDs across multiple parses of the same source', () => {
    const source = `
hub::FetchData[timeout=30] -> MAP<ProcessData>[workers=4] |-> RouteDecision(
  0 -> DoSuccess -> hub::FetchData,
  1 -> DoFailure
)
`;
    const doc1 = parse(source);
    const doc2 = parse(source);

    const ids1 = events(doc1.chain).map((e) => e.id);
    const ids2 = events(doc2.chain).map((e) => e.id);

    expect(ids1).toEqual(ids2);
    expect(new Set(ids1).size).toBe(ids1.length);
  });

  describe('Layout reconciliation and fallbacks', () => {
    it('resolves position by name fallback when exact ID is not present', () => {
      const doc = parse('CustomTask\n');
      const ref = events(doc.chain)[0];

      // Layout only has name fallback, not exact ID
      const withNameLayout: PointyDocument = {
        ...doc,
        layout: {
          CustomTask: { x: 333, y: 444 },
        },
      };

      expect(resolveNodePosition(withNameLayout.layout, ref, 0, 0)).toEqual({ x: 333, y: 444 });
      const flow = chainToFlow(withNameLayout);
      expect(flow.nodes[0].position).toEqual({ x: 333, y: 444 });
    });

    it('resolves position by namespace::name fallback', () => {
      const doc = parse('hub::ExtractService\n');
      const ref = events(doc.chain)[0];

      const withNsLayout: PointyDocument = {
        ...doc,
        layout: {
          'hub::ExtractService': { x: 222, y: 555 },
        },
      };

      expect(resolveNodePosition(withNsLayout.layout, ref, 0, 0)).toEqual({ x: 222, y: 555 });
      const flow = chainToFlow(withNsLayout);
      expect(flow.nodes[0].position).toEqual({ x: 222, y: 555 });
    });

    it('resolves position by occurrence key fallback', () => {
      const doc = parse('First -> Second\n');
      const secondRef = events(doc.chain)[1];

      const withOccLayout: PointyDocument = {
        ...doc,
        layout: {
          occ_local__Second_0: { x: 600, y: 700 },
        },
      };

      expect(resolveNodePosition(withOccLayout.layout, secondRef, 0, 1)).toEqual({ x: 600, y: 700 });
      const flow = chainToFlow(withOccLayout);
      expect(flow.nodes[1].position).toEqual({ x: 600, y: 700 });
    });

    it('reconcileLayout mirrors staged temporary IDs to canonical occurrence keys', () => {
      const doc = parse('MyTask\n');
      const ref = events(doc.chain)[0];

      // Suppose ref.id was a temporary ID from staging before save
      const docWithTempId: PointyDocument = {
        ...doc,
        chain: { kind: 'event', ref: { ...ref, id: 'temp_staged_123' } },
        layout: {
          temp_staged_123: { x: 150, y: 250 },
        },
      };

      const reconciled = reconcileLayout(docWithTempId);
      // Canonical key should now be populated in layout
      expect(reconciled.layout['occ_local__MyTask_0']).toEqual({ x: 150, y: 250 });
      expect(reconciled.layout['MyTask']).toEqual({ x: 150, y: 250 });
      // Temporary ID is also kept
      expect(reconciled.layout['temp_staged_123']).toEqual({ x: 150, y: 250 });
    });

    it('updates canonical occurrence key when a temp-ID node is dragged a second time', () => {
      const doc = parse('MyTask\n');
      const ref = events(doc.chain)[0];

      // Simulate a newly staged/connected node with a temporary ID that was
      // already reconciled once at (100, 100), then dragged to (520, 340).
      const afterFirstSave = reconcileLayout({
        ...doc,
        chain: { kind: 'event', ref: { ...ref, id: 'temp_staged_123' } },
        layout: { temp_staged_123: { x: 100, y: 100 } },
      });
      expect(afterFirstSave.layout['occ_local__MyTask_0']).toEqual({ x: 100, y: 100 });

      const afterDrag = setNodePosition(afterFirstSave, 'temp_staged_123', { x: 520, y: 340 });
      const afterSecondSave = reconcileLayout(afterDrag);

      // Canonical key MUST reflect the latest dragged coordinates so reload
      // does not snap back to (100, 100).
      expect(afterSecondSave.layout['occ_local__MyTask_0']).toEqual({ x: 520, y: 340 });
      expect(afterSecondSave.layout['MyTask']).toEqual({ x: 520, y: 340 });
    });

    it('falls back to autoPosition only when no layout entries match', () => {
      const doc = parse('A -> B\n');
      const flow = chainToFlow(doc);

      expect(flow.nodes[0].position).toEqual({ x: 70, y: 130 });
      expect(flow.nodes[1].position).toEqual({ x: 70 + 310, y: 130 });
    });

    it('lays out 4+ sequential nodes left-to-right without wrapping backwards', () => {
      const doc = parse('A -> B -> C -> D\n');
      const flow = chainToFlow(doc);
      const xs = flow.nodes.map((n) => n.position.x);
      expect(xs[0]).toBeLessThan(xs[1]);
      expect(xs[1]).toBeLessThan(xs[2]);
      expect(xs[2]).toBeLessThan(xs[3]);
      // All on the same clean row
      expect(new Set(flow.nodes.map((n) => n.position.y)).size).toBe(1);
    });
  });
});
