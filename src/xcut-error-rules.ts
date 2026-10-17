import { analyzeContract, ContractParseError, isStructuredContract, scalarValues, type ContractAnalysis, type ContractNode } from './contract-analysis.ts';
import { isJavaScriptSource } from './source-analysis.ts';
import { readPath as readValueAtPath } from './contract-value-helpers.ts';
import { readRepositoryText, repositoryFiles, collectRepositoryFiles, hasFileExtension } from './repository-file-index.ts';
import { basename } from 'node:path';
import type { Diagnostic } from './diagnostics.ts';

const ERROR_ENVELOPE_RULE_ID = 'ZDP-XCUT-ERROR-001';

const ROOT_ERROR_CONTRACT_FILES = [
  'service.yaml',
  'service.yml',
  'product-spec.md',
  'openapi.json',
  'openapi.yaml',
  'openapi.yml',
  'swagger.json',
  'swagger.yaml',
  'swagger.yml'
] as const;

const ERROR_CONTRACT_DIRECTORIES = ['contracts', 'schemas'] as const;
const REVIEWED_FILE_EXTENSIONS = [
  '.yaml',
  '.yml',
  '.json',
  '.md',
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs'
] as const;

const PUBLIC_API_EXPOSURES = new Set(['public', 'partner']);

const ERROR_CONTRACT_MARKER_PATTERN =
  /\b(?:error_envelope|error_response|error response|error schema|error object|standard error|api error)\b/i;
