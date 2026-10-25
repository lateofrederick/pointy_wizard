/**
 * Custom-event scaffolds — what "＋ New custom event" writes.
 *
 * The five START FROM templates shape the definition file the dialog creates:
 * same house style in every one (volnux import — lintDefinition rejects a
 * stub without it — docstring, `process`), one line of intent beyond that.
 * The preview in the dialog renders these live, so the code the user reads
 * is byte-for-byte the code Create writes.
 *
 * `result_evaluation_strategy` is a class-level directive (lintDefinition's
 * CLASS_ATTRS), so the Result evaluation select writes it HERE, into the
 * file — not onto the event occurrence, whose `[...]` attributes are
 * template-level concerns like `executor`.
 */

export type TemplateId = 'blank' | 'transform' | 'agent' | 'validator' | 'notifier';

export interface TemplateMeta {
  id: TemplateId;
  /** The operator glyph on the card, in the operator's colour. */
  glyph: string;
  glyphClass: string;
  name: string;
  blurb: string;
  /** Descriptors the scaffold jumps to with self.goto — what the emit card shows. */
  descriptors: number[];
}

export const TEMPLATES: TemplateMeta[] = [
  {
    id: 'blank',
    glyph: '{ }',
    glyphClass: 'text-tertiary',
    name: 'Blank',
    blurb: 'Empty process()',
    descriptors: [],
  },
  {
    id: 'transform',
    glyph: '->',
    glyphClass: 'text-seq',
    name: 'Transform',
    blurb: 'Reshape the payload',
    descriptors: [],
  },
  {
    id: 'agent',
    glyph: '|->',
    glyphClass: 'text-flow',
    name: 'AI Agent',
    blurb: 'Model call + branch',
    descriptors: [0, 1],
  },
  {
    id: 'validator',
    glyph: '✓',
    glyphClass: 'text-keyword',
    name: 'Validator',
    blurb: 'Pass or fail with reason',
    descriptors: [],
  },
  {
    id: 'notifier',
    glyph: '||',
    glyphClass: 'text-flow',
    name: 'Notifier',
    blurb: 'Side effect only',
    descriptors: [],
  },
];

/** The docstring the blank stub ships with — the house contract explanation. */
const HOUSE_DOCSTRING = `"""Return (ok, result). The second value is the RESULT, not a descriptor.

    For anything beyond success and failure, call
    self.goto(descriptor, ok, result) with an integer 0-9.
    """`;

/**
 * The definition file for a template. `resultEvaluation` is omitted by
 * attachDefinition, which must keep producing the original stub exactly.
 */
export function scaffoldFor(
  template: TemplateId,
  className: string,
  opts?: { resultEvaluation?: string },
): string {
  const strategy = opts?.resultEvaluation
    ? `\n    result_evaluation_strategy = "${opts.resultEvaluation}"\n`
    : '';

  const docstrings: Record<TemplateId, string> = {
    blank: HOUSE_DOCSTRING,
    transform: '"""Reshape the payload on its way through."""',
    agent: '"""Call a model, and branch when the score is weak."""',
    validator: '"""Pass the value through, or fail with the reason."""',
    notifier: '"""Fire a side effect; the pipeline does not wait on it."""',
  };

  const bodies: Record<TemplateId, string> = {
    blank: `    async def process(self, *args, **kwargs):
        return True, kwargs`,
    transform: `    async def process(self, payload, **kwargs):
        shaped = {k: v for k, v in payload.items() if v is not None}
        return True, shaped`,
    agent: `    async def process(self, message, **kwargs):
        tone = await self.model.classify(message)
        if tone.score < 0.5:
            self.goto(1, True, tone)
        return True, tone`,
    validator: `    async def process(self, value, **kwargs):
        if not value:
            return False, "validation failed: empty value"
        return True, value`,
    notifier: `    async def process(self, message, **kwargs):
        await self.notify(message)
        return True, None`,
  };

  return `from volnux import EventBase


class ${className}(EventBase):
    ${docstrings[template]}
${strategy}
${bodies[template]}
`;
}
