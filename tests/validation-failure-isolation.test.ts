import { expect, test } from 'bun:test';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CliFailure } from '../src/cli-error-report.ts';
import { hasErrors, type Diagnostic } from '../src/diagnostics.ts';
import { runTasksInOrder } from '../src/ordered-task-runner.ts';
import { filterDiagnosticsForSelection, resolveValidationRuleSelection } from '../src/rule-registry.ts';
import { mapServiceCatalogDiagnosticsToRepositoryServiceContract } from '../src/rules/service-contract-policy-rules.ts';
import { validateArchitecture } from '../src/validation.ts';
import { runValidationRule, runValidationRuleAsync, VALIDATOR_FAILURE_RULE_ID } from '../src/validation-rule-runner.ts';
import { createMinimalArchitectureFiles, runCli, withArchitectureFiles } from './cli-test-helpers.ts';

test('isolates synchronous throws, rejected promises and non-Error failures in declaration order', async () => {
  const normal: Diagnostic = { ruleId: 'ZDP-REPO-BASELINE-001', severity: 'error', file: 'README.md', path: 'repository.root', message: 'Missing file' };
  const groups = await runTasksInOrder([
    () => runValidationRuleAsync('repository.contract.time', async () => {
      await Promise.resolve();
      throw new Error('asynchronous failure');
    }),
    () => runValidationRuleAsync('repository.contract.core', () => {
      throw new CliFailure({ code: 'command_failed', message: 'private dependency details', publicMessage: 'A validator dependency is unavailable.' });
    }),
    () => runValidationRule('catalog.services', () => { throw 'non-Error failure'; }),
    () => runValidationRule('repository.baseline', () => [normal])
  ]);
  const diagnostics = groups.flat();
  expect(diagnostics.map(d => d.path)).toEqual(['repository.contract.time', 'repository.contract.core', 'catalog.services', 'repository.root']);
  expect(diagnostics.slice(0, 3).every(d => d.ruleId === VALIDATOR_FAILURE_RULE_ID && d.severity === 'error')).toBe(true);
  expect(diagnostics[0]!.message).toContain('The command could not be completed.');
  expect(diagnostics[1]!.message).toContain('A validator dependency is unavailable.');
  expect(diagnostics[2]!.message).toContain('The command could not be completed.');
  expect(JSON.stringify(diagnostics)).not.toContain('asynchronous failure');
  expect(JSON.stringify(diagnostics)).not.toContain('private dependency details');
  expect(JSON.stringify(diagnostics)).not.toContain('non-Error failure');
  expect(diagnostics[3]).toBe(normal);
  const selection = resolveValidationRuleSelection({ severities: ['warning'] })!;
  expect(filterDiagnosticsForSelection(diagnostics, selection)).toEqual(diagnostics.slice(0, 3));
  expect(hasErrors({ diagnostics: filterDiagnosticsForSelection(diagnostics, selection) })).toBe(true);
  expect(mapServiceCatalogDiagnosticsToRepositoryServiceContract(diagnostics.slice(0, 3))).toEqual(diagnostics.slice(0, 3));
});

test('preserves contract diagnostics when a non-registry repository validator throws', async () => {
  await withArchitectureFiles(createMinimalArchitectureFiles({
    'repo/service.yaml': '{}',
    'repo/contracts/time.yaml': 'created_at: "2026-10-17T00:00:00+09:00"'
  }), async ({ architectureRoot, repositoryRoot }) => {
    const outside = await mkdtemp(join(tmpdir(), 'zdp-baseline-outside-'));
    try {
      await symlink(outside, join(repositoryRoot, '.editorconfig'), process.platform === 'win32' ? 'junction' : 'dir');
      const selection = resolveValidationRuleSelection({ ruleIds: ['repository.contract.time', 'repository.baseline'] })!;
      const result = await validateArchitecture({ architectureRoot, repositoryRoot, selection });
      expect(result.diagnostics.some(d => d.ruleId === VALIDATOR_FAILURE_RULE_ID && d.path === 'repository.baseline')).toBe(true);
      expect(result.diagnostics.some(d => d.ruleId === 'ZDP-XCUT-TIME-001')).toBe(true);
      expect(hasErrors(result)).toBe(true);
      const timeOnly = resolveValidationRuleSelection({ ruleIds: ['repository.contract.time'] })!;
      const unselected = await validateArchitecture({ architectureRoot, repositoryRoot, selection: timeOnly });
      expect(unselected.diagnostics.some(d => d.ruleId === VALIDATOR_FAILURE_RULE_ID)).toBe(false);
    } finally {
      await rm(join(repositoryRoot, '.editorconfig'), { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});

test('reports every failed async rule while keeping catalog diagnostics and CLI failure status', async () => {
  await withArchitectureFiles(createMinimalArchitectureFiles({
    'catalogs/services.yaml': 'services: [{id: test, repo: missing-repository}]',
    'fixtures/service-schema/pass/broken.yaml': '[invalid',
    'repo/service.yaml': '{}'
  }), async ({ architectureRoot, repositoryRoot }) => {
    const outside = await mkdtemp(join(tmpdir(), 'zdp-validator-outside-'));
    try {
      await symlink(outside, join(repositoryRoot, 'contracts'), process.platform === 'win32' ? 'junction' : 'dir');
      const ruleIds = ['fixture.service-schema', 'repository.contract.time', 'catalog.services'];
      const result = await validateArchitecture({ architectureRoot, repositoryRoot, selection: resolveValidationRuleSelection({ ruleIds })! });
      const failures = result.diagnostics.filter(d => d.ruleId === VALIDATOR_FAILURE_RULE_ID);
      expect(failures.map(d => d.path)).toEqual(['fixture.service-schema', 'repository.contract.time']);
      expect(result.diagnostics.some(d => d.ruleId === 'ZDP-REF-001')).toBe(true);
      expect(failures[1]!.message).toContain('repository.contract.time');

      const args = ['validate', '--architecture', architectureRoot, '--repository', repositoryRoot,
        ...ruleIds.flatMap(id => ['--rule', id]), '--json'];
      const cli = await runCli(args);
      expect(cli.exitCode).toBe(1);
      expect(JSON.parse(cli.stdout).diagnostics).toEqual(result.diagnostics);
      const warningOnly = await runCli([...args, '--severity', 'warning']);
      expect(warningOnly.exitCode).toBe(1);
      expect(JSON.parse(warningOnly.stdout).diagnostics).toEqual([failures[1]]);
    } finally {
      // Remove the link before its target so cleanup never traverses external data.
      await rm(join(repositoryRoot, 'contracts'), { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  });
});
