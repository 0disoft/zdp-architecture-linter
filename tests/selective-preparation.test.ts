import { expect, spyOn, test } from 'bun:test';
import type { ArchitectureCatalogs } from '../src/catalog-loader.ts';
import * as moneyRules from '../src/money-rules.ts';
import * as providerRules from '../src/provider-rules.ts';
import { resolveValidationRuleSelection } from '../src/rule-registry.ts';
import { createValidationContext, loadValidationContext, type ValidationContext } from '../src/validation-context.ts';
import { validateArchitecture } from '../src/validation.ts';
import { createMinimalArchitectureFiles, withArchitectureFiles } from './cli-test-helpers.ts';

async function withTrackedContext(
  allowed: readonly (keyof ArchitectureCatalogs)[],
  run: (context: ValidationContext, reads: Set<string>) => Promise<void>,
  files: Record<string, string> = {},
  repositoryServiceContract?: { file: string; value: unknown }
): Promise<void> {
  await withArchitectureFiles(createMinimalArchitectureFiles({ 'repo/service.yaml': '{}', ...files }), async ({ architectureRoot, repositoryRoot }) => {
    // Mandatory preflight runs normally. Track preparation after it has succeeded.
    const loaded = await loadValidationContext({ architectureRoot, repositoryRoot });
    const reads = new Set<string>();
    const catalogs = new Proxy(loaded.catalogs, {
      get(target, key, receiver) {
        reads.add(String(key));
        if (!allowed.includes(key as keyof ArchitectureCatalogs)) throw new Error(`Unused input accessed: ${String(key)}`);
        return Reflect.get(target, key, receiver);
      }
    });
    const context = createValidationContext({
      architectureRoot, repositoryRoot, repositoryServiceContract,
      catalogSchemaPreflight: { ...loaded.catalogSchemaPreflight, catalogs }
    });
    const graph = spyOn(context, 'getGraph').mockImplementation(() => { throw new Error('Validation must not build graph nodes or edges'); });
    try {
      await run(context, reads);
      expect(graph).not.toHaveBeenCalled();
    } finally { graph.mockRestore(); }
  });
}

test.each([
  { id: 'repository.baseline', allowed: [], expected: [] },
  { id: 'catalog.splits', allowed: ['repositories', 'splitTriggers'], expected: ['repositories', 'splitTriggers'] },
  { id: 'service.api', allowed: ['services', 'apiRules'], expected: ['apiRules', 'services'] },
  { id: 'catalog.events', allowed: [], expected: [], severities: ['warning'] }
] as { id: string; allowed: (keyof ArchitectureCatalogs)[]; expected: string[]; severities?: string[] }[])(
  '$id prepares only the inputs needed by selected rules and severity', async ({ id, allowed, expected, severities }) => {
    await withTrackedContext(allowed, async (context, reads) => {
      const service = spyOn(context, 'getRepositoryServiceContract');
      try {
        const selection = resolveValidationRuleSelection({ ruleIds: [id], severities })!;
        const result = await validateArchitecture({ context, selection });
        expect(result.diagnostics.some(d => d.ruleId === 'ZDP-VALIDATOR-001')).toBe(false);
        expect([...reads].sort()).toEqual(expected);
        expect(service).not.toHaveBeenCalled();
      } finally { service.mockRestore(); }
    }, { 'rules/api.rules.yaml': 'rules: []', 'repo/service.yaml': '[invalid' });
  }
);

test('a repository contract check skips unrelated policy, index and service-catalog preparation', async () => {
  const value = { service: { repo: 'test' }, get domain() { throw new Error('Unused service normalization'); } };
  await withTrackedContext([], async (context, reads) => {
    const service = spyOn(context, 'getRepositoryServiceContract');
    try {
      const selection = resolveValidationRuleSelection({ ruleIds: ['repository.contract.time'] })!;
      expect((await validateArchitecture({ context, selection })).diagnostics).toEqual([]);
      expect(service).toHaveBeenCalledTimes(1);
      expect(reads.size).toBe(0);
    } finally { service.mockRestore(); }
  }, {}, { file: 'service.yaml', value });
});

test('catalog and repository rules share a required policy and skip unrelated builders', async () => {
  await withTrackedContext(['services', 'repositories', 'moneyRules'], async context => {
    const money = spyOn(moneyRules, 'buildMoneyMovementPolicy');
    const provider = spyOn(providerRules, 'buildProviderContractPolicy');
    try {
      const selection = resolveValidationRuleSelection({ ruleIds: ['service.money', 'repository.service-money'] })!;
      const result = await validateArchitecture({ context, selection });
      expect(result.diagnostics).toEqual([]);
      expect(money).toHaveBeenCalledTimes(1);
      expect(provider).not.toHaveBeenCalled();
    } finally { money.mockRestore(); provider.mockRestore(); }
  });
});

test('a failing preparation is evaluated once and affects only the rules that depend on it', async () => {
  await withTrackedContext(['services', 'repositories', 'moneyRules'], async context => {
    const money = spyOn(moneyRules, 'buildMoneyMovementPolicy').mockImplementation(() => { throw new Error('Cannot prepare money policy'); });
    try {
      const selection = resolveValidationRuleSelection({ ruleIds: ['catalog.services', 'service.money', 'repository.service-money'] })!;
      const result = await validateArchitecture({ context, selection });
      expect(money).toHaveBeenCalledTimes(1);
      expect(result.diagnostics.some(d => d.ruleId === 'ZDP-REF-001')).toBe(true);
      expect(result.diagnostics.filter(d => d.ruleId === 'ZDP-VALIDATOR-001').map(d => d.path)).toEqual(['service.money', 'repository.service-money']);
    } finally { money.mockRestore(); }
  }, { 'catalogs/services.yaml': 'services: [{id: example, repo: missing-repo}]' });
});