const ERROR_WRAPPER_PATTERN =
  /\berror_envelope\b|(^|[{\s,])["']?error["']?\s*:/im;
const ERROR_CODE_PATTERN = /\berror\.code\b|(^|[\s{,["'-])code($|[\s:,\]}"'-])/im;
const ERROR_MESSAGE_PATTERN =
  /\berror\.message\b|(^|[\s{,["'-])message($|[\s:,\]}"'-])/im;
const ERROR_REQUEST_ID_PATTERN =
  /\berror\.request_id\b|\brequest_id\b|\bx-request-id\b/i;

export async function validateRepositoryErrorEnvelopeContract(input: {
  readonly repositoryRoot: string;
  readonly repositoryServiceContract: unknown;
}): Promise<readonly Diagnostic[]> {
  const repositoryDeclaresPublicApi = isPublicApiRepositoryContract(
    input.repositoryServiceContract
  );
  const files = await collectErrorContractFiles(input.repositoryRoot);
  const diagnostics: Diagnostic[] = [];

  for (const file of files) {
    const source = await readRepositoryText(input.repositoryRoot, file);
    diagnostics.push(
      ...validateErrorContractSource({
        file,
        source,
        repositoryDeclaresPublicApi
      })
    );
  }

  return diagnostics;
}

function validateErrorContractSource(input: {
  readonly file: string;
  readonly source: string;
  readonly repositoryDeclaresPublicApi: boolean;
}): readonly Diagnostic[] {
  if (!isStructuredContract(input.file) && !isJavaScriptSource(input.file)) {
    // Markdown is a narrative contract, not executable object syntax.
    if (!ERROR_CONTRACT_MARKER_PATTERN.test(input.source)) return [];
    const fields: readonly (readonly [RegExp, string])[] = [
      [ERROR_WRAPPER_PATTERN, '`error`'], [ERROR_CODE_PATTERN, '`code`'],
      [ERROR_MESSAGE_PATTERN, '`message`'], [ERROR_REQUEST_ID_PATTERN, '`request_id`']
    ];
    const missing = fields.filter(([pattern]) => !pattern.test(input.source)).map(([, name]) => name);
    return missing.length ? [missingEnvelopeDiagnostic(input.file, missing)] : [];
  }
  let analysis: ContractAnalysis;
  try { analysis = analyzeContract(input.source, input.file); }
  catch (error) {
    if (!(error instanceof ContractParseError)) throw error;
    return [createErrorEnvelopeDiagnostic({ file: input.file, path: 'document', message: error.message })];
  }
  const envelopeFields = [
    ...analysis.fields.filter(field => /^(?:error|error_envelope|error_response|ErrorEnvelope)$/.test(field.key)),
    ...analysis.bindings.filter(field => /^(?:error_envelope|error_response|ErrorEnvelope)$/.test(field.key))
  ];
  const declaresErrorContract = !basename(input.file).toLowerCase().includes('catalog') &&
    (isErrorContractFileName(input.file) || envelopeFields.length > 0);
  if ((!input.repositoryDeclaresPublicApi && !declaresErrorContract) ||
    (!declaresErrorContract && !isRootServiceContract(input.file))) return [];
  const diagnostics: Diagnostic[] = [];
  for (const field of envelopeFields) {
    if (field.key === 'error' && typeof field.value.value === 'string') diagnostics.push(createErrorEnvelopeDiagnostic({
      file: input.file, path: `line.${field.line}`,
      message: 'Public API error responses must not expose raw string `error` values; use an envelope with `code`, `message`, and `request_id`.'
    }));
  }
  if (envelopeFields.length === 0 && analysis.objects.some(object =>
    object.fields.some(field => field.key === 'message' && typeof field.value.value === 'string'))) {
    diagnostics.push(createErrorEnvelopeDiagnostic({ file: input.file, path: 'error_envelope.wrapper',
      message: 'Public API error responses must use an `error` envelope instead of a top-level message-only object.' }));
  }
  const missing = new Set<string>();
  if (envelopeFields.length === 0) missing.add('`error`');
  const roots = envelopeFields.length ? envelopeFields.map(field => field.value) : analysis.roots;
  if (roots.length === 0) for (const name of ['code', 'message', 'request_id']) missing.add('`' + name + '`');
  for (const root of roots) {
    const declared = declaredEnvelopeFields(root);
    for (const name of ['code', 'message', 'request_id']) if (!declared.has(name)) missing.add('`' + name + '`');
  }
  if (missing.size) diagnostics.push(missingEnvelopeDiagnostic(input.file, [...missing]));
  return diagnostics;
}

function declaredEnvelopeFields(node: ContractNode): ReadonlySet<string> {
  const fields = new Set<string>();
  const visited = new Set<ContractNode>();
  function visit(node: ContractNode): void {
    if (visited.has(node)) return;
    visited.add(node);
    for (const field of node.fields) {
      if (['code', 'message', 'request_id'].includes(field.key)) fields.add(field.key);
      if (field.key === 'required' || field.key === 'required_fields') {
        for (const value of scalarValues(field.value)) if (typeof value === 'string') fields.add(value);
      }
      visit(field.value);
    }
    node.items.forEach(visit);
  }
  visit(node);
  return fields;
}

function missingEnvelopeDiagnostic(file: string, missingFields: readonly string[]): Diagnostic {
  return createErrorEnvelopeDiagnostic({ file, path: 'error_envelope.required_fields',
    message: `Public API error envelopes must declare an error object with ${missingFields.join(', ')}.` });
}

function isErrorContractFileName(file: string): boolean {
  const normalized = basename(file).toLowerCase();

  return (
    (normalized.includes('error') && !normalized.includes('catalog')) ||
    normalized === 'openapi.json' ||
    normalized === 'openapi.yaml' ||
    normalized === 'openapi.yml' ||
    normalized === 'swagger.json' ||
    normalized === 'swagger.yaml' ||
    normalized === 'swagger.yml'
  );
}

function isRootServiceContract(file: string): boolean {
  return file === 'service.yaml' || file === 'service.yml';
}

async function collectErrorContractFiles(
  repositoryRoot: string
): Promise<readonly string[]> {
  const rootFiles = (
    await Promise.all(
      ROOT_ERROR_CONTRACT_FILES.map(async (file) =>
        (await repositoryFiles(repositoryRoot).isFile(file)) ? [file] : []
      )
    )
  ).flat();
  const directoryFiles = (
    await Promise.all(
      ERROR_CONTRACT_DIRECTORIES.map((directory) =>
        collectRepositoryFiles(repositoryRoot, directory, path => hasFileExtension(path, REVIEWED_FILE_EXTENSIONS))
      )
    )
  ).flat();

  return [...rootFiles, ...directoryFiles].sort((left, right) =>
    left.localeCompare(right)
  );
}

function isPublicApiRepositoryContract(value: unknown): boolean {
  return (
    readBooleanAtPath(value, ['domain', 'public_api']) === true ||
    PUBLIC_API_EXPOSURES.has(readStringAtPath(value, ['api', 'exposure']) ?? '')
  );
}

function readBooleanAtPath(
  value: unknown,
  path: readonly string[]
): boolean | null {
  const candidate = readValueAtPath(value, path);

  return typeof candidate === 'boolean' ? candidate : null;
}

function readStringAtPath(
  value: unknown,
  path: readonly string[]
): string | null {
  const candidate = readValueAtPath(value, path);

  return typeof candidate === 'string' && candidate.trim().length > 0
    ? candidate.trim()
    : null;
}

function createErrorEnvelopeDiagnostic(input: {
  readonly file: string;
  readonly path: string;
  readonly message: string;
}): Diagnostic {
  return {
    ruleId: ERROR_ENVELOPE_RULE_ID,
    severity: 'error',
    file: input.file,
    path: input.path,
    message: input.message
  };
}
