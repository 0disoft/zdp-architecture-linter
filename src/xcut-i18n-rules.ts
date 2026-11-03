import { analyzeContract, ContractParseError, isStructuredContract, type ContractAnalysis } from './contract-analysis.ts';
import { isJavaScriptSource } from './source-analysis.ts';
import { readPath as readValueAtPath } from './contract-value-helpers.ts';
import { readRepositoryText, repositoryFiles, collectRepositoryFiles, hasFileExtension } from './repository-file-index.ts';
import type { Diagnostic } from './diagnostics.ts';

const MESSAGE_KEY_RULE_ID = 'ZDP-XCUT-I18N-001';
const ACTIVE_LOCALE_RULE_ID = 'ZDP-XCUT-I18N-002';

const ROOT_I18N_CONTRACT_FILES = [
  'service.yaml',
  'service.yml',
  'product-spec.md',
  'i18n-contract.yaml',
  'i18n-contract.yml',
  'localization-contract.yaml',
  'localization-contract.yml'
] as const;

const I18N_CONTRACT_DIRECTORIES = [
  'contracts',
  'schemas',
  'messages',
  'locales',
  'src/messages'
] as const;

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

const MESSAGE_KEY_CONTRACT_PATTERN =
  /\b(?:message[_ -]?keys?|message key contract|i18n contract|localization catalog|check:localization|@zdp\/i18n-contract|platform-localization|zdp-platform-localization|saylo)\b/i;
const ACTIVE_LOCALE_DECLARATION_PATTERN =
  /\b(?:active[_ -]?locales?|locales\.active|active locale)\b/i;
const ZERO_FALLBACK_PROOF_PATTERN =
  /\b(?:production[_ -]?fallback[_ -]?messages?\s*:\s*0|production fallback (?:message )?0|fallback messages are not allowed|zero production fallback|zero[_ -]?fallback[_ -]?(?:required|proof)|production fallback count 0)\b/i;
const MESSAGE_KEY_FIELD = /^(?:message_?key|msg_?key|translation_?key|i18n_?key)$/i;
const LITERAL_UI_FIELD = /^(?:button_?label|cta_?label|cta_?text|tab_?label|empty_?state|loading_?text|error_?text|placeholder|aria_?label|title|heading|label)$/i;

export async function validateRepositoryI18nContract(input: {
  readonly repositoryRoot: string;
  readonly repositoryServiceContract: unknown;
}): Promise<readonly Diagnostic[]> {
  const files = await collectI18nContractFiles(input.repositoryRoot);
  const sources = await Promise.all(
    files.map(async (file) => ({
      file,
      source: await readRepositoryText(input.repositoryRoot, file)
    }))
  );
  const diagnostics: Diagnostic[] = [];
  const analyses: ContractAnalysis[] = [];
  const narratives: string[] = [];
  for (const { file, source } of sources) {
    if (!isStructuredContract(file) && !isJavaScriptSource(file)) { narratives.push(source); continue; }
    try {
      const analysis = analyzeContract(source, file);
      analyses.push(analysis);
      diagnostics.push(...validateLiteralUiContractFields(file, analysis));
    } catch (error) {
      if (!(error instanceof ContractParseError)) throw error;
      diagnostics.push(createI18nDiagnostic({ ruleId: MESSAGE_KEY_RULE_ID, file, path: 'document', message: error.message }));
    }
  }
  const narrative = narratives.join('\n');
  const fields = analyses.flatMap(analysis => analysis.fields);
  const meaningful = (value: unknown) => value !== false && value !== null && value !== undefined && value !== '';
  const hasMessageKeys = MESSAGE_KEY_CONTRACT_PATTERN.test(narrative) || analyses.some(analysis =>
    analysis.fields.some(field => /^(?:message_?keys?|message_keys_required|i18n_contract|localization_catalog)$/i.test(field.key) &&
      (field.value.kind !== 'scalar' || meaningful(field.value.value))) ||
    /\b(?:platform-localization|zdp-platform-localization|saylo|@zdp\/i18n-contract|check:localization)\b/.test(analysis.evidence));
  const diagnosticFile = files.includes('service.yaml') ? 'service.yaml' : 'service.yml';
  if (isUserFacingRepositoryContract(input.repositoryServiceContract) && !hasMessageKeys) {
    diagnostics.push(createI18nDiagnostic({ ruleId: MESSAGE_KEY_RULE_ID, file: diagnosticFile, path: 'i18n.message_keys_required',
      message: 'User-facing repositories must declare a message key or localization contract before hardcoded UI copy can ship.' }));
  }
  const hasActiveLocales = ACTIVE_LOCALE_DECLARATION_PATTERN.test(narrative) ||
    fields.some(field => /^(?:active_?locales?|locales\.active)$/i.test(field.key) &&
      (field.value.kind !== 'scalar' || meaningful(field.value.value)));
  const hasZeroFallback = ZERO_FALLBACK_PROOF_PATTERN.test(narrative) || fields.some(field =>
    (/^production_?fallback_?messages?$/i.test(field.key) && field.value.value === 0) ||
    (/^zero_?fallback_?(?:required|proof)$/i.test(field.key) && field.value.value === true));
  if (hasActiveLocales && !hasZeroFallback) diagnostics.push(createI18nDiagnostic({ ruleId: ACTIVE_LOCALE_RULE_ID,
    file: diagnosticFile, path: 'i18n.production_fallback_messages',
    message: 'Active locale declarations must prove production fallback message count is 0 or declare an equivalent zero-fallback proof.' }));
  return diagnostics;
}

