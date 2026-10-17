import { expect, test } from 'bun:test';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { validateArchitecture } from '../src/validation.ts';
import { resolveValidationRuleSelection } from '../src/rule-registry.ts';
import { createMinimalArchitectureFiles, runCli, withArchitectureFiles } from './cli-test-helpers.ts';

function architectureFiles(extra: Record<string, string> = {}): Record<string, string> {
  return createMinimalArchitectureFiles({
    'catalogs/repositories.yaml': JSON.stringify({ repositories: [{
      name: 'zdp-test-platform', status: 'active', repo_stage: 'deploy_unit', kind: 'deploy_unit',
      area: 'platform', purpose: 'Test platform.', owner: '0disoft', risk_level: 'low'
    }] }),
    'catalogs/services.yaml': 'services: [{id: test-platform, repo: zdp-test-platform}]',
    'repo/service.yaml': 'service: {id: test-platform, repo: zdp-test-platform}',
    'repo/.editorconfig': 'root = true\n[*]\ncharset = utf-8\nend_of_line = lf\ninsert_final_newline = true\nindent_style = space\nindent_size = 2\ntrim_trailing_whitespace = true\n',
    'repo/.gitattributes': '* text=auto eol=lf\n',
    'repo/AGENTS.md': '# Agents', 'repo/README.md': '# Test platform',
    ...extra
  });
}

test.each([
  'fixtures/pass/broken.yaml',
  'fixtures/repository-service/pass/broken.yaml',
  'fixtures/service-schema/pass/broken.yaml',
  'fixtures/support-source-registration/pass/broken.yaml'
])('repository defaults do not read architecture fixture %s', async fixture => {
  await withArchitectureFiles(architectureFiles({
    [fixture]: '[invalid',
    'catalogs/support-source-adapters.yaml': 'schema_version: 1\nadapters: []',
    'schemas/support-source-adapter.schema.json': '{}',
    'schemas/support-source-registration.schema.json': '{}'
  }), async ({ architectureRoot, repositoryRoot }) => {
    const scoped = await validateArchitecture({ architectureRoot, repositoryRoot, scope: 'repository' });
    expect(scoped.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    // Prove that the fixture is actually consumed when explicitly requested.
    const selection = resolveValidationRuleSelection({ groups: ['fixture'] })!;
    let rejected = false;
    try {
      const explicit = await validateArchitecture({ architectureRoot, repositoryRoot, scope: 'repository', selection });
      rejected = explicit.diagnostics.some(d => d.severity === 'error');
    } catch { rejected = true; }
    expect(rejected).toBe(true);
  });
});

test('repository defaults omit global service rules while explicit selectors and global scope keep them', async () => {
  await withArchitectureFiles(architectureFiles({
    'catalogs/services.yaml': 'services: [{id: test-platform, repo: zdp-test-platform}, {id: unrelated, repo: missing-repo}]'
  }), async ({ architectureRoot, repositoryRoot }) => {
    const args = ['validate', '--architecture', architectureRoot, '--repository', repositoryRoot, '--json'];
    expect((await runCli([...args, '--scope', 'repository'])).exitCode).toBe(0);
    expect((await runCli([...args, '--scope', 'repository', '--severity', 'warning'])).exitCode).toBe(0);
    expect((await runCli(args)).exitCode).toBe(1);
    const explicit = await runCli([...args, '--scope', 'repository', '--rule', 'catalog.services']);
    expect(explicit.exitCode).toBe(1);
    expect(JSON.parse(explicit.stdout).diagnostics.some((d: { file: string }) => d.file === 'catalogs/services.yaml')).toBe(true);
  });
});

test('repository defaults retain preflight failures, live service schema and reference checks', async () => {
  await withArchitectureFiles(architectureFiles({}), async ({ architectureRoot, repositoryRoot }) => {
    await writeFile(join(repositoryRoot, 'service.yaml'), 'service: {id: missing-service, repo: missing-repo}');
    const input = { architectureRoot, repositoryRoot, scope: 'repository' as const };
    const references = await validateArchitecture(input);
    expect(references.diagnostics.some(d => d.severity === 'error' && d.file === 'service.yaml')).toBe(true);
    await writeFile(join(architectureRoot, 'schemas/service.schema.json'), JSON.stringify({ type: 'object', required: ['required_field'] }));
    expect((await validateArchitecture(input)).diagnostics.some(d => d.ruleId === 'ZDP-SERVICE-SCHEMA-004')).toBe(true);
    await writeFile(join(architectureRoot, 'catalogs/services.yaml'), 'services: [{id: duplicate}, {id: duplicate}]');
    const selection = resolveValidationRuleSelection({ severities: ['warning'] })!;
    const preflight = await validateArchitecture({ ...input, selection });
    expect(preflight.diagnostics.some(d => d.severity === 'error' && d.file === 'catalogs/services.yaml')).toBe(true);
  });
});
