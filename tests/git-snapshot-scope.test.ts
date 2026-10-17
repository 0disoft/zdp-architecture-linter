import { expect, test } from 'bun:test';
import { execFileSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { ARCHITECTURE_INPUT_ROOTS, hashArchitectureInputBlobs } from '../src/architecture-input-manifest.ts';
import { readGitTreeBlobs } from '../src/git-snapshot-reader.ts';
import { loadArchitectureSnapshot } from '../src/git-architecture-snapshot.ts';
import { hashArchitectureInputs, loadProvenanceSnapshot } from '../src/diff-provenance.ts';

async function withGitFiles(files: Record<string, string | Buffer>, run: (root: string, git: (...args: string[]) => string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), 'zdp-snapshot-scope-'));
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'core.hooksPath=', '-c', 'commit.gpgsign=false', '-c', 'user.name=Snapshot Test',
    '-c', 'user.email=snapshot@example.invalid', '-C', root, ...args
  ], { encoding: 'utf8', stdio: 'pipe' }).trim();
  try {
    git('init');
    for (const [path, content] of Object.entries(files)) {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), content);
    }
    git('add', '--all'); git('commit', '-m', 'fixture');
    await run(root, git);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('filters Git entries before payload limits and materializes only architecture inputs for diff', async () => {
  const files = Object.fromEntries(ARCHITECTURE_INPUT_ROOTS.map(root => [
    root === 'ROADMAP.md' ? root : `${root}/한글 file.bin`, Buffer.from([0, 255, 13, 10])
  ]));
  await withGitFiles({ ...files, 'src/unused.bin': Buffer.alloc(8192), 'docs-backup/ignored.md': 'outside', 'ROADMAP.md.bak': 'outside' }, async root => {
    const limits = { maxFiles: 7, maxFileBytes: 4, maxTotalBytes: 28 };
    const blobs = await readGitTreeBlobs(root, 'HEAD', limits, 'architecture');
    expect(blobs.map(blob => blob.path).sort()).toEqual(Object.keys(files).sort());
    expect(blobs.every(blob => blob.content.equals(Buffer.from([0, 255, 13, 10])))).toBe(true);
    await expect(readGitTreeBlobs(root, 'HEAD', limits)).rejects.toThrow();
    const { snapshot } = await loadProvenanceSnapshot(root, 'HEAD');
    const expectedManifest = hashArchitectureInputBlobs(blobs);
    try {
      expect(await readFile(join(snapshot.root, 'ROADMAP.md'))).toEqual(files['ROADMAP.md']!);
      expect(snapshot.inputManifest).toEqual(expectedManifest);
      expect(expectedManifest).toEqual(await hashArchitectureInputs(snapshot.root));
      await expect(access(join(snapshot.root, 'src/unused.bin'))).rejects.toMatchObject({ code: 'ENOENT' });
      await expect(access(join(snapshot.root, 'docs-backup/ignored.md'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally { await snapshot.cleanup(); }
    await expect(access(snapshot.root)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(snapshot.inputManifest).toEqual(expectedManifest);
  });
});

test('ignores out-of-scope symlinks but rejects symlinks inside selected inputs', async () => {
  await withGitFiles({ 'catalogs/ok.yaml': 'ok', 'target.txt': 'outside' }, async (root, git) => {
    const oid = git('rev-parse', 'HEAD:target.txt');
    git('update-index', '--add', '--cacheinfo', `120000,${oid},unused-link`);
    git('commit', '-m', 'outside link');
    expect((await readGitTreeBlobs(root, 'HEAD', {}, 'architecture')).map(blob => blob.path)).toEqual(['catalogs/ok.yaml']);
    git('update-index', '--add', '--cacheinfo', `120000,${oid},catalogs/link.yaml`);
    git('commit', '-m', 'selected link');
    await expect(readGitTreeBlobs(root, 'HEAD', {}, 'architecture')).rejects.toThrow('requires regular blobs');
  });
});

test('keeps selected paths relative to an architecture subdirectory of a Git repository', async () => {
  await withGitFiles({ 'architecture/catalogs/input.yaml': 'nested', 'catalogs/outside.yaml': 'outside' }, async root => {
    const snapshot = await loadArchitectureSnapshot({ architectureRoot: join(root, 'architecture'), ref: 'HEAD', scope: 'architecture' });
    try {
      expect(await readFile(join(snapshot.root, 'catalogs/input.yaml'), 'utf8')).toBe('nested');
      await expect(access(join(snapshot.root, 'catalogs/outside.yaml'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally { await snapshot.cleanup(); }
  });
});

test('returns an empty scoped snapshot when none of the input roots are tracked', async () => {
  await withGitFiles({ 'README.md': 'unrelated' }, async root => {
    expect(await readGitTreeBlobs(root, 'HEAD', {}, 'architecture')).toEqual([]);
  });
});
