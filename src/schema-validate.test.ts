import { describe, it, expect } from 'vitest';
import { prepareSchema, validateAgainstSchema, InvalidSchemaError } from './schema-validate.js';

const VOTE_SCHEMA = {
  type: 'object',
  properties: {
    role: { type: 'string', enum: ['core', 'face', 'scaffold'] },
    confidence: { type: 'number' },
  },
  required: ['role', 'confidence'],
  additionalProperties: false,
};

describe('schema-validate/validateAgainstSchema', () => {
  it('accepts a value matching the schema', () => {
    const r = validateAgainstSchema({ role: 'core', confidence: 0.9 }, VOTE_SCHEMA);
    expect(r.valid).toBe(true);
    expect(r.error).toBeUndefined();
  });

  it('rejects a missing required property with a readable error', () => {
    const r = validateAgainstSchema({ role: 'core' }, VOTE_SCHEMA);
    expect(r.valid).toBe(false);
    expect(r.error).toBeTruthy();
    expect(r.error).toContain('confidence');
  });

  it('rejects an out-of-enum value', () => {
    const r = validateAgainstSchema({ role: 'nope', confidence: 1 }, VOTE_SCHEMA);
    expect(r.valid).toBe(false);
    expect(r.error).toMatch(/role/);
  });

  it('rejects extra properties when additionalProperties is false', () => {
    const r = validateAgainstSchema(
      { role: 'core', confidence: 1, extra: true },
      VOTE_SCHEMA
    );
    expect(r.valid).toBe(false);
  });

  it('reuses a cached validator for the same schema (no throw on repeat)', () => {
    const a = validateAgainstSchema({ role: 'face', confidence: 0 }, VOTE_SCHEMA);
    const b = validateAgainstSchema({ role: 'face', confidence: 0 }, VOTE_SCHEMA);
    expect(a.valid).toBe(true);
    expect(b.valid).toBe(true);
  });

  it('throws InvalidSchemaError for a non-compilable schema', () => {
    // `type` must be a string/array of strings, not a number
    expect(() => validateAgainstSchema({}, { type: 123 } as any)).toThrow(
      InvalidSchemaError
    );
  });
});

