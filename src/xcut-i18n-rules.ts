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
  '.tsx'
] as const;

const MESSAGE_KEY_CONTRACT_PATTERN =
  /\b(?:message[_ -]?keys?|message key contract|i18n contract|localization catalog|check:localization|@zdp\/i18n-contract|platform-localization|zdp-platform-localization)\b/i;
const ACTIVE_LOCALE_DECLARATION_PATTERN =
  /\b(?:active[_ -]?locales?|locales\.active|active locale)\b/i;
const ZERO_FALLBACK_PROOF_PATTERN =
  /\b(?:production[_ -]?fallback[_ -]?messages?\s*:\s*0|production fallback (?:message )?0|fallback messages are not allowed|zero production fallback|zero[_ -]?fallback[_ -]?(?:required|proof)|production fallback count 0)\b/i;
const FORBIDDEN_CONTEXT_PATTERN =
  /\b(?:forbidden|not allowed|must not|prohibit(?:ed)?|reject(?:ed)?|ban(?:ned)?|금지|허용하지|허용 안|차단)\b/i;
const MESSAGE_KEY_CONTEXT_PATTERN =
  /\b(?:message[_ -]?key|messageKey|msg[_ -]?key|translation[_ -]?key|i18n[_ -]?key)\b/i;
const LITERAL_UI_CONTRACT_FIELD_PATTERN =
  /\b(?:button_label|buttonLabel|cta_label|ctaLabel|cta_text|ctaText|tab_label|tabLabel|empty_state|emptyState|loading_text|loadingText|error_text|errorText|placeholder|aria_label|ariaLabel|title|heading|label)\s*:\s*["'`][^"'`]{2,}["'`]/;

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
  const combinedSource = sources.map(({ source }) => source).join('\n');
  const diagnostics: Diagnostic[] = [];

  if (isUserFacingRepositoryContract(input.repositoryServiceContract)) {
    diagnostics.push(
      ...validateUserFacingMessageKeyContract({
        files,
        combinedSource
      })
    );
  }

  for (const { file, source } of sources) {
    diagnostics.push(...validateLiteralUiContractFields(file, source));
  }

  diagnostics.push(
    ...validateActiveLocaleFallbackContract({
      files,
      combinedSource
    })
  );

  return diagnostics;
}

function validateUserFacingMessageKeyContract(input: {
  readonly files: readonly string[];
  readonly combinedSource: string;
}): readonly Diagnostic[] {
  if (MESSAGE_KEY_CONTRACT_PATTERN.test(input.combinedSource)) {
    return [];
  }

  return [
    createI18nDiagnostic({
      ruleId: MESSAGE_KEY_RULE_ID,
      file: input.files.includes('service.yaml') ? 'service.yaml' : 'service.yml',
      path: 'i18n.message_keys_required',
      message:
        'User-facing repositories must declare a message key or localization contract before hardcoded UI copy can ship.'
    })
  ];
}

function validateLiteralUiContractFields(
  file: string,
  source: string
): readonly Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const lines = source.split(/\r?\n/);

  lines.forEach((line, index) => {
    if (
      line.trim().length === 0 ||
      FORBIDDEN_CONTEXT_PATTERN.test(line) ||
      !LITERAL_UI_CONTRACT_FIELD_PATTERN.test(line)
    ) {
      return;
    }

    const nearbySource = lines
      .slice(Math.max(0, index - 2), Math.min(lines.length, index + 3))
      .join('\n');

    if (MESSAGE_KEY_CONTEXT_PATTERN.test(nearbySource)) {
      return;
    }

    diagnostics.push(
      createI18nDiagnostic({
        ruleId: MESSAGE_KEY_RULE_ID,
        file,
        path: `line.${index + 1}`,
        message:
          'User-facing UI copy in contracts must reference a message key instead of a literal label, title, placeholder, or state message.'
      })
    );
  });

  return diagnostics;
}

function validateActiveLocaleFallbackContract(input: {
  readonly files: readonly string[];
  readonly combinedSource: string;
}): readonly Diagnostic[] {
  if (!ACTIVE_LOCALE_DECLARATION_PATTERN.test(input.combinedSource)) {
    return [];
  }

  if (ZERO_FALLBACK_PROOF_PATTERN.test(input.combinedSource)) {
    return [];
  }

  return [
    createI18nDiagnostic({
      ruleId: ACTIVE_LOCALE_RULE_ID,
      file: input.files.includes('service.yaml') ? 'service.yaml' : 'service.yml',
      path: 'i18n.production_fallback_messages',
      message:
        'Active locale declarations must prove production fallback message count is 0 or declare an equivalent zero-fallback proof.'
    })
  ];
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