function validateLiteralUiContractFields(file: string, analysis: ContractAnalysis): readonly Diagnostic[] {
  return analysis.objects.flatMap(object => {
    const hasKey = object.fields.some(field => MESSAGE_KEY_FIELD.test(field.key) &&
      typeof field.value.value === 'string' && field.value.value.trim().length > 0);
    if (hasKey) return [];
    return object.fields.filter(field => LITERAL_UI_FIELD.test(field.key) &&
      typeof field.value.value === 'string' && field.value.value.trim().length >= 2).map(field => createI18nDiagnostic({
        ruleId: MESSAGE_KEY_RULE_ID, file, path: `line.${field.line}`,
        message: 'User-facing UI copy in contracts must reference a message key instead of a literal label, title, placeholder, or state message.'
      }));
  });
}

async function collectI18nContractFiles(
  repositoryRoot: string
): Promise<readonly string[]> {
  const rootFiles = (
    await Promise.all(
      ROOT_I18N_CONTRACT_FILES.map(async (file) =>
        (await repositoryFiles(repositoryRoot).isFile(file)) ? [file] : []
      )
    )
  ).flat();
  const directoryFiles = (
    await Promise.all(
      I18N_CONTRACT_DIRECTORIES.map((directory) =>
        collectRepositoryFiles(repositoryRoot, directory, path => hasFileExtension(path, REVIEWED_FILE_EXTENSIONS))
      )
    )
  ).flat();

  return [...rootFiles, ...directoryFiles].sort((left, right) =>
    left.localeCompare(right)
  );
}

function isUserFacingRepositoryContract(value: unknown): boolean {
  return readBooleanAtPath(value, ['domain', 'user_facing']) === true;
}

function readBooleanAtPath(
  value: unknown,
  path: readonly string[]
): boolean | null {
  const candidate = readValueAtPath(value, path);

  return typeof candidate === 'boolean' ? candidate : null;
}

function createI18nDiagnostic(input: {
  readonly ruleId: typeof MESSAGE_KEY_RULE_ID | typeof ACTIVE_LOCALE_RULE_ID;
  readonly file: string;
  readonly path: string;
  readonly message: string;
}): Diagnostic {
  return {
    ruleId: input.ruleId,
    severity: 'error',
    file: input.file,
    path: input.path,
    message: input.message
  };
}
