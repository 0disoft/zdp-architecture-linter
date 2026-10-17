import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { RepositoryFileIndex, readRepositoryText, repositoryFiles, withRepositoryFiles } from '../src/repository-file-index.ts';

async function withRoots(run: (root: string, outside: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'zdp-repository-files-'));
  const outside = await mkdtemp(join(tmpdir(), 'zdp-repository-outside-'));
  try { await run(root, outside); }
  finally { await Promise.all([rm(root, { recursive: true, force: true }), rm(outside, { recursive: true, force: true })]); }
}

test('concurrent consumers share content and overlapping unfiltered directory trees', async () => {
  await withRoots(async (root) => {
    await mkdir(join(root, 'contracts/nested'), { recursive: true });
    await mkdir(join(root, 'contracts/node_modules'), { recursive: true });
    await writeFile(join(root, 'contracts/nested/schema.json'), '{}');
    await writeFile(join(root, 'contracts/notes.md'), '# notes');
    await writeFile(join(root, 'contracts/node_modules/ignored.json'), '{}');
    const files = new RepositoryFileIndex(root);
    await withRepositoryFiles(files, async () => {
      const results = await Promise.all([
        repositoryFiles(root).collectFiles('contracts', path => path.endsWith('.json')),
        repositoryFiles(root).collectFiles('contracts', path => path.endsWith('.md')),
        repositoryFiles(root).collectFiles('contracts/nested'),
        ...Array.from({ length: 34 }, () => readRepositoryText(root, 'contracts/nested/schema.json'))
      ]);
      expect(results.slice(0, 3)).toEqual([
        ['contracts/nested/schema.json'], ['contracts/notes.md'], ['contracts/nested/schema.json']
      ]);
      expect(results.slice(3)).toEqual(Array(34).fill('{}'));
    });
    expect(files.ioCounts.directoryReads).toBe(2);
    expect(files.ioCounts.fileReads).toBe(1);
    expect(files.ioCounts.metadataReads).toBe(2);
  });
});

test('missing paths are shared while only ENOENT becomes absence', async () => {
  await withRoots(async (root) => {
    const files = new RepositoryFileIndex(root);
    expect(await Promise.all(Array.from({ length: 34 }, () => files.isFile('missing.md')))).toEqual(Array(34).fill(false));
    expect(files.ioCounts.metadataReads).toBe(1);
    expect(await files.collectFiles('missing')).toEqual([]);
    await expect(files.isFile('../outside')).rejects.toThrow();
    await expect(files.readText('C:outside')).rejects.toThrow();
    await expect(files.collectFiles('../outside')).rejects.toThrow();
  });
});

test('explicit file reads, metadata and traversal reject escaping junctions', async () => {
  await withRoots(async (root, outside) => {
    await writeFile(join(outside, 'secret.md'), 'outside');
    await symlink(outside, join(root, 'contracts'), process.platform === 'win32' ? 'junction' : 'dir');
    const files = new RepositoryFileIndex(root);
    await expect(files.readText('contracts/secret.md')).rejects.toThrow('outside the selected root');
    await expect(files.isFile('contracts/secret.md')).rejects.toThrow('outside the selected root');
    await expect(files.collectFiles('contracts')).rejects.toThrow('outside the selected root');
    // The same security boundary applies without a ValidationContext.
    await expect(readRepositoryText(root, 'contracts/secret.md')).rejects.toThrow('outside the selected root');
  });
});

test('directory entry links are not traversed and internal explicitly requested links are bounded', async () => {
  await withRoots(async (root) => {
    await mkdir(join(root, 'src'));
    await writeFile(join(root, 'src/example.ts'), 'export {};');
    await symlink(join(root, 'src'), join(root, 'src/cycle'), process.platform === 'win32' ? 'junction' : 'dir');
    await symlink(join(root, 'src'), join(root, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
    const files = new RepositoryFileIndex(root);
    expect(await files.collectFiles('src')).toEqual(['src/example.ts']);
    expect(await files.readText('alias/example.ts')).toBe('export {};');
  });
});

test('independent async contexts and subsequent commands never share cached content', async () => {
  await withRoots(async (root, other) => {
    await writeFile(join(root, 'service.yaml'), 'first');
    await writeFile(join(other, 'service.yaml'), 'other');
    const first = new RepositoryFileIndex(root);
    const second = new RepositoryFileIndex(other);
    expect(await Promise.all([
      withRepositoryFiles(first, async () => { await Promise.resolve(); return readRepositoryText(root, 'service.yaml'); }),
      withRepositoryFiles(second, () => readRepositoryText(other, 'service.yaml'))
    ])).toEqual(['first', 'other']);
    await writeFile(join(root, 'service.yaml'), 'updated');
    expect(await withRepositoryFiles(first, () => readRepositoryText(root, 'service.yaml'))).toBe('first');
    expect(await withRepositoryFiles(new RepositoryFileIndex(root), () => readRepositoryText(root, 'service.yaml'))).toBe('updated');
  });
});
