import { createHash } from 'node:crypto';

export const ARCHITECTURE_INPUT_ROOTS = ['catalogs', 'rules', 'schemas', 'fixtures', 'docs', 'adr', 'ROADMAP.md'] as const;
export const MAX_ARCHITECTURE_INPUT_FILES = 50000;
export const MAX_ARCHITECTURE_INPUT_BYTES = 256 * 1024 * 1024;

export interface ArchitectureFileDigest {
  readonly path: string;
  readonly sha256: string;
  readonly bytes: number;
}

export interface ArchitectureInputManifest {
  readonly sha256: string;
  readonly policySha256: string;
  readonly schemaSha256: string;
  readonly fileCount: number;
  readonly bytes: number;
  readonly scope: readonly string[];
}

export function isArchitectureInputPath(path: string): boolean {
  return ARCHITECTURE_INPUT_ROOTS.some(root => path === root || path.startsWith(`${root}/`));
}

/** Keep the v1 byte-level encoding identical for Git buffers and worktree streams. */
export function createArchitectureInputManifest(digests: readonly ArchitectureFileDigest[]): ArchitectureInputManifest {
  const files = [...digests].sort((left, right) => left.path < right.path ? -1 : left.path > right.path ? 1 : 0);
  const digest = (selected: readonly ArchitectureFileDigest[]): string => createHash('sha256')
    .update(JSON.stringify(['architecture-input-manifest/v1', selected])).digest('hex');
  return {
    sha256: digest(files), policySha256: digest(files.filter(file => file.path.startsWith('rules/'))),
    schemaSha256: digest(files.filter(file => file.path.startsWith('schemas/'))),
    fileCount: files.length, bytes: files.reduce((total, file) => total + file.bytes, 0), scope: ARCHITECTURE_INPUT_ROOTS
  };
}

export function hashArchitectureInputBlobs(blobs: readonly { readonly path: string; readonly content: Buffer }[]): ArchitectureInputManifest {
  const files: ArchitectureFileDigest[] = [];
  const paths = new Set<string>();
  let bytes = 0;
  for (const blob of blobs) {
    if (!isArchitectureInputPath(blob.path)) continue;
    if (blob.path.includes('\\') || blob.path.includes('\0') || blob.path.split('/').some(part => !part || part === '.' || part === '..'))
      throw new Error('Architecture manifest paths must be relative descendants.');
    if (paths.has(blob.path)) throw new Error('Architecture manifest contains duplicate paths.');
    paths.add(blob.path);
    bytes += blob.content.length;
    if (files.length >= MAX_ARCHITECTURE_INPUT_FILES || bytes > MAX_ARCHITECTURE_INPUT_BYTES)
      throw new Error('Architecture input manifest exceeds its resource limit.');
    files.push({ path: blob.path, sha256: createHash('sha256').update(blob.content).digest('hex'), bytes: blob.content.length });
  }
  return createArchitectureInputManifest(files);
}
