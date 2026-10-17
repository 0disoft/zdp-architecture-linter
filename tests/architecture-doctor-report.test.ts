import { describe, expect, spyOn, test } from 'bun:test';
import * as catalogLoader from '../src/catalog-loader.ts';
import * as serviceLoader from '../src/service-schema-validation.ts';
import * as contextLoader from '../src/validation-context.ts';
import {
  createArchitectureDoctorReport,
  formatArchitectureDoctorReportText
} from '../src/architecture-doctor-report.ts';
import { buildHardenedGitArgs } from '../src/git-command.ts';
import {
  createMinimalArchitectureFiles,
  withArchitectureFiles
} from './cli-test-helpers.ts';

describe('architecture doctor report', () => {
  test('loads catalogs and the service contract once for all report checks', async () => {
    await withArchitectureFiles(createMinimalArchitectureFiles({ 'repo/service.yaml': '{}' }), async ({ architectureRoot, repositoryRoot }) => {
      const catalogs = spyOn(catalogLoader, 'loadArchitectureCatalogs');
      const contracts = spyOn(serviceLoader, 'loadRepositoryServiceContract');
      const contexts = spyOn(contextLoader, 'loadValidationContext');
      try {
        const report = await createArchitectureDoctorReport({ architectureRoot, repositoryRoot });
        expect(catalogs).toHaveBeenCalledTimes(1);
        expect(contracts).toHaveBeenCalledTimes(1);
        expect(contexts).toHaveBeenCalledTimes(1);
        expect(report.checks.find(check => check.id === 'architecture.catalog_load')?.status).toBe('ok');
        expect(report.checks.find(check => check.id === 'architecture.validate')?.message).toStartWith('validate completed');
        expect(report.checks.find(check => check.id === 'repository.service_yaml')?.status).toBe('ok');
      } finally { catalogs.mockRestore(); contracts.mockRestore(); contexts.mockRestore(); }
    });
  });

  test.each([
    { file: 'catalogs/services.yaml', source: '[invalid', serviceLoads: 0, catalogStatus: 'error' },
    { file: 'schemas/event.schema.json', source: '{invalid', serviceLoads: 0, catalogStatus: 'error' },
    { file: 'repo/service.yaml', source: '[invalid', serviceLoads: 1, catalogStatus: 'ok' },
    { file: 'schemas/event.schema.json', source: '{"type":"object","required":["missing_field"]}', serviceLoads: 1, catalogStatus: 'ok' }
  ])('reports cached input failures without retrying $file', async ({ file, source, serviceLoads, catalogStatus }) => {
    await withArchitectureFiles(createMinimalArchitectureFiles({ 'repo/service.yaml': '{}', [file]: source }), async ({ architectureRoot, repositoryRoot }) => {
      const catalogs = spyOn(catalogLoader, 'loadArchitectureCatalogs');
      const contracts = spyOn(serviceLoader, 'loadRepositoryServiceContract');
      const contexts = spyOn(contextLoader, 'loadValidationContext');
      try {
        const report = await createArchitectureDoctorReport({ architectureRoot, repositoryRoot });
        expect(report.status).toBe('error');
        expect(catalogs).toHaveBeenCalledTimes(1);
        expect(contracts).toHaveBeenCalledTimes(serviceLoads);
        expect(contexts).toHaveBeenCalledTimes(1);
        expect(report.checks.find(check => check.id === 'architecture.catalog_load')?.status).toBe(catalogStatus);
        expect(report.checks.find(check => check.id === 'architecture.validate')?.status).toBe('error');
        expect(report.checks.some(check => check.id === 'repository.service_yaml')).toBe(true);
      } finally { catalogs.mockRestore(); contracts.mockRestore(); contexts.mockRestore(); }
    });
  });
  test('reports a healthy minimal architecture root', async () => {
    await withArchitectureFiles(
      createMinimalArchitectureFiles({}),
      async ({ architectureRoot }) => {
        const report = await createArchitectureDoctorReport({ architectureRoot });

        expect(report.status).toBe('warning');
        expect(report.validation).toEqual({
          diagnostics: 0,
          errors: 0,
          warnings: 0
        });
        expect(report.checks).toContainEqual({
          id: 'architecture.required_files',
          status: 'ok',
          message: 'required architecture files are present'
        });
        expect(report.checks).toContainEqual({
          id: 'architecture.catalog_load',
          status: 'ok',
          message: 'catalogs, schemas, rules, and roadmap text load successfully'
        });
      }
    );
  });

  test('formats checks and validation summary', () => {
    const text = formatArchitectureDoctorReportText({
      status: 'warning',
      architectureRoot: 'C:/zdp-architecture',
      repositoryRoot: 'C:/zdp-labs-jiffy',
      validation: {
        diagnostics: 1,
        errors: 0,
        warnings: 1
      },
      checks: [
        {
          id: 'architecture.git',
          status: 'warning',
          message: 'Git work tree has 1 pending change(s)',
          details: ['M README.md']
        }
      ]
    });

    expect(text).toContain('# zdp-arch doctor');
    expect(text).toContain('- status: warning');
    expect(text).toContain('- repository: C:/zdp-labs-jiffy');
    expect(text).toContain('- diagnostics: 1 (0 errors, 1 warnings)');
    expect(text).toContain('- [warning] architecture.git: Git work tree has 1 pending change(s)');
    expect(text).toContain('  - M README.md');
  });

  test('hardens git status checks against repository-local helper execution', () => {
    expect(buildHardenedGitArgs('/tmp/arch', ['status', '--porcelain'])).toEqual([
      '--no-replace-objects',
      '-c',
      'core.fsmonitor=false',
      '-c',
      'core.hooksPath=',
      '-c',
      'credential.helper=',
      '-C',
      '/tmp/arch',
      'status',
      '--porcelain'
    ]);
  });
});
