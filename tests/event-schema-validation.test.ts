import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import {
  validateEventCatalogSchema,
  validateEventSchemaReferences
} from '../src/event-schema-validation.ts';
import { getJsonSchemaValidatorCacheStats } from '../src/json-schema-validator-cache.ts';

const schemaSource = JSON.stringify({
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  additionalProperties: false,
  required: ['schema_version', 'events'],
  properties: {
    schema_version: { type: 'string' },
    events: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id',
          'description',
          'owner_repo',
          'schema_ref',
          'data_classes',
          'retention_days',
          'replay_supported',
          'dead_letter_required'
        ],
        properties: {
          id: {
            type: 'string',
            pattern: '^[a-z][a-z0-9-]*(\\.[a-z][a-z0-9-]*)+$'
          },
          description: { type: 'string' },
          owner_repo: { type: 'string' },
          schema_ref: { type: 'string' },
          data_classes: {
            type: 'array',
            items: { type: 'string' }
          },
          retention_days: { type: 'integer' },
          replay_supported: { type: 'boolean' },
          dead_letter_required: { type: 'boolean' }
        }
      }
    }
  }
});

describe('event catalog schema validation', () => {
  test('passes when events.yaml satisfies the event catalog schema', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const diagnostics = await validateEventCatalogSchema({
        architectureRoot,
        value: {
          schema_version: '0.1',
          events: [
            {
              id: 'deletion.request.created',
              description: 'Deletion request created.',
              owner_repo: 'zdp-core-platform',
              schema_ref: 'schemas/events/deletion-request-created.v1.json',
              data_classes: ['identity'],
              retention_days: 2555,
              replay_supported: true,
              dead_letter_required: true
            }
          ]
        }
      });

      expect(diagnostics).toEqual([]);
    });
  });

  test('fails when an event omits required delivery contract fields', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const diagnostics = await validateEventCatalogSchema({
        architectureRoot,
        value: {
          schema_version: '0.1',
          events: [
            {
              id: 'deletion.request.created',
              description: 'Deletion request created.',
              owner_repo: 'zdp-core-platform',
              data_classes: ['identity'],
              retention_days: 2555,
              replay_supported: true,
              dead_letter_required: true
            }
          ]
        }
      });

      expect(diagnostics).toEqual([
        {
          ruleId: 'ZDP-EVENT-001',
          severity: 'error',
          file: 'catalogs/events.yaml',
          path: 'events[0].schema_ref',
          message:
            "Event catalog violates `schemas/event.schema.json`: events[0].schema_ref must have required property 'schema_ref'"
        }
      ]);
    });
  });

  test('reports omitted event schema error count', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const diagnostics = await validateEventCatalogSchema({
        architectureRoot,
        value: {
          schema_version: '0.1',
          events: [{}]
        }
      });

      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]?.message).toContain(
        'and 3 more schema errors'
      );
    });
  });
});

