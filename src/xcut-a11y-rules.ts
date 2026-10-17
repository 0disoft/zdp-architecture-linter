import { analyzeContract, ContractParseError, isStructuredContract } from './contract-analysis.ts';
import { isJavaScriptSource } from './source-analysis.ts';
import { stripCommentsAndStringLiterals } from './source-proof.ts';
import { collectJsxA11yIssues } from './jsx-a11y.ts';
import { readPath as readValueAtPath } from './contract-value-helpers.ts';
import { readRepositoryText, repositoryFiles, collectRepositoryFiles, hasFileExtension } from './repository-file-index.ts';
import type { Diagnostic } from './diagnostics.ts';

const A11Y_RULE_ID = 'ZDP-XCUT-A11Y-001';

const ROOT_A11Y_CONTRACT_FILES = [
  'service.yaml',
  'service.yml',
  'product-spec.md',
  'a11y-contract.yaml',
  'a11y-contract.yml',
  'accessibility-contract.yaml',
  'accessibility-contract.yml'
] as const;

const A11Y_CONTRACT_DIRECTORIES = [
  'app',
  'components',
  'contracts',
  'routes',
  'schemas',
  'src/components',
  'src/lib/components',
  'src/pages',
  'src/routes'
] as const;

const REVIEWED_FILE_EXTENSIONS = [
  '.astro',
  '.css',
  '.html',
  '.js',
  '.jsx',
  '.json',
  '.md',
  '.svelte',
  '.ts',
  '.tsx',
  '.yaml',
  '.yml'
] as const;

