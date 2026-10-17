import { expect, test } from 'bun:test';
import { appendFileSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { RepositoryFileIndex, readRepositoryText } from '../src/repository-file-index.ts';
import { DEFAULT_REPOSITORY_READ_LIMITS } from '../src/repository-read-budget.ts';
import { readRootBoundText } from '../src/root-bound-input.ts';
import { resolveValidationRuleSelection } from '../src/rule-registry.ts';
import { loadValidationContext } from '../src/validation-context.ts';
import { validateArchitecture } from '../src/validation.ts';
import { createMinimalArchitectureFiles, runCli, withArchitectureFiles } from './cli-test-helpers.ts';

test('bounds file bytes using the verified handle and counts UTF-8 bytes rather than characters', async () => {
  await withArchitectureFiles({ 'repo/input.txt': '한글', 'repo/empty.txt': '' }, async ({ repositoryRoot }) => {
    await expect(new RepositoryFileIndex(repositoryRoot, { maxFileBytes: 5 }).readText('input.txt')).rejects.toThrow('maxFileBytes');
    const files = new RepositoryFileIndex(repositoryRoot, { maxFileBytes: 6, maxTotalBytes: 6 });
    expect(await files.readText('input.txt')).toBe('한글');
    expect(await files.readText('empty.txt')).toBe('');
  });
});

test('concurrent reads reserve a shared total and cached reads never consume it again', async () => {
  await withArchitectureFiles({ 'repo/a.txt': '12345', 'repo/b.txt': '67890' }, async ({ repositoryRoot }) => {
    const files = new RepositoryFileIndex(repositoryRoot, { maxTotalBytes: 8 });
    const paths = ['a.txt', 'b.txt'];
    const results = await Promise.allSettled(paths.map(path => files.readText(path)));
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(result => result.status === 'rejected');
    expect(rejected?.status === 'rejected' && rejected.reason.message).toContain('maxTotalBytes');
    const successfulPath = paths[results.findIndex(result => result.status === 'fulfilled')]!;
    const repeated = await Promise.all(Array.from({ length: 34 }, () => files.readText(successfulPath)));
    expect(new Set(repeated).size).toBe(1);
    expect(files.ioCounts.fileReads).toBe(2);
  });
});

test('limits discovered files before extension filtering and shares counts across overlapping trees', async () => {
  await withArchitectureFiles({ 'repo/src/nested/a.txt': 'a', 'repo/extra.txt': 'b' }, async ({ repositoryRoot }) => {
    const files = new RepositoryFileIndex(repositoryRoot, { maxFiles: 1 });
    expect(await files.collectFiles('src')).toEqual(['src/nested/a.txt']);
    expect(await files.collectFiles('src/nested')).toEqual(['src/nested/a.txt']);
    expect(await files.readText('src/nested/a.txt')).toBe('a');
    expect(await files.isFile('src/nested/a.txt')).toBe(true);
    await expect(files.readText('extra.txt')).rejects.toThrow('maxFiles');
    await expect(new RepositoryFileIndex(repositoryRoot, { maxFiles: 1 }).collectFiles('src', () => false)).resolves.toEqual([]);
    await expect(new RepositoryFileIndex(repositoryRoot, { maxFiles: 1 }).readText('extra.txt')).resolves.toBe('b');
  });
  await withArchitectureFiles({ 'repo/src/a.bin': 'a', 'repo/src/b.bin': 'b' }, async ({ repositoryRoot }) => {
    await expect(new RepositoryFileIndex(repositoryRoot, { maxFiles: 1 }).collectFiles('src', () => false)).rejects.toThrow('maxFiles');
  });
});

test('bounds wide directories, missing-path probes and deep paths without entering ignored trees', async () => {
  await withArchitectureFiles({
    'repo/src/a/a.txt': 'a', 'repo/src/b/b.txt': 'b',
    'repo/ignored/a.txt': 'a', 'repo/ignored/node_modules/nested/b.txt': 'b'
  }, async ({ repositoryRoot }) => {
    await expect(new RepositoryFileIndex(repositoryRoot, { maxPaths: 2 }).collectFiles('src')).rejects.toThrow('maxPaths');
    await expect(new RepositoryFileIndex(repositoryRoot, { maxDepth: 2 }).collectFiles('src')).rejects.toThrow('maxDepth');
    await expect(new RepositoryFileIndex(repositoryRoot, { maxDepth: 2 }).readText('src/a/a.txt')).rejects.toThrow('maxDepth');
    const probes = new RepositoryFileIndex(repositoryRoot, { maxPaths: 1 });
    expect(await probes.isFile('missing')).toBe(false);
    await expect(probes.isFile('another-missing')).rejects.toThrow('maxPaths');
    expect(await new RepositoryFileIndex(repositoryRoot, { maxFiles: 1, maxPaths: 3, maxDepth: 2 }).collectFiles('ignored')).toEqual(['ignored/a.txt']);
  });
});

test('captures validated limits per context instead of retaining mutable caller settings', async () => {
  await withArchitectureFiles({ 'repo/a.txt': '123' }, async ({ repositoryRoot }) => {
    for (const maxFileBytes of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => new RepositoryFileIndex(repositoryRoot, { maxFileBytes })).toThrow('positive safe integers');
    }
    const overrides = { maxFileBytes: 3 };
    const files = new RepositoryFileIndex(repositoryRoot, overrides);
    overrides.maxFileBytes = 1;
    expect(await files.readText('a.txt')).toBe('123');
  });
});

