import { readPath as readValueAtPath } from './contract-value-helpers.ts';
import { readRepositoryText, repositoryFiles, collectRepositoryFiles, hasFileExtension } from './repository-file-index.ts';
import type { Diagnostic } from './diagnostics.ts';

const SECHEADER_RULE_ID = 'ZDP-XCUT-SECHEADER-001';

const ROOT_SECURITY_HEADER_CONTRACT_FILES = [
  'service.yaml',
  'service.yml',
  'product-spec.md',
  'webpub.toml',
  'security-headers-contract.yaml',
  'security-headers-contract.yml',
  'security-header-contract.yaml',
  'security-header-contract.yml'
] as const;

const SECURITY_HEADER_CONTRACT_DIRECTORIES = [
  'contracts',
  'schemas'
] as const;

const REVIEWED_FILE_EXTENSIONS = [
  '.json',
  '.md',
  '.toml',
  '.yaml',
  '.yml'
] as const;

const SECURITY_HEADER_SURFACE_PATTERN =
  /\b(?:security headers?|content-security-policy|strict-transport-security|x-content-type-options|referrer-policy|permissions-policy|frame-ancestors|x-frame-options|csp|보안 헤더)\b/i;
const CSP_INLINE_UNSAFE_PATTERN = /'unsafe-(?:inline|eval)'|unsafe-(?:inline|eval)/i;
const CSP_INLINE_EXCEPTION_PATTERN =
  /\b(?:nonce|hash|sha256-|sha384-|sha512-|exception|reviewed exception|inline script reason|테마 초기화|예외)\b/i;

const REQUIRED_HEADER_GROUPS: readonly {
  readonly path: string;
  readonly message: string;
  readonly pattern: RegExp;
}[] = [
  {
    path: 'security_headers.content_security_policy',
    message:
      'Security header contracts must declare Content-Security-Policy for public web, auth UI, and app shell surfaces.',
    pattern: /\bContent-Security-Policy\b|\bCSP\b/i
  },
  {
    path: 'security_headers.strict_transport_security',
    message:
      'Security header contracts must declare Strict-Transport-Security for public web, auth UI, and app shell surfaces.',
    pattern: /\bStrict-Transport-Security\b|\bHSTS\b/i
  },
  {
    path: 'security_headers.x_content_type_options',
    message:
      'Security header contracts must declare X-Content-Type-Options for public web, auth UI, and app shell surfaces.',
    pattern: /\bX-Content-Type-Options\b/i
  },
  {
    path: 'security_headers.referrer_policy',
    message:
      'Security header contracts must declare Referrer-Policy for public web, auth UI, and app shell surfaces.',
    pattern: /\bReferrer-Policy\b/i
  },
  {
    path: 'security_headers.permissions_policy',
    message:
      'Security header contracts must declare Permissions-Policy for public web, auth UI, and app shell surfaces.',
    pattern: /\bPermissions-Policy\b/i
  },
  {
    path: 'security_headers.frame_ancestors',
    message:
      'Security header contracts must declare frame-ancestors or X-Frame-Options for public web, auth UI, and app shell surfaces.',
    pattern: /\bframe-ancestors\b|\bX-Frame-Options\b/i
  }
];

export async function validateRepositorySecurityHeaderContract(input: {
  readonly repositoryRoot: string;
  readonly repositoryServiceContract: unknown;
}): Promise<readonly Diagnostic[]> {
  if (!isSecurityHeaderContractRequired(input.repositoryServiceContract)) {
    return [];
  }

  const files = await collectSecurityHeaderContractFiles(input.repositoryRoot);

  if (files.length === 0) {
    return [
      createSecurityHeaderDiagnostic({
        file: 'service.yaml',
        path: 'security_headers.contract',
        message:
          'Public web, auth UI, and app shell repositories must declare the default security header contract in service.yaml or an equivalent contract.'
      })
    ];
  }

  const sources = await Promise.all(
    files.map(async (file) => ({
      file,
      source: await readRepositoryText(input.repositoryRoot, file)
    }))
  );
  const combinedSource = sources.map(({ source }) => source).join('\n');
  const preferredFile = findPreferredContractFile(sources);

  if (!SECURITY_HEADER_SURFACE_PATTERN.test(combinedSource)) {
    return [
      createSecurityHeaderDiagnostic({
        file: preferredFile,
        path: 'security_headers.contract',
        message:
          'Public web, auth UI, and app shell repositories must declare the default security header contract in service.yaml or an equivalent contract.'
      })
    ];
  }

  const diagnostics = REQUIRED_HEADER_GROUPS.flatMap((header) =>
    header.pattern.test(combinedSource)
      ? []
      : [
          createSecurityHeaderDiagnostic({
            file: preferredFile,
            path: header.path,
            message: header.message
          })
        ]
  );

  if (
    CSP_INLINE_UNSAFE_PATTERN.test(combinedSource) &&
    !CSP_INLINE_EXCEPTION_PATTERN.test(combinedSource)
  ) {
    diagnostics.push(
      createSecurityHeaderDiagnostic({
        file: preferredFile,
        path: 'security_headers.csp_inline_exception',
        message:
          'CSP unsafe-inline or unsafe-eval usage must include a nonce, hash, or reviewed exception reason.'
      })
    );
  }

  return diagnostics;
}

function isSecurityHeaderContractRequired(
  repositoryServiceContract: unknown
): boolean {
  if (readBooleanAtPath(repositoryServiceContract, ['domain', 'user_facing']) !== true) {
    return false;
  }

  const runtimeFramework = readStringAtPath(repositoryServiceContract, [
    'runtime',
    'framework'
  ]);
  const runtimeCore = readStringAtPath(repositoryServiceContract, ['runtime', 'core']);
  const runtimeEdge = readStringAtPath(repositoryServiceContract, ['runtime', 'edge']);
  const serviceId = readStringAtPath(repositoryServiceContract, ['service', 'id']);

  return [runtimeFramework, runtimeCore, runtimeEdge, serviceId]
    .filter((value): value is string => value !== null)
    .some((value) =>
      /\b(?:astro|svelte|sveltekit|auth-ui|app-shell|cloudflare|static-assets|web|console|admin)\b/i.test(
        value
      )
    );
}

function findPreferredContractFile(
  sources: readonly { readonly file: string; readonly source: string }[]
): string {
  return sources.find(({ file }) => /^service\.ya?ml$/i.test(file))?.file ??
    sources[0]?.file ??
    'service.yaml';
}

async function collectSecurityHeaderContractFiles(
  repositoryRoot: string
): Promise<readonly string[]> {
  const rootFiles = (
    await Promise.all(
      ROOT_SECURITY_HEADER_CONTRACT_FILES.map(async (file) =>
        (await repositoryFiles(repositoryRoot).isFile(file)) ? [file] : []
      )
    )
  ).flat();
  const directoryFiles = (
    await Promise.all(
      SECURITY_HEADER_CONTRACT_DIRECTORIES.map((directory) =>
        collectRepositoryFiles(repositoryRoot, directory, path => hasFileExtension(path, REVIEWED_FILE_EXTENSIONS))
      )
    )
  ).flat();

  return Array.from(new Set([...rootFiles, ...directoryFiles])).sort(
    (left, right) => left.localeCompare(right)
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

  return typeof candidate === 'string' ? candidate : null;
}

function createSecurityHeaderDiagnostic(input: {
  readonly file: string;
  readonly path: string;
  readonly message: string;
}): Diagnostic {
  return {
    ruleId: SECHEADER_RULE_ID,
    severity: 'warning',
    file: input.file,
    path: input.path,
    message: input.message
  };
}