describe('event schema references', () => {
  test('passes when schema_ref points to an existing JSON file under schemas/events', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const schemaRef = 'schemas/events/deletion-request-created.v1.json';

      await writeArchitectureFile(
        architectureRoot,
        schemaRef,
        JSON.stringify(createEventPayloadSchema(schemaRef))
      );

      const diagnostics = await validateEventSchemaReferences({
        architectureRoot,
        value: {
          events: [
            {
              id: 'deletion.request.created',
              schema_ref: schemaRef
            }
          ]
        }
      });

      expect(diagnostics).toEqual([]);
    });
  });

  test('passes when an event schema uses a local shared schema reference', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const schemaRef = 'schemas/events/web-page-viewed.v2.json';
      const privacySchemaRef = 'schemas/events/analytics-privacy-context.v1.json';

      await writeArchitectureFile(
        architectureRoot,
        privacySchemaRef,
        JSON.stringify({
          ...createEventPayloadSchema(privacySchemaRef),
          required: ['consent_state'],
          properties: {
            consent_state: { const: 'granted' }
          }
        })
      );
      await writeArchitectureFile(
        architectureRoot,
        schemaRef,
        JSON.stringify({
          ...createEventPayloadSchema(schemaRef),
          properties: {
            privacy_context: { $ref: 'analytics-privacy-context.v1.json' }
          }
        })
      );

      const diagnostics = await validateEventSchemaReferences({
        architectureRoot,
        value: {
          events: [{ id: 'web.page-viewed', schema_ref: schemaRef }]
        }
      });

      expect(diagnostics).toEqual([]);
    });
  });

  test('uses the common cache for duplicate event targets and rejects unsupported payload formats', async () => {
    await withEventSchemaRoot(async architectureRoot => {
      const schemaRef = 'schemas/events/formatted.v1.json';
      const schema = { ...createEventPayloadSchema(schemaRef), properties: { occurred_at: { type: 'string', format: 'date-time' } } };
      await writeArchitectureFile(architectureRoot, schemaRef, JSON.stringify(schema));
      const input = { architectureRoot, value: { events: [
        { id: 'test.first', schema_ref: schemaRef }, { id: 'test.second', schema_ref: schemaRef }
      ] } };
      const before = getJsonSchemaValidatorCacheStats();
      expect(await validateEventSchemaReferences(input)).toEqual([]);
      const after = getJsonSchemaValidatorCacheStats();
      expect(after.misses - before.misses).toBe(1);
      expect(after.hits - before.hits).toBe(1);
      schema.properties.occurred_at.format = 'unsupported-event-format';
      await writeArchitectureFile(architectureRoot, schemaRef, JSON.stringify(schema));
      const diagnostics = await validateEventSchemaReferences(input);
      expect(diagnostics).toHaveLength(2);
      expect(diagnostics.every(d => d.ruleId === 'ZDP-EVENT-003' && d.message.includes('Unsupported JSON Schema format'))).toBe(true);
    });
  });

  test('rechecks every transitive dependency before reusing a compiled event schema', async () => {
    await withEventSchemaRoot(async architectureRoot => {
      const schemaRef = 'schemas/events/main.v1.json';
      const sharedRef = 'schemas/events/shared.v1.json';
      const leafRef = 'schemas/events/leaf.v1.json';
      await writeArchitectureFile(architectureRoot, schemaRef, JSON.stringify({ ...createEventPayloadSchema(schemaRef), $ref: 'shared.v1.json' }));
      await writeArchitectureFile(architectureRoot, sharedRef, JSON.stringify({ ...createEventPayloadSchema(sharedRef), $ref: 'leaf.v1.json' }));
      const leaf = JSON.stringify({ ...createEventPayloadSchema(leafRef), properties: { timestamp: { type: 'string', format: 'date-time' } } });
      await writeArchitectureFile(architectureRoot, leafRef, leaf);
      const input = { architectureRoot, value: { events: [{ id: 'test.main', schema_ref: schemaRef }] } };
      expect(await validateEventSchemaReferences(input)).toEqual([]);
      await writeArchitectureFile(architectureRoot, leafRef, leaf.replace('date-time', 'unsupported-event-format'));
      expect((await validateEventSchemaReferences(input))[0]?.message).toContain('Unsupported JSON Schema format');
      await writeArchitectureFile(architectureRoot, leafRef, leaf.replace('leaf.v1.json', 'wrong.v1.json'));
      expect((await validateEventSchemaReferences(input))[0]?.message).toContain('matching $id');
      await writeArchitectureFile(architectureRoot, leafRef, '[invalid');
      expect((await validateEventSchemaReferences(input))[0]?.ruleId).toBe('ZDP-EVENT-003');
      await rm(join(architectureRoot, leafRef));
      expect((await validateEventSchemaReferences(input))[0]?.ruleId).toBe('ZDP-EVENT-003');
      await writeArchitectureFile(architectureRoot, leafRef, leaf);
      expect(await validateEventSchemaReferences(input)).toEqual([]);
    });
  });

  test('compiles mutually recursive local schemas without registering the root twice', async () => {
    await withEventSchemaRoot(async architectureRoot => {
      const schemaRef = 'schemas/events/recursive.v1.json';
      const sharedRef = 'schemas/events/shared.v1.json';
      await writeArchitectureFile(architectureRoot, schemaRef, JSON.stringify({
        ...createEventPayloadSchema(schemaRef), properties: {
          child: { $ref: 'recursive.v1.json' }, shared: { $ref: 'shared.v1.json' }
        }
      }));
      await writeArchitectureFile(architectureRoot, sharedRef, JSON.stringify({
        ...createEventPayloadSchema(sharedRef), properties: { parent: { $ref: 'recursive.v1.json' } }
      }));
      expect(await validateEventSchemaReferences({ architectureRoot, value: { events: [{ schema_ref: schemaRef }] } })).toEqual([]);
    });
  });

  test('rejects a dependency moved outside the selected root after warming the cache', async () => {
    await withEventSchemaRoot(async architectureRoot => {
      const schemaRef = 'schemas/events/main.v1.json';
      const sharedRef = 'schemas/events/shared/context.v1.json';
      const shared = JSON.stringify(createEventPayloadSchema(sharedRef));
      await writeArchitectureFile(architectureRoot, schemaRef, JSON.stringify({ ...createEventPayloadSchema(schemaRef), $ref: 'shared/context.v1.json' }));
      await writeArchitectureFile(architectureRoot, sharedRef, shared);
      const input = { architectureRoot, value: { events: [{ schema_ref: schemaRef }] } };
      expect(await validateEventSchemaReferences(input)).toEqual([]);
      const outside = await mkdtemp(join(tmpdir(), 'zdp-event-outside-'));
      const directory = join(architectureRoot, 'schemas/events/shared');
      try {
        await writeFile(join(outside, 'context.v1.json'), shared);
        await rm(directory, { recursive: true });
        await symlink(outside, directory, process.platform === 'win32' ? 'junction' : 'dir');
        const diagnostics = await validateEventSchemaReferences(input);
        expect(diagnostics[0]?.ruleId).toBe('ZDP-EVENT-003');
        expect(diagnostics[0]?.message).toContain('outside the selected root');
      } finally {
        await rm(directory, { recursive: true, force: true });
        await rm(outside, { recursive: true, force: true });
      }
    });
  });

  test('fails unresolved remote references without loading them over the network', async () => {
    await withEventSchemaRoot(async architectureRoot => {
      const schemaRef = 'schemas/events/remote.v1.json';
      await writeArchitectureFile(architectureRoot, schemaRef, JSON.stringify({
        ...createEventPayloadSchema(schemaRef), $ref: 'https://outside.invalid/schema.json'
      }));
      const diagnostics = await validateEventSchemaReferences({ architectureRoot, value: { events: [{ schema_ref: schemaRef }] } });
      expect(diagnostics[0]?.ruleId).toBe('ZDP-EVENT-003');
    });
  });

  test('fails when a local shared event schema reference is missing', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const schemaRef = 'schemas/events/web-page-viewed.v2.json';

      await writeArchitectureFile(
        architectureRoot,
        schemaRef,
        JSON.stringify({
          ...createEventPayloadSchema(schemaRef),
          properties: {
            privacy_context: { $ref: 'missing-privacy-context.v1.json' }
          }
        })
      );

      const diagnostics = await validateEventSchemaReferences({
        architectureRoot,
        value: {
          events: [{ id: 'web.page-viewed', schema_ref: schemaRef }]
        }
      });

      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({
        ruleId: 'ZDP-EVENT-003',
        severity: 'error',
        file: 'catalogs/events.yaml',
        path: 'events[0:web.page-viewed].schema_ref'
      });
      expect(diagnostics[0]?.message).toContain('missing-privacy-context.v1.json');
    });
  });

  test('fails when schema_ref points outside schemas/events', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const diagnostics = await validateEventSchemaReferences({
        architectureRoot,
        value: {
          events: [
            {
              id: 'deletion.request.created',
              schema_ref: '../events/deletion-request-created.v1.json'
            }
          ]
        }
      });

      expect(diagnostics).toEqual([
        {
          ruleId: 'ZDP-EVENT-002',
          severity: 'error',
          file: 'catalogs/events.yaml',
          path: 'events[0:deletion.request.created].schema_ref',
          message:
            'Event schema_ref `../events/deletion-request-created.v1.json` must point to a JSON file under `schemas/events/`.'
        }
      ]);
    });
  });

  test('fails when schema_ref target is missing', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const diagnostics = await validateEventSchemaReferences({
        architectureRoot,
        value: {
          events: [
            {
              id: 'deletion.request.created',
              schema_ref: 'schemas/events/deletion-request-created.v1.json'
            }
          ]
        }
      });

      expect(diagnostics).toEqual([
        {
          ruleId: 'ZDP-EVENT-002',
          severity: 'error',
          file: 'catalogs/events.yaml',
          path: 'events[0:deletion.request.created].schema_ref',
          message:
            'Event schema_ref target `schemas/events/deletion-request-created.v1.json` does not exist.'
        }
      ]);
    });
  });

  test('fails when schema_ref target declares a mismatched schema id', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const schemaRef = 'schemas/events/deletion-request-created.v1.json';

      await writeArchitectureFile(
        architectureRoot,
        schemaRef,
        JSON.stringify({
          ...createEventPayloadSchema(schemaRef),
          $id: 'https://zdp.zerodi.dev/schemas/events/other.v1.json'
        })
      );

      const diagnostics = await validateEventSchemaReferences({
        architectureRoot,
        value: {
          events: [
            {
              id: 'deletion.request.created',
              schema_ref: schemaRef
            }
          ]
        }
      });

      expect(diagnostics).toEqual([
        {
          ruleId: 'ZDP-EVENT-003',
          severity: 'error',
          file: 'catalogs/events.yaml',
          path: 'events[0:deletion.request.created].schema_ref',
          message:
            'Event schema_ref target `schemas/events/deletion-request-created.v1.json` must declare `$id: https://zdp.zerodi.dev/schemas/events/deletion-request-created.v1.json`.'
        }
      ]);
    });
  });

  test('fails when schema_ref target cannot compile as JSON Schema', async () => {
    await withEventSchemaRoot(async (architectureRoot) => {
      const schemaRef = 'schemas/events/deletion-request-created.v1.json';

      await writeArchitectureFile(
        architectureRoot,
        schemaRef,
        JSON.stringify({
          ...createEventPayloadSchema(schemaRef),
          type: 'not-a-json-schema-type'
        })
      );

      const diagnostics = await validateEventSchemaReferences({
        architectureRoot,
        value: {
          events: [
            {
              id: 'deletion.request.created',
              schema_ref: schemaRef
            }
          ]
        }
      });

      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({
        ruleId: 'ZDP-EVENT-003',
        severity: 'error',
        file: 'catalogs/events.yaml',
        path: 'events[0:deletion.request.created].schema_ref'
      });
      expect(diagnostics[0]?.message).toStartWith(
        'Event schema_ref target `schemas/events/deletion-request-created.v1.json` must compile as JSON Schema:'
      );
    });
  });
});

async function withEventSchemaRoot(
  callback: (architectureRoot: string) => Promise<void>
): Promise<void> {
  const architectureRoot = await mkdtemp(join(tmpdir(), 'zdp-event-schema-'));

  try {
    await writeArchitectureFile(architectureRoot, 'schemas/event.schema.json', schemaSource);
    await callback(architectureRoot);
  } finally {
    await rm(architectureRoot, { recursive: true, force: true });
  }
}

function createEventPayloadSchema(schemaRef: string): Record<string, unknown> {
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    $id: `https://zdp.zerodi.dev/${schemaRef}`,
    type: 'object',
    additionalProperties: false,
    properties: {
      event_id: { type: 'string' }
    }
  };
}

async function writeArchitectureFile(
  architectureRoot: string,
  relativePath: string,
  source: string
): Promise<void> {
  const absolutePath = join(architectureRoot, relativePath);

  await mkdir(dirname(absolutePath), { recursive: true });
  await writeFile(absolutePath, source, 'utf8');
}