const STATEFUL_UI_PATTERN =
  /\b(?:fetch|load\s*\(|async|Promise|form|table|grid|list|search|filter|pagination|providers|items|records|results|EmptyState|Skeleton|StatusToast|Progress)\b|<#?form\b|{#each\b/i;
const STATIC_CONTENT_ONLY_PATTERN =
  /\b(?:static public surface|static content|static astro copy|no datastore|does not implement product UI|minimal route skeleton|정적)\b/i;
const LOADING_STATE_PATTERN =
  /\b(?:loading|loaded|skeleton|spinner|progress|pending|submitting|aria-busy|busy|fallback|로딩)\b/i;
const EMPTY_STATE_PATTERN =
  /\b(?:empty|empty state|no records|no results|not found|zero results|provider list empty|fallback_paths|빈 상태|비어)\b/i;
const ERROR_STATE_PATTERN =
  /\b(?:error|invalid|alert|failure|failed|request_id|request id|retriable|retry|status|오류|에러|실패)\b/i;
const DATA_STATE_PATTERN =
  /\b(?:data state|data-ready|ready|success|content|records|results|items|loaded|provider|screen content|데이터)\b/i;
const A11Y_WIRING_PATTERN =
  /\b(?:accessibility|a11y|aria-|ariaLabel|aria-label|aria-labelledby|aria-describedby|role=|keyboard|focus|focus ring|label|describedby|prefers-reduced-motion|reduced motion|accessible name|접근성|키보드)\b/i;

const INPUT_TAG_PATTERN = /<input\b[^>]*>/g;
const BUTTON_BLOCK_PATTERN = /<button\b[\s\S]*?<\/button>/gi;
const CLICKABLE_NON_INTERACTIVE_TAG_PATTERN =
  /<(?:div|span|p|li|section|article)\b(?=[^>]*(?:onclick|on:click|onClick)\b)(?![^>]*\brole=)(?![^>]*\btabindex=)(?![^>]*(?:onkeydown|on:keydown|onKeyDown)\b)[^>]*>/gi;

export async function validateRepositoryA11yContract(input: {
  readonly repositoryRoot: string;
  readonly repositoryServiceContract: unknown;
}): Promise<readonly Diagnostic[]> {
  const files = await collectA11yContractFiles(input.repositoryRoot);

  if (files.length === 0) {
    return [];
  }

  if (!isUserFacingRepositoryContract(input.repositoryServiceContract)) return [];
  const diagnostics: Diagnostic[] = [];
  const sources: { file: string; source: string }[] = [];
  const jsxMessages = {
    input_label: 'Visible native inputs must have a label, aria-label, or aria-labelledby connection.',
    icon_button_name: 'Icon-only native buttons must provide an accessible name with aria-label, aria-labelledby, or visible text.',
    clickable_semantics: 'Clickable non-interactive elements must declare keyboard semantics with role, tabindex, and key handling, or use a native button/link.'
  };
  for (const file of files) {
    const source = await readRepositoryText(input.repositoryRoot, file);
    try {
      if (isJavaScriptSource(file)) {
        for (const issue of collectJsxA11yIssues(source, file)) diagnostics.push(createA11yDiagnostic({
          file, path: `a11y.${issue}`, message: jsxMessages[issue]
        }));
        sources.push({ file, source: stripCommentsAndStringLiterals(source, file) });
      } else if (isStructuredContract(file)) {
        sources.push({ file, source: analyzeContract(source, file).evidence });
      } else {
        // Keep the existing non-JSX markup adapter; documentation examples are not native elements.
        const markup = source.replace(/<!--[\s\S]*?-->/g, '');
        sources.push({ file, source: markup });
        if (/\.(?:svelte|astro|html)$/i.test(file)) {
          diagnostics.push(...validateNativeInputLabels(file, markup), ...validateIconOnlyButtons(file, markup),
            ...validateClickableNonInteractiveElements(file, markup));
        }
      }
    } catch (error) {
      if (!(error instanceof ContractParseError)) throw error;
      diagnostics.push(createA11yDiagnostic({ file, path: 'document', message: error.message }));
    }
  }
  diagnostics.unshift(...validateScreenStateContract({ sources, combinedSource: sources.map(item => item.source).join('\n') }));
  return diagnostics;
}

function validateScreenStateContract(input: {
  readonly sources: readonly { readonly file: string; readonly source: string }[];
  readonly combinedSource: string;
}): readonly Diagnostic[] {
  const statefulSurface = input.sources.find(({ source }) =>
    declaresStatefulUiSurface(source)
  );

  if (statefulSurface === undefined) {
    return [];
  }

  if (STATIC_CONTENT_ONLY_PATTERN.test(input.combinedSource)) {
    return [];
  }

  if (
    LOADING_STATE_PATTERN.test(input.combinedSource) &&
    EMPTY_STATE_PATTERN.test(input.combinedSource) &&
    ERROR_STATE_PATTERN.test(input.combinedSource) &&
    DATA_STATE_PATTERN.test(input.combinedSource) &&
    A11Y_WIRING_PATTERN.test(input.combinedSource)
  ) {
    return [];
  }

  return [
    createA11yDiagnostic({
      file: statefulSurface.file,
      path: 'a11y.screen_states',
      message:
        'Stateful user-facing UI surfaces must declare loading, empty, error, and data states plus basic accessibility wiring evidence.'
    })
  ];
}

function validateNativeInputLabels(
  file: string,
  source: string
): readonly Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  for (const tag of source.matchAll(INPUT_TAG_PATTERN)) {
    if (
      isHiddenOrNonTextInput(tag[0]) ||
      hasAccessibleName(tag[0]) ||
      isInsideLabel(source, tag.index)
    ) {
      continue;
    }

    const id = readAttribute(tag[0], 'id');
    if (id !== null && hasLabelForId(source, id)) {
      continue;
    }

    diagnostics.push(
      createA11yDiagnostic({
        file,
        path: 'a11y.input_label',
        message:
          'Visible native inputs must have a label, aria-label, or aria-labelledby connection.'
      })
    );
    break;
  }

  return diagnostics;
}

function validateIconOnlyButtons(
  file: string,
  source: string
): readonly Diagnostic[] {
  const diagnostics: Diagnostic[] = [];

  for (const block of source.matchAll(BUTTON_BLOCK_PATTERN)) {
    if (!containsOnlyHiddenIcon(block[0]) || hasAccessibleName(block[0])) {
      continue;
    }

    diagnostics.push(
      createA11yDiagnostic({
        file,
        path: 'a11y.icon_button_name',
        message:
          'Icon-only native buttons must provide an accessible name with aria-label, aria-labelledby, or visible text.'
      })
    );
    break;
  }

  return diagnostics;
}

