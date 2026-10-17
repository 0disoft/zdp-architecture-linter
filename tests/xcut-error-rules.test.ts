import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, test } from 'bun:test';
import { validateRepositoryErrorEnvelopeContract } from '../src/xcut-error-rules.ts';

test.each([
  ['yaml', 'responses:\n  404:\n    "error": >-\n      must not leak'],
  ['json', '{"responses":{"404":{"error":\n"must not leak"}}}'],
  ['ts', 'export const error_response = {\n  ["error"]:\n    `must not leak`\n} as const;'],
  ['jsx', 'export const error_response = {error: "must not leak"};'],
  ['mjs', 'export const error_response = {error: "must not leak"};'],
  ['yml', 'text: &text must not leak\nresponses:\n  404:\n    error: *text']
])('detects multiline and aliased raw errors in %s without prose-word exemptions', async (extension, source) => {
  await withRepositoryRoot({ [`contracts/error-envelope.${extension}`]: source }, async repositoryRoot => {
    const diagnostics = await validateRepositoryErrorEnvelopeContract({ repositoryRoot, repositoryServiceContract: {} });
    expect(diagnostics.some(diagnostic => diagnostic.path.startsWith('line.') && diagnostic.message.includes('raw string'))).toBe(true);
  });
});

test('does not treat comments, strings and Markdown examples as error objects', async () => {
  await withRepositoryRoot({
    'contracts/notes.ts': '/* error: "fake" */\nconst example = `error: "also fake"`;\nexport const safe = true;',
    'product-spec.md': 'Forbidden example: {"error": "fake"}',
    'contracts/error-envelope.yaml': '# error: "fake"\nerror_envelope:\n  required_fields: [code, message, request_id]\n'
  }, async repositoryRoot => {
    expect(await validateRepositoryErrorEnvelopeContract({ repositoryRoot, repositoryServiceContract: {} })).toEqual([]);
  });
});

test('comments and unrelated objects cannot provide required envelope fields', async () => {
  await withRepositoryRoot({ 'contracts/error-envelope.yaml':
    '# code message request_id\nmetadata: {code: ok, message: info, request_id: id}\nerror: {message: missing fields}\n'
  }, async repositoryRoot => {
    const diagnostics = await validateRepositoryErrorEnvelopeContract({ repositoryRoot, repositoryServiceContract: {} });
    expect(diagnostics.find(diagnostic => diagnostic.path === 'error_envelope.required_fields')?.message)
      .toContain('`code`, `request_id`');
  });
});

test.each([
  'export interface ErrorEnvelope { error: { code: string; message: string; request_id: string } }',
  'type Payload = {code: string; message: string; request_id: string}; export type ErrorEnvelope = {error: Payload};',
  'export const error_envelope = {code: codeValue, message: textValue, request_id: requestId};'
])('preserves valid TypeScript contract shapes: %s', async source => {
  await withRepositoryRoot({ 'contracts/error-envelope.ts': source }, async repositoryRoot => {
    expect(await validateRepositoryErrorEnvelopeContract({ repositoryRoot, repositoryServiceContract: {} })).toEqual([]);
  });
});

test('reports malformed and cyclic contracts as file diagnostics and continues other files', async () => {
  await withRepositoryRoot({
    'contracts/broken.yaml': 'value: [',
    'contracts/cycle.yaml': 'cycle: &cycle {self: *cycle}',
    'contracts/errors.ts': 'export const error_response = { error: "bad" };'
  }, async repositoryRoot => {
    const diagnostics = await validateRepositoryErrorEnvelopeContract({ repositoryRoot, repositoryServiceContract: {} });
    expect(diagnostics.filter(diagnostic => diagnostic.path === 'document').map(diagnostic => diagnostic.file))
      .toEqual(['contracts/broken.yaml', 'contracts/cycle.yaml']);
    expect(diagnostics.some(diagnostic => diagnostic.file === 'contracts/errors.ts' && diagnostic.path === 'line.1')).toBe(true);
  });
});