test.each(['grow', 'shrink'])('rejects a file that can %s after size admission', async change => {
  await withArchitectureFiles({ 'repo/a.txt': '123' }, async ({ repositoryRoot }) => {
    await expect(readRootBoundText(repositoryRoot, 'a.txt', size => {
      expect(size).toBe(3);
      if (change === 'grow') appendFileSync(join(repositoryRoot, 'a.txt'), '456');
      else writeFileSync(join(repositoryRoot, 'a.txt'), '');
    })).rejects.toThrow('changed size');
  });
});

test('shares the total with the preloaded service contract and reports exhaustion as an error diagnostic', async () => {
  await withArchitectureFiles(createMinimalArchitectureFiles({
    'repo/service.yaml': '{}', 'repo/contracts/example.json': '{}\n'
  }), async ({ architectureRoot, repositoryRoot }) => {
    const selection = resolveValidationRuleSelection({ ruleIds: ['repository.contract.time'] })!;
    const context = await loadValidationContext({ architectureRoot, repositoryRoot, repositoryReadLimits: { maxTotalBytes: 4 } });
    await context.getRepositoryServiceContract();
    const result = await validateArchitecture({ context, selection });
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]!.ruleId).toBe('ZDP-VALIDATOR-001');
    expect(result.diagnostics[0]!.message).toContain('maxTotalBytes');
    const nextContext = await loadValidationContext({ architectureRoot, repositoryRoot, repositoryReadLimits: { maxTotalBytes: 5 } });
    expect((await validateArchitecture({ context: nextContext, selection })).diagnostics).toEqual([]);
  });
});

test('applies default size limits to standalone reads and ordinary CLI repository validation', async () => {
  await withArchitectureFiles(createMinimalArchitectureFiles({
    'repo/service.yaml': '{}', 'repo/contracts/large.json': ''
  }), async ({ architectureRoot, repositoryRoot }) => {
    const handle = await open(join(repositoryRoot, 'contracts/large.json'), 'r+');
    try { await handle.truncate(DEFAULT_REPOSITORY_READ_LIMITS.maxFileBytes + 1); }
    finally { await handle.close(); }
    await expect(readRepositoryText(repositoryRoot, 'contracts/large.json')).rejects.toThrow('maxFileBytes');
    const cli = await runCli(['validate', '--architecture', architectureRoot, '--repository', repositoryRoot,
      '--scope', 'repository', '--rule', 'repository.contract.time', '--severity', 'warning', '--json']);
    expect(cli.exitCode).toBe(1);
    const diagnostics = JSON.parse(cli.stdout).diagnostics;
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].ruleId).toBe('ZDP-VALIDATOR-001');
    expect(diagnostics[0].message).toContain('maxFileBytes');
  });
});