describe('schema-validate/ReDoS guard', () => {
  // A guard-less validate() of a catastrophic-backtracking pattern against a
  // non-matching string blocks the event loop for minutes; each case here must
  // instead throw synchronously and return fast.
  const EVIL = '^(a+)+$';
  const BAD_INPUT = 'a'.repeat(40) + '!';

  it('rejects a top-level pattern vulnerable to catastrophic backtracking', () => {
    const t0 = performance.now();
    expect(() =>
      validateAgainstSchema(BAD_INPUT, { type: 'string', pattern: EVIL })
    ).toThrow(InvalidSchemaError);
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('stops a Unicode pattern too, which pattern screening used to miss', () => {
    const t0 = performance.now();
    expect(() =>
      validateAgainstSchema(BAD_INPUT, { type: 'string', pattern: '^(\\p{L}+)+$' })
    ).toThrow(/ReDoS/);
    expect(performance.now() - t0).toBeLessThan(3000);
  });

  it('stops an unsafe pattern in nested schemas, $refs and patternProperties keys', () => {
    const evil = { type: 'string', pattern: EVIL };
    const cases: Array<[unknown, Record<string, unknown>]> = [
      [{ name: BAD_INPUT }, { type: 'object', properties: { name: evil } }],
      [BAD_INPUT, { $defs: { a: evil }, allOf: [{ $ref: '#/$defs/a' }] }],
      [{ [BAD_INPUT]: 1 }, { type: 'object', patternProperties: { [EVIL]: { type: 'string' } } }],
      [{ [BAD_INPUT]: 1 }, { patternProperties: { [EVIL]: {} }, additionalProperties: false }],
    ];
    for (const [value, schema] of cases) {
      expect(() => validateAgainstSchema(value, schema)).toThrow(InvalidSchemaError);
    }
  });

  it('keeps working after a timeout', () => {
    expect(() =>
      validateAgainstSchema(BAD_INPUT, { type: 'string', pattern: EVIL })
    ).toThrow();
    expect(validateAgainstSchema('ok', { type: 'string' })).toEqual({ valid: true });
  });

  it.each([
    ['e-mail', '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$', 'a@b.co', 'nope'],
    ['Zod e-mail', "^(?!\\.)(?!.*\\.\\.)([A-Za-z0-9_'+\\-\\.]*)[A-Za-z0-9_+-]@([A-Za-z0-9][A-Za-z0-9\\-]*\\.)+[A-Za-z]{2,}$", 'a@b.co', 'a@b'],
    ['IPv4', '^(?:(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)\\.){3}(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)$', '10.0.0.1', '10.0.0'],
  ])('accepts an ordinary %s pattern', (_name, pattern, good, bad) => {
    expect(validateAgainstSchema(good, { type: 'string', pattern }).valid).toBe(true);
    expect(validateAgainstSchema(bad, { type: 'string', pattern }).valid).toBe(false);
  });
});

describe('schema-validate/dialects and isolation', () => {
  it.each([
    'https://json-schema.org/draft/2020-12/schema', // what Zod's toJSONSchema() writes
    'https://json-schema.org/draft/2019-09/schema',
    'http://json-schema.org/draft-07/schema#',
    'http://json-schema.org/draft-04/schema#',
  ])('accepts a schema that declares %s', ($schema) => {
    const schema = { $schema, type: 'object', required: ['a'] };
    expect(validateAgainstSchema({ a: 1 }, schema).valid).toBe(true);
    expect(validateAgainstSchema({}, schema).valid).toBe(false);
  });

  it('applies 2020-12 keywords when the schema asks for them', () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      prefixItems: [{ type: 'string' }],
    };
    expect(validateAgainstSchema([1], schema).valid).toBe(false);
  });

  it('notices newer keywords when no dialect is declared', () => {
    expect(validateAgainstSchema([1], { prefixItems: [{ type: 'string' }] }).valid).toBe(false);
    // The draft-07 way of saying it keeps working
    expect(validateAgainstSchema([1], { items: [{ type: 'string' }] }).valid).toBe(false);
  });

  it('ignores $async, which would report every answer as valid', () => {
    const schema = { $async: true, type: 'object', required: ['name'] };
    expect(validateAgainstSchema({ wrong: 1 }, schema).valid).toBe(false);
    expect(validateAgainstSchema({ name: 'x' }, schema).valid).toBe(true);
  });

  it('accepts a large schema without calling it a ReDoS', () => {
    const properties = Object.fromEntries(
      Array.from({ length: 1000 }, (_, i) => [`p${i}`, { type: 'object', properties: { a: { type: 'string' } } }])
    );
    expect(validateAgainstSchema({ p7: { a: 1 } }, { type: 'object', properties }).valid).toBe(false);
  });

  it('keeps the error short however much is wrong', () => {
    const schema = { type: 'array', items: { type: 'number' } };
    const { error } = validateAgainstSchema(Array(5000).fill('x'), schema);
    expect(error!.length).toBeLessThan(2100);
    expect(error).toContain('and 4980 more');
  });

  it('accepts a changed schema that kept its $id', () => {
    const $id = 'https://example.com/thing';
    expect(validateAgainstSchema(1, { $id, type: 'string' }).valid).toBe(false);
    expect(validateAgainstSchema(1, { $id, type: 'number' }).valid).toBe(true);
  });

  it('does not resolve a $ref into a schema from another call', () => {
    validateAgainstSchema(1, { $id: 'https://example.com/private', type: 'number' });
    expect(() => prepareSchema({ $ref: 'https://example.com/private' })).toThrow(
      InvalidSchemaError
    );
  });

  it('survives an absurdly deep schema', () => {
    let schema: Record<string, unknown> = { type: 'string' };
    for (let i = 0; i < 20_000; i++) schema = { not: schema };
    expect(() => validateAgainstSchema('x', schema)).toThrow();
  });
});
