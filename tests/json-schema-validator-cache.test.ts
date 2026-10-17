import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { compileJsonSchemaFile, compileJsonSchemaSources } from '../src/json-schema-validator-cache.ts';

describe('JSON Schema validator cache', () => {
  test('shares compilation for source graphs and invalidates when a referenced schema changes', async () => {
    const input = {
      absolutePath: join(import.meta.dir, 'source-graph.json'),
      source: JSON.stringify({ $id: 'https://example.test/root.json', type: 'object', properties: { value: { $ref: 'shared.json' } } }),
      referencedSources: [JSON.stringify({ $id: 'https://example.test/shared.json', type: 'string', format: 'date-time' })]
    };
    const [first, second] = await Promise.all([compileJsonSchemaSources(input), compileJsonSchemaSources(input)]);
    expect(second).toBe(first);
    expect(first({ value: 'bad-date' })).toBe(false);
    expect(first({ value: '2026-10-17T00:00:00Z' })).toBe(true);
    input.referencedSources[0] = JSON.stringify({ $id: 'https://example.test/shared.json', type: 'string', const: 'replacement' });
    const changed = await compileJsonSchemaSources(input);
    expect(changed).not.toBe(first);
    expect(changed({ value: 'replacement' })).toBe(true);
    expect(changed({ value: '2026-10-17T00:00:00Z' })).toBe(false);
    await expect(compileJsonSchemaSources({ ...input, referencedSources: [] })).rejects.toThrow();
    expect(await compileJsonSchemaSources(input)).toBe(changed);
  });

  test('captures reference arrays before asynchronous compilation and checks their formats', async () => {
    const input = {
      absolutePath: join(import.meta.dir, 'source-graph-formats.json'),
      source: JSON.stringify({ $id: 'https://example.test/root.json', $ref: 'shared.json' }),
      referencedSources: [JSON.stringify({ $id: 'https://example.test/shared.json', type: 'string', format: 'date-time' })]
    };
    const pending = compileJsonSchemaSources(input);
    input.referencedSources.length = 0;
    expect((await pending)('bad-date')).toBe(false);
    const referencedSources = [JSON.stringify({ $id: 'https://example.test/shared.json', type: 'string', format: 'unknown-format' })];
    await expect(compileJsonSchemaSources({ ...input, referencedSources })).rejects.toThrow('Unsupported JSON Schema format');
    expect((await compileJsonSchemaSources({ ...input, referencedSources, validateFormats: false }))('anything')).toBe(true);
  });

  test('captures format mode before reading and never poisons the opposite cache key', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zdp-schema-cache-mode-'));
    const schemaPath = join(root, 'schema.json');
    try {
      await writeFile(schemaPath, JSON.stringify({ type: 'string', format: 'date-time' }));
      const input = { absolutePath: schemaPath, validateFormats: true };
      const pending = compileJsonSchemaFile(input);
      input.validateFormats = false;
      const validate = await pending;
      expect(validate('not-a-date')).toBe(false);
      const cached = await compileJsonSchemaFile({ absolutePath: schemaPath });
      expect(cached('not-a-date')).toBe(false);
      expect(cached).toBe(validate);
      expect((await compileJsonSchemaFile({ absolutePath: schemaPath, validateFormats: false }))('not-a-date')).toBe(true);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  test('checks formats in unevaluated schemas without inspecting example payloads', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zdp-schema-unevaluated-'));
    const schemaPath = join(root, 'schema.json');
    try {
      for (const keyword of ['unevaluatedProperties', 'unevaluatedItems']) {
        const type = keyword === 'unevaluatedProperties' ? 'object' : 'array';
        const schema = { type, [keyword]: { type: 'string', format: 'unsupported-format' } };
        await writeFile(schemaPath, JSON.stringify(schema));
        await expect(compileJsonSchemaFile({ absolutePath: schemaPath })).rejects.toThrow('Unsupported JSON Schema format');
        const unchecked = await compileJsonSchemaFile({ absolutePath: schemaPath, validateFormats: false });
        expect(unchecked(type === 'object' ? { extra: 'anything' } : ['anything'])).toBe(true);
        await writeFile(schemaPath, JSON.stringify({
          type, [keyword]: { type: 'string', format: 'date-time' },
          examples: [{ format: 'example-data' }]
        }));
        const validate = await compileJsonSchemaFile({ absolutePath: schemaPath });
        expect(validate(type === 'object' ? { extra: 'bad-date' } : ['bad-date'])).toBe(false);
        expect(validate(type === 'object' ? { extra: '2026-10-08T00:00:00Z' } : ['2026-10-08T00:00:00Z'])).toBe(true);
      }
    } finally { await rm(root, { recursive: true, force: true }); }
  });

  test('validates standard formats and rejects unsupported ones without changing formats-off', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zdp-schema-formats-'));
    const schemaPath = join(root, 'schema.json');
    try {
      await writeFile(schemaPath, JSON.stringify({ type: 'string', format: 'date-time' }));
      const validate = await compileJsonSchemaFile({ absolutePath: schemaPath });
      expect(validate('not-a-date')).toBe(false);
      expect(validate('2026-10-07T00:00:00Z')).toBe(true);
      const unchecked = await compileJsonSchemaFile({ absolutePath: schemaPath, validateFormats: false });
      expect(unchecked('not-a-date')).toBe(true);
      await writeFile(schemaPath, JSON.stringify({ type: 'string', format: 'unsupported-format' }));
      await expect(compileJsonSchemaFile({ absolutePath: schemaPath })).rejects.toThrow('Unsupported JSON Schema format');
    } finally { await rm(root, { recursive: true, force: true }); }
  });
  test('reuses an unchanged source and recompiles the same path after a change', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zdp-schema-cache-'));
    const schemaPath = join(root, 'schema.json');

    try {
      await writeFile(schemaPath, createSchema('value'), 'utf8');

      const first = await compileJsonSchemaFile({ absolutePath: schemaPath });
      const second = await compileJsonSchemaFile({ absolutePath: schemaPath });

      expect(second).toBe(first);
      expect(first({ value: 'ok' })).toBe(true);

      await writeFile(schemaPath, createSchema('replacement'), 'utf8');
      const changed = await compileJsonSchemaFile({ absolutePath: schemaPath });

      expect(changed).not.toBe(first);
      expect(changed({ value: 'stale' })).toBe(false);
      expect(changed({ replacement: 'fresh' })).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  test('deduplicates concurrent compilation for the same unchanged source', async () => {
    const root = await mkdtemp(join(tmpdir(), 'zdp-schema-cache-concurrent-'));
    const schemaPath = join(root, 'schema.json');

    try {
      await writeFile(schemaPath, createSchema('value'), 'utf8');

      const [first, second, third] = await Promise.all([
        compileJsonSchemaFile({ absolutePath: schemaPath }),
        compileJsonSchemaFile({ absolutePath: schemaPath }),
        compileJsonSchemaFile({ absolutePath: schemaPath })
      ]);

      expect(second).toBe(first);
      expect(third).toBe(first);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

function createSchema(requiredField: string): string {
  return JSON.stringify({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    type: 'object',
    additionalProperties: false,
    required: [requiredField],
    properties: {
      [requiredField]: { type: 'string' }
    }
  });
}
