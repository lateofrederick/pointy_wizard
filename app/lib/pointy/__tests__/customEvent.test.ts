import { describe, expect, it } from 'vitest';
import {
  attachDefinition,
  blankEvent,
  createCustomEvent,
  customEventTiles,
  eventAvailable,
} from '../edit';
import { scaffoldFor, TEMPLATES } from '../../definition/scaffolds';
import { emptyDocument } from '../../../types/pointy';
import type { PointyDocument } from '../../../types/pointy';
import type { CustomEventSpec } from '../edit';

/**
 * The New custom event dialog's model side: the name contract, and what
 * Create writes. The dialog itself is shell; these are the rules it shows.
 */

const spec = (over: Partial<CustomEventSpec> = {}): CustomEventSpec => ({
  name: 'ClassifyTone',
  category: 'AI & AGENTS',
  executor: 'THREADPOOL_EXECUTOR',
  resultEvaluation: 'SUCCESS_ON_ALL_EVENTS_SUCCESS',
  retry: undefined,
  template: 'blank',
  placeOnCanvas: true,
  ...over,
});

/** A pipeline with one wired event, so new events stage instead of rooting. */
function docWithChain(): PointyDocument {
  return { ...emptyDocument(), chain: { kind: 'event', ref: blankEvent('Starter') } };
}

describe('eventAvailable — the name contract', () => {
  it('accepts a PascalCase name that collides with nothing', () => {
    expect(eventAvailable(emptyDocument(), 'ClassifyTone')).toBeNull();
  });

  it('refuses the empty name and non-PascalCase, each with its reason', () => {
    expect(eventAvailable(emptyDocument(), '')).toMatch(/Name the event/);
    expect(eventAvailable(emptyDocument(), 'classifyTone')).toMatch(/PascalCase/);
    expect(eventAvailable(emptyDocument(), 'classify_tone')).toMatch(/PascalCase/);
    expect(eventAvailable(emptyDocument(), 'A')).toMatch(/PascalCase/);
  });

  it('refuses a name already used in the pipeline — wired, staged, or filed', () => {
    let doc: PointyDocument = {
      ...emptyDocument(),
      chain: { kind: 'event', ref: { ...blankEvent('Extract'), name: 'ClassifyTone' } },
    };
    expect(eventAvailable(doc, 'ClassifyTone')).toMatch(/already used/);

    doc = createCustomEvent(docWithChain(), spec()).doc; // stages ClassifyTone
    expect(eventAvailable(doc, 'ClassifyTone')).toMatch(/already used/);

    const filed: PointyDocument = {
      ...emptyDocument(),
      definitions: { 'classify_tone.py': { filename: 'classify_tone.py', source: 'x' } },
    };
    expect(eventAvailable(filed, 'ClassifyTone')).toMatch(/already used/);
  });
});

