import { expect, test } from 'bun:test';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createMinimalArchitectureFiles, withArchitectureFiles } from './cli-test-helpers.ts';
import { loadValidationContext } from '../src/validation-context.ts';
import { validateArchitecture } from '../src/validation.ts';
import { resolveValidationRuleSelection } from '../src/rule-registry.ts';
import { validateRepositoryTimeContract } from '../src/xcut-time-rules.ts';
import { validateRepositoryErrorEnvelopeContract } from '../src/xcut-error-rules.ts';
import { validateRepositoryI18nContract } from '../src/xcut-i18n-rules.ts';
import { validateRepositoryColorContract } from '../src/xcut-color-rules.ts';
import { validateRepositoryA11yContract } from '../src/xcut-a11y-rules.ts';
import { validateRepositoryPerformanceContract } from '../src/xcut-perf-rules.ts';
import { validateRepositoryCoreContract } from '../src/core-contract-rules.ts';
import { validateRepositoryBaselineFiles } from '../src/repository-baseline-rules.ts';
import { validateRepositoryAutomationContract } from '../src/rules/automation-rules.ts';
import { buildRepositoryIndex } from '../src/repository-rules.ts';
import { RepositoryFileIndex, readRepositoryText, withRepositoryFiles } from '../src/repository-file-index.ts';

test('registry rules share service content and overlapping trees without changing diagnostics', async () => {
  const contract = { service: { id: 'test', repo: 'test' }, domain: { user_facing: true, public_api: true }, runtime: { framework: 'astro' } };
  await withArchitectureFiles(createMinimalArchitectureFiles({
    'repo/service.yaml': JSON.stringify(contract),
    'repo/product-spec.md': '# performance budget: LCP, Lighthouse\n',
    'repo/contracts/nested/api.json': '{}',
    'repo/contracts/README.md': '# API contracts',
    'repo/src/styles/main.css': 'body {\n  color: #ffffff;\n}'
  }), async ({ architectureRoot, repositoryRoot }) => {
    const context = await loadValidationContext({ architectureRoot, repositoryRoot });
    const standalone = (await Promise.all([
      validateRepositoryTimeContract, validateRepositoryErrorEnvelopeContract, validateRepositoryI18nContract,
      validateRepositoryColorContract, validateRepositoryA11yContract, validateRepositoryPerformanceContract
    ].map(validate => validate({ repositoryRoot, repositoryServiceContract: contract })))).flat();
    const selection = resolveValidationRuleSelection({ ruleIds: [
      'repository.contract.time', 'repository.contract.error-envelope', 'repository.contract.i18n',
      'repository.contract.color', 'repository.contract.accessibility', 'repository.contract.performance'
    ] })!;
    const result = await validateArchitecture({ context, selection });
    expect(result.diagnostics).toEqual(standalone);
    expect(context.repositoryFiles?.ioCounts.fileReads).toBe(5);
    expect(context.repositoryFiles?.ioCounts.directoryReads).toBe(3);
    expect(result.diagnostics.some(d => d.ruleId === 'ZDP-XCUT-COLOR-001')).toBe(true);
  });
});

test('rule selection never traverses an unselected source directory', async () => {
  await withArchitectureFiles(createMinimalArchitectureFiles({
    'repo/service.yaml': '{}', 'repo/contracts/example.json': '{}'
  }), async ({ architectureRoot, repositoryRoot }) => {
    const outside = await mkdtemp(join(tmpdir(), 'zdp-unselected-'));
    try {
      await symlink(outside, join(repositoryRoot, 'src'), process.platform === 'win32' ? 'junction' : 'dir');
      const context = await loadValidationContext({ architectureRoot, repositoryRoot });
      const selection = resolveValidationRuleSelection({ ruleIds: ['repository.contract.time'] })!;
      expect((await validateArchitecture({ context, selection })).diagnostics).toEqual([]);
      expect(context.repositoryFiles?.ioCounts.directoryReads).toBe(1);
    } finally { await rm(outside, { recursive: true, force: true }); }
  });
});

test('cross-cutting rules reject an escaping contract directory even when called standalone', async () => {
  await withArchitectureFiles(createMinimalArchitectureFiles({ 'repo/service.yaml': '{}' }), async ({ repositoryRoot }) => {
    const outside = await mkdtemp(join(tmpdir(), 'zdp-xcut-outside-'));
    try {
      await writeFile(join(outside, 'contract.json'), '{}');
      await symlink(outside, join(repositoryRoot, 'contracts'), process.platform === 'win32' ? 'junction' : 'dir');
      await expect(validateRepositoryTimeContract({ repositoryRoot, repositoryServiceContract: {} })).rejects.toThrow('outside the selected root');
    } finally { await rm(outside, { recursive: true, force: true }); }
  });
});

test('core contracts and baseline metadata enforce the same selected root', async () => {
  await withArchitectureFiles(createMinimalArchitectureFiles({ 'repo/service.yaml': '{}' }), async ({ repositoryRoot }) => {
    const outside = await mkdtemp(join(tmpdir(), 'zdp-core-outside-'));
    try {
      await writeFile(join(outside, 'core-boundaries.yaml'), '{}');
      const linkType = process.platform === 'win32' ? 'junction' : 'dir';
      await symlink(outside, join(repositoryRoot, 'contracts'), linkType);
      await symlink(outside, join(repositoryRoot, '.editorconfig'), linkType);
      await expect(validateRepositoryCoreContract({
        repositoryRoot, repositoryServiceContract: { service: { repo: 'zdp-core-platform' } }
      })).rejects.toThrow('outside the selected root');
      await expect(validateRepositoryBaselineFiles(repositoryRoot)).rejects.toThrow('outside the selected root');
    } finally { await rm(outside, { recursive: true, force: true }); }
  });
});

test('automation checks share workflow reads and reject escaping workflow directories', async () => {
  const repositoryIndex = buildRepositoryIndex({ repositories: [{ name: 'zdp-desktop-wails', repo_stage: 'deploy_unit' }] });
  await withArchitectureFiles(createMinimalArchitectureFiles({
    'repo/service.yaml': '{}', 'repo/.github/workflows/wails-windows-smoke.yml': 'name: Wails Windows Smoke'
  }), async ({ repositoryRoot }) => {
    const files = new RepositoryFileIndex(repositoryRoot);
    const validate = () => validateRepositoryAutomationContract({
      repositoryRoot, repositoryIndex, repositoryServiceContract: { service: { repo: 'zdp-desktop-wails' } }
    });
    await withRepositoryFiles(files, () => Promise.all([
      validate(), readRepositoryText(repositoryRoot, '.github/workflows/wails-windows-smoke.yml')
    ]));
    expect(files.ioCounts.fileReads).toBe(1);
    expect(files.ioCounts.directoryReads).toBe(1);
    const outside = await mkdtemp(join(tmpdir(), 'zdp-workflow-outside-'));
    try {
      await writeFile(join(outside, 'ci.yml'), 'name: Outside');
      const workflows = join(repositoryRoot, '.github/workflows');
      await rm(workflows, { recursive: true, force: true });
      await symlink(outside, workflows, process.platform === 'win32' ? 'junction' : 'dir');
      await expect(validate()).rejects.toThrow('outside the selected root');
    } finally { await rm(outside, { recursive: true, force: true }); }
  });
});