describe('cross-cutting error envelope rules', () => {
  test('skips repositories without public API or error contract files', async () => {
    await withRepositoryRoot({}, async (repositoryRoot) => {
      const diagnostics = await validateRepositoryErrorEnvelopeContract({
        repositoryRoot,
        repositoryServiceContract: {
          domain: {
            public_api: false
          },
          api: {
            exposure: 'none'
          }
        }
      });

      expect(diagnostics).toEqual([]);
    });
  });

  test('skips non-public service notes that mention errors without declaring an error contract', async () => {
    await withRepositoryRoot(
      {
        'service.yaml': `
domain:
  public_api: false
notes:
  - CLI JSON envelope contract success for implemented commands and expected errors.
`
      },
      async (repositoryRoot) => {
        const diagnostics = await validateRepositoryErrorEnvelopeContract({
          repositoryRoot,
          repositoryServiceContract: {
            domain: {
              public_api: false
            },
            api: {
              exposure: 'none'
            }
          }
        });

        expect(diagnostics).toEqual([]);
      }
    );
  });

  test('passes standard API error envelope contracts', async () => {
    await withRepositoryRoot(
      {
        'contracts/error-envelope.yaml': `
error_envelope:
  required_fields:
    - code
    - message
    - request_id
`,
        'contracts/openapi.yaml': `
openapi: 3.1.0
components:
  schemas:
    ErrorEnvelope:
      type: object
      required: [error]
      properties:
        error:
          type: object
          required: [code, message, request_id]
          properties:
            code:
              type: string
            message:
              type: string
            request_id:
              type: string
`
      },
      async (repositoryRoot) => {
        const diagnostics = await validateRepositoryErrorEnvelopeContract({
          repositoryRoot,
          repositoryServiceContract: {
            domain: {
              public_api: true
            },
            api: {
              exposure: 'public'
            }
          }
        });

        expect(diagnostics).toEqual([]);
      }
    );
  });

  test('fails raw string error responses in public API contracts', async () => {
    await withRepositoryRoot(
      {
        'contracts/api-errors.yaml': `
responses:
  404:
    error: "not found"
`
      },
      async (repositoryRoot) => {
        const diagnostics = await validateRepositoryErrorEnvelopeContract({
          repositoryRoot,
          repositoryServiceContract: {
            domain: {
              public_api: true
            },
            api: {
              exposure: 'public'
            }
          }
        });

        expect(diagnostics).toContainEqual({
          ruleId: 'ZDP-XCUT-ERROR-001',
          severity: 'error',
          file: 'contracts/api-errors.yaml',
          path: 'line.3',
          message:
            'Public API error responses must not expose raw string `error` values; use an envelope with `code`, `message`, and `request_id`.'
        });
      }
    );
  });

  test('does not treat an error code catalog as an error envelope', async () => {
    await withRepositoryRoot(
      {
        'contracts/error-code-catalog.yaml': `
error_code_catalog:
  schema_version: 1
  entries:
    - code: not_found
      http_status: 404
      localization_key: api.errors.not_found
`
      },
      async (repositoryRoot) => {
        const diagnostics = await validateRepositoryErrorEnvelopeContract({
          repositoryRoot,
          repositoryServiceContract: {
            domain: { public_api: true },
            api: { exposure: 'public' }
          }
        });

        expect(diagnostics).toEqual([]);
      }
    );
  });

  test('does not require an inline envelope from a contract that references the shared one', async () => {
    await withRepositoryRoot(
      {
        'contracts/apis/core-api/doubloon-approval.yaml': `
doubloon_approval:
  error_envelope_ref: contracts/error-envelope.yaml
  errors:
    400: validation_failed
    503: unavailable
`
      },
      async (repositoryRoot) => {
        const diagnostics = await validateRepositoryErrorEnvelopeContract({
          repositoryRoot,
          repositoryServiceContract: {
            domain: { public_api: true },
            api: { exposure: 'public' }
          }
        });

        expect(diagnostics).toEqual([]);
      }
    );
  });

  test('fails message-only error response contracts', async () => {
    await withRepositoryRoot(
      {
        'openapi.yaml': `
openapi: 3.1.0
paths:
  /v1/widgets:
    get:
      responses:
        "404":
          description: error response
          content:
            application/json:
              example: { "message": "not found" }
`
      },
      async (repositoryRoot) => {
        const diagnostics = await validateRepositoryErrorEnvelopeContract({
          repositoryRoot,
          repositoryServiceContract: {
            domain: {
              public_api: true
            },
            api: {
              exposure: 'public'
            }
          }
        });

        expect(diagnostics).toContainEqual({
          ruleId: 'ZDP-XCUT-ERROR-001',
          severity: 'error',
          file: 'openapi.yaml',
          path: 'error_envelope.wrapper',
          message:
            'Public API error responses must use an `error` envelope instead of a top-level message-only object.'
        });
        expect(diagnostics).toContainEqual({
          ruleId: 'ZDP-XCUT-ERROR-001',
          severity: 'error',
          file: 'openapi.yaml',
          path: 'error_envelope.required_fields',
          message:
            'Public API error envelopes must declare an error object with `error`, `code`, `request_id`.'
        });
      }
    );
  });

  test('fails public service contracts that do not declare an error envelope', async () => {
    await withRepositoryRoot(
      {
        'service.yaml': `
domain:
  public_api: true
api:
  exposure: public
`
      },
      async (repositoryRoot) => {
        const diagnostics = await validateRepositoryErrorEnvelopeContract({
          repositoryRoot,
          repositoryServiceContract: {
            domain: {
              public_api: true
            },
            api: {
              exposure: 'public'
            }
          }
        });

        expect(diagnostics).toContainEqual({
          ruleId: 'ZDP-XCUT-ERROR-001',
          severity: 'error',
          file: 'service.yaml',
          path: 'error_envelope.required_fields',
          message:
            'Public API error envelopes must declare an error object with `error`, `code`, `message`, `request_id`.'
        });
      }
    );
  });
});

async function withRepositoryRoot(
  files: Record<string, string>,
  callback: (repositoryRoot: string) => Promise<void>
): Promise<void> {
  const repositoryRoot = await mkdtemp(
    join(tmpdir(), 'zdp-architecture-linter-xcut-error-')
  );

  try {
    for (const [file, source] of Object.entries(files)) {
      const fullPath = join(repositoryRoot, file);
      await mkdir(dirname(fullPath), { recursive: true });
      await writeFile(fullPath, source.trimStart(), 'utf8');
    }

    await callback(repositoryRoot);
  } finally {
    await rm(repositoryRoot, { recursive: true, force: true });
  }
}