describe('createCustomEvent — what Create writes', () => {
  it('stages the event named, attributed, categorised and linked to its file', () => {
    const { doc, id } = createCustomEvent(docWithChain(), spec({ retry: 2 }));

    const staged = doc.staged.find((s) => s.id === id)!;
    expect(staged.name).toBe('ClassifyTone');
    expect(staged.namespace).toBe('local');
    expect(staged.attributes).toEqual([
      { name: 'executor', value: { kind: 'literal', value: 'THREADPOOL_EXECUTOR' } },
    ]);
    expect(staged.retry).toBe(2);
    expect(staged.category).toBe('AI & AGENTS');
    expect(staged.definitionId).toBe('classify_tone.py');

    const file = doc.definitions['classify_tone.py'];
    expect(file.filename).toBe('classify_tone.py');
    expect(file.source).toContain('class ClassifyTone(EventBase):');
    expect(file.source).toContain('result_evaluation_strategy = "SUCCESS_ON_ALL_EVENTS_SUCCESS"');
  });

  it('keeps the placement grid the palette button used — never a stack', () => {
    const one = createCustomEvent(docWithChain(), spec());
    const two = createCustomEvent(one.doc, spec({ name: 'TransformPayload' }));
    expect(one.doc.layout[one.id]).toEqual({ x: 90, y: 90 });
    expect(two.doc.layout[two.id]).toEqual({ x: 90 + 250, y: 90 });
  });

  it('roots the first event in the chain — stageEvent’s rule stands', () => {
    const { doc, id } = createCustomEvent(emptyDocument(), spec());
    expect(doc.staged).toHaveLength(0);
    expect(doc.chain).toEqual({ kind: 'event', ref: expect.objectContaining({ id, name: 'ClassifyTone' }) });
  });

  it('retry below the minimum means off — nothing is written', () => {
    const { doc, id } = createCustomEvent(docWithChain(), spec({ retry: 1 }));
    expect(doc.staged.find((s) => s.id === id)!.retry).toBeUndefined();
  });

  it('writes the file without staging when Place on canvas is unchecked', () => {
    const { doc } = createCustomEvent(docWithChain(), spec({ placeOnCanvas: false }));
    expect(doc.staged).toHaveLength(0);
    expect(doc.layout).toEqual({});
    expect(Object.keys(doc.definitions)).toEqual(['classify_tone.py']);
  });

  it('never loses the category: it rides the definition, placed or not', () => {
    const placed = createCustomEvent(docWithChain(), spec()).doc;
    const unplaced = createCustomEvent(docWithChain(), spec({ placeOnCanvas: false })).doc;
    for (const doc of [placed, unplaced]) {
      expect(doc.definitions['classify_tone.py'].category).toBe('AI & AGENTS');
    }
  });

  it('lists itself in the palette: customEventTiles reads the class the source declares', () => {
    const placed = createCustomEvent(docWithChain(), spec()).doc;
    expect(customEventTiles(placed)).toEqual([
      { name: 'ClassifyTone', category: 'AI & AGENTS', definitionId: 'classify_tone.py' },
    ]);

    // An edited file: the tile follows the renamed class, not the filename.
    const edited = createCustomEvent(docWithChain(), spec({ source: 'class RenamedGuy(EventBase):\n    pass\n' })).doc;
    expect(customEventTiles(edited)[0].name).toBe('RenamedGuy');

    // A file with no readable class falls back to the filename's Pascal form.
    const bare = {
      ...docWithChain(),
      definitions: { 'plain_thing.py': { filename: 'plain_thing.py', source: 'print(1)\n' } },
    };
    expect(customEventTiles(bare).map((t) => t.name)).toContain('PlainThing');
  });

  it('round-trips: the file the preview showed is the file that lands', () => {
    const { doc } = createCustomEvent(docWithChain(), spec({ template: 'agent' }));
    expect(doc.definitions['classify_tone.py'].source).toBe(
      scaffoldFor('agent', 'ClassifyTone', {
        resultEvaluation: 'SUCCESS_ON_ALL_EVENTS_SUCCESS',
      }),
    );
  });

  it('an edited scaffold is what lands — the preview is the editor', () => {
    const { doc } = createCustomEvent(
      docWithChain(),
      spec({ source: 'from volnux import EventBase\n\nclass ClassifyTone(EventBase):\n    pass\n' }),
    );
    expect(doc.definitions['classify_tone.py'].source).toContain('class ClassifyTone(EventBase):');
    expect(doc.definitions['classify_tone.py'].source).not.toContain('result_evaluation_strategy');
  });
});

describe('scaffoldFor — the five START FROM templates', () => {
  it('keeps the house contract: volnux import in every template', () => {
    for (const t of TEMPLATES) {
      expect(scaffoldFor(t.id, 'X')).toContain('from volnux import EventBase');
    }
  });

  it('blank is byte-for-byte what Add event definition writes — one stub, one source', () => {
    const event = blankEvent('LocalGuy');
    const doc: PointyDocument = { ...emptyDocument(), chain: { kind: 'event', ref: event } };
    const attached = attachDefinition(doc, event.id);
    expect(attached.refused).toBeUndefined();
    expect(attached.doc!.definitions['local_guy.py'].source).toBe(
      scaffoldFor('blank', 'LocalGuy'),
    );
  });

  it('shapes each template beyond the blank process', () => {
    expect(scaffoldFor('transform', 'X')).toContain('shaped = {k: v for k, v in payload.items()');
    expect(scaffoldFor('agent', 'X')).toContain('self.goto(1, True, tone)');
    expect(scaffoldFor('validator', 'X')).toContain('return False, "validation failed: empty value"');
    expect(scaffoldFor('notifier', 'X')).toContain('await self.notify(message)');
  });

  it('omits the strategy line until the form asks for it', () => {
    expect(scaffoldFor('blank', 'X')).not.toContain('result_evaluation_strategy');
    expect(scaffoldFor('blank', 'X', { resultEvaluation: 'S' })).toContain(
      'result_evaluation_strategy = "S"',
    );
  });
});