function validateClickableNonInteractiveElements(
  file: string,
  source: string
): readonly Diagnostic[] {
  if (!CLICKABLE_NON_INTERACTIVE_TAG_PATTERN.test(source)) {
    return [];
  }

  return [
    createA11yDiagnostic({
      file,
      path: 'a11y.clickable_semantics',
      message:
        'Clickable non-interactive elements must declare keyboard semantics with role, tabindex, and key handling, or use a native button/link.'
    })
  ];
}

function declaresStatefulUiSurface(source: string): boolean {
  return source.split(/\r?\n/).some((line) => {
    const trimmed = line.trim();

    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      return false;
    }

    return STATEFUL_UI_PATTERN.test(trimmed);
  });
}

async function collectA11yContractFiles(
  repositoryRoot: string
): Promise<readonly string[]> {
  const rootFiles = (
    await Promise.all(
      ROOT_A11Y_CONTRACT_FILES.map(async (file) =>
        (await repositoryFiles(repositoryRoot).isFile(file)) ? [file] : []
      )
    )
  ).flat();
  const directoryFiles = (
    await Promise.all(
      A11Y_CONTRACT_DIRECTORIES.map((directory) =>
        collectRepositoryFiles(repositoryRoot, directory, path => hasFileExtension(path, REVIEWED_FILE_EXTENSIONS))
      )
    )
  ).flat();

  return Array.from(new Set([...rootFiles, ...directoryFiles])).sort(
    (left, right) => left.localeCompare(right)
  );
}

function isHiddenOrNonTextInput(tag: string): boolean {
  const type = readAttribute(tag, 'type')?.toLowerCase();

  return (
    type === 'hidden' ||
    type === 'button' ||
    type === 'submit' ||
    type === 'reset' ||
    type === 'image'
  );
}

function hasAccessibleName(source: string): boolean {
  return /\b(?:aria-label|aria-labelledby|ariaLabel|labelledBy|labelledby)=/i.test(
    source
  );
}

function hasLabelForId(source: string, id: string): boolean {
  const escapedId = escapeRegExp(id);
  const staticLabelPattern = new RegExp(
    `<label\\b[^>]*\\bfor=["']${escapedId}["'][^>]*>`,
    'i'
  );

  return (
    staticLabelPattern.test(source) ||
    /\b<Label\b[^>]*\bforId=\{?id\}?/i.test(source) ||
    /\b<Label\b[^>]*\bfor=\{?id\}?/i.test(source)
  );
}

function containsOnlyHiddenIcon(block: string): boolean {
  const withoutScript = block.replace(/<script[\s\S]*?<\/script>/gi, '');
  const visibleText = withoutScript
    .replace(/<svg[\s\S]*?<\/svg>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\{#[\s\S]*?\}/g, '')
    .replace(/\{:[\s\S]*?\}/g, '')
    .replace(/\{\/[\s\S]*?\}/g, '')
    .replace(/\{[^}]+\}/g, 'text')
    .trim();

  return /<svg\b/i.test(block) && visibleText.length === 0;
}

function isInsideLabel(source: string, index: number): boolean {
  const before = source.slice(0, index);
  const lastOpenLabel = before.lastIndexOf('<label');
  const lastCloseLabel = before.lastIndexOf('</label>');

  return lastOpenLabel > lastCloseLabel;
}

function readAttribute(tag: string, name: string): string | null {
  const match = tag.match(
    new RegExp(`\\b${escapeRegExp(name)}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i')
  );

  return match?.[1] ?? match?.[2] ?? null;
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

function createA11yDiagnostic(input: {
  readonly file: string;
  readonly path: string;
  readonly message: string;
}): Diagnostic {
  return {
    ruleId: A11Y_RULE_ID,
    severity: 'error',
    file: input.file,
    path: input.path,
    message: input.message
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
