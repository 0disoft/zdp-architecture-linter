import { expect, test } from 'bun:test';
import { buildArchitectureGraph } from '../src/architecture-graph.ts';
import { createDiagnosticExplainReport, formatDiagnosticExplainReportText } from '../src/diagnostic-explain-report.ts';
import { createSarifReport } from '../src/sarif-report.ts';
import { getDiagnosticFingerprint, getStableDiagnosticFingerprint, type Diagnostic } from '../src/diagnostics.ts';

const graph = buildArchitectureGraph({ catalogs: {
  repositories: {}, splitTriggers: {}, services: {}, datastores: {}, dataClasses: {}, events: {},
  externalProviders: {}, repositoryRules: {}, moneyRules: {}, providerRules: {}, aiDataAccessRules: {},
  dataAccessRules: {}, tierRules: {}
} });

test.each([
  ['ZDP-CORE-001', ['repository.contract.core']],
  ['ZDP-XCUT-ERROR-001', ['repository.contract.error-envelope']],
  ['ZDP-SPLIT-001', ['catalog.splits']],
  ['ZDP-DATA-003', ['service.data-access', 'repository.service-references']],
  ['ZDP-MONEY-004', ['repository.contract.money-platform']],
  ['ZDP-POLICY-000', ['catalog.schema-preflight']],
  ['ZDP-VALIDATOR-001', ['validation.execution']]
] as const)('explain and SARIF link %s to the same producer metadata', (code, ids) => {
  const diagnostic: Diagnostic = { ruleId: code, file: 'service.yaml', path: 'service', severity: 'error', message: 'Test diagnostic' };
  const validation = { diagnostics: [diagnostic] };
  const explanation = createDiagnosticExplainReport({ graph, validation });
  const rules = explanation.diagnostics[0]!.validationRules;
  expect(rules.map(rule => rule.id)).toEqual([...ids]);
  expect(rules.every(rule => rule.diagnosticCodes.includes(code))).toBe(true);
  const text = formatDiagnosticExplainReportText(explanation);
  for (const id of ids) expect(text).toContain(id);
  const run = createSarifReport(validation).runs[0]!;
  const sarifRule = run.tool.driver.rules[0]!;
  expect(sarifRule.id).toBe(code);
  expect(sarifRule.properties?.validationRuleIds).toEqual([...ids]);
  expect(sarifRule.properties?.sourceProofs.length).toBeGreaterThan(0);
  for (const rule of rules) expect(sarifRule.shortDescription.text).toContain(rule.description);
  expect(run.results[0]!.ruleId).toBe(code);
  expect(run.results[0]!.partialFingerprints['zdpDiagnostic/v1']).toBe(getDiagnosticFingerprint(diagnostic));
  expect(run.results[0]!.partialFingerprints['zdpDiagnostic/v2']).toBe(getStableDiagnosticFingerprint(diagnostic));
});

test('marks revision-only diagnostics without implying validate compares revisions', () => {
  const diagnostic: Diagnostic = { ruleId: 'ZDP-EVENT-004', file: 'schemas/events/example.v1.json', path: 'schema', severity: 'error', message: 'Compatibility changed' };
  const validation = { diagnostics: [diagnostic] };
  const rules = createDiagnosticExplainReport({ graph, validation }).diagnostics[0]!.validationRules;
  expect(rules.map(rule => rule.id)).toEqual(['catalog.events']);
  expect(rules[0]!.comparisonDiagnosticCodes).toContain('ZDP-EVENT-004');
  const sarifRule = createSarifReport(validation).runs[0]!.tool.driver.rules[0]!;
  expect(sarifRule.properties?.comparisonOnly).toBe(true);
  expect(sarifRule.help?.text).toContain('zdp-arch diff --base');
});

test('keeps unknown diagnostics reportable without inventing a producer', () => {
  const diagnostic: Diagnostic = { ruleId: 'ZDP-EXTERNAL-999', file: 'service.yaml', path: 'service', severity: 'warning', message: 'External diagnostic' };
  const validation = { diagnostics: [diagnostic] };
  expect(createDiagnosticExplainReport({ graph, validation }).diagnostics[0]!.validationRules).toEqual([]);
  const sarifRule = createSarifReport(validation).runs[0]!.tool.driver.rules[0]!;
  expect(sarifRule.id).toBe(diagnostic.ruleId);
  expect(sarifRule.properties?.validationRuleIds).toBeUndefined();
});
