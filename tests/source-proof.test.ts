import { expect, test } from 'bun:test';
import {
  extractTestCallNames,
  stripCommentsAndStringLiterals
} from '../src/source-proof.ts';
import { analyzeSource, SourceLines } from '../src/source-analysis.ts';
import { RepositoryFileIndex, withRepositoryFiles } from '../src/repository-file-index.ts';
import { collectSourceTimestampFields } from '../src/xcut-time-source-fields.ts';

test('extracts AST calls through modifiers and interpolations without counting examples or dynamic names', () => {
  const source = [
    'const text = `test("fake") ${test("interpolated", () => {})}`;',
    'test /* comment */ .only("escaped\\u0020case", () => {});',
    'it.each([1, 2])("parameter case", () => {});',
    'test.each("dataset")("another case", () => {});',
    'object.test("unrelated", () => {});',
    'test(`dynamic ${name}`, () => {});'
  ].join('\n');
  expect(extractTestCallNames(source)).toEqual(['interpolated', 'escaped case', 'parameter case', 'another case']);
});

test('does not accept parser recovery as executable proof', () => {
  const source = 'function broken( {; test("fake", () => {});';
  expect(extractTestCallNames(source)).toEqual([]);
  expect(stripCommentsAndStringLiterals(source).trim()).toBe('');
});

test('excludes skipped and pending tests through fluent and computed modifiers', () => {
  const source = [
    'test.skip("skipped", () => { test("nested skipped", () => {}); });',
    'it.todo("pending");',
    'test["skip"]("computed skip", () => {});',
    'it[`todo`]("computed todo", () => {});',
    'test.only.skip("only skipped", () => {});',
    'test.skip.each([1])("skipped parameters", () => {});',
    'it.each([1]).skip("parameters skipped", () => {});',
    'test.todo.each([1])("pending parameters", () => {});',
    'test.concurrent("active concurrent", () => {});',
    'it.only("active only", () => {});',
    'test.each([1])("active parameters", () => {});'
  ].join('\n');
  expect(extractTestCallNames(source)).toEqual(['active concurrent', 'active only', 'active parameters']);
});

test('accepts conditional tests only when a literal boolean enables them', () => {
  const source = [
    'test.skipIf(true)("disabled skipIf", () => {});',
    'it.runIf(false)("disabled runIf", () => {});',
    'test.skipIf(process.env.CI)("unknown skipIf", () => {});',
    'it.runIf(enabled)("unknown runIf", () => {});',
    'test.skipIf()("missing condition", () => {});',
    'test.runIf(...conditions)("spread condition", () => {});',
    'test.skipIf(true).each([1])("disabled parameters", () => {});',
    'test.skipIf(false)("enabled skipIf", () => {});',
    'it.runIf(true as boolean)("enabled runIf", () => {});',
    'test.skipIf(false).each([1])("enabled parameters", () => {});',
    'test.skip.runIf(true)("still skipped", () => {});'
  ].join('\n');
  expect(extractTestCallNames(source)).toEqual(['enabled skipIf', 'enabled runIf', 'enabled parameters']);
});

test('excludes descendants of inactive suites and resumes collecting after them', () => {
  const source = [
    'describe.skip("skipped suite", () => {',
    '  describe("nested suite", () => { it("nested skipped", () => {}); });',
    '  test("also skipped", () => { expect(value()).toBe(true); });',
    '});',
    'describe.todo("pending suite", () => { test("pending", () => {}); });',
    'describe.skip.each([1])("skipped parameters", () => { it("skipped parameter case", () => {}); });',
    'describe.runIf(enabled)("unknown suite", () => { test("unknown", () => {}); });',
    'describe.skipIf(true)("disabled suite", () => { test("disabled", () => {}); });',
    'describe.skipIf(false)("enabled suite", () => { it("enabled", () => {}); });',
    'describe("active suite", () => { it.skip("skipped child", () => {}); test("active child", () => {}); });',
    'test("after suites", () => {});'
  ].join('\n');
  expect(extractTestCallNames(source)).toEqual(['enabled', 'active child', 'after suites']);
});

test('uses JSX nodes and UTF-16 locations while retaining executable expressions', () => {
  const source = 'const emoji = "😀";\r\nconst element = <div>fakeProof {realProof()}</div>;';
  const masked = stripCommentsAndStringLiterals(source, 'proof.tsx');
  expect(masked.length).toBe(source.length);
  expect(masked).not.toContain('fakeProof');
  expect(masked.indexOf('realProof')).toBe(source.indexOf('realProof'));
  expect(new SourceLines(source).lineAt(source.indexOf('realProof'))).toBe(2);
  expect(new SourceLines('a\rb\nc\u2028d\u2029e').lineAt(8)).toBe(5);
});

test('shares parsed trees inside one context and isolates subsequent inputs and contexts', () => {
  const files = new RepositoryFileIndex('.');
  const source = 'const value = 1;';
  const first = withRepositoryFiles(files, () => {
    const first = analyzeSource(source, 'input.ts');
    expect(analyzeSource(source, 'input.ts')).toBe(first);
    expect(analyzeSource(source, 'input.tsx')).not.toBe(first);
    expect(analyzeSource('const value = 2;', 'input.ts')).not.toBe(first);
    return first;
  });
  expect(withRepositoryFiles(new RepositoryFileIndex('.'), () => analyzeSource(source, 'input.ts'))).not.toBe(first);
});

test('indexes timestamp locations and local formatting calls once across multiline expressions', () => {
  const source = 'const emoji = "😀";\r\nconst payload = {\r\n  createdAt:\r\n    new Date()\r\n      .toLocaleString(),\r\n  updatedAt: "2026-10-17T00:00:00Z",\r\n  title: new Date().toLocaleString()\r\n};';
  const fields = collectSourceTimestampFields(source, 'fields.ts');
  expect(fields.map(({ name, line, localFormatting }) => ({ name, line, localFormatting }))).toEqual([
    { name: 'createdAt', line: 4, localFormatting: true },
    { name: 'updatedAt', line: 6, localFormatting: false }
  ]);
});

test('does not count test call syntax inside regular expressions as executable proof', () => {
  const source = [
    `const pattern = /test('hidden case')/;`,
    `const escaped = /it("also hidden")\\/tail/;`,
    `const ratio = total / count;`,
    `test('real case', () => {});`
  ].join('\n');
  expect(extractTestCallNames(source)).toEqual(['real case']);
});

test('masks nested template text while preserving every interpolation and source offset', () => {
  const source = 'const value = `outer ${`inner ${realProof()} hiddenInner`} hiddenOuter ${secondProof({ nested: true })}`;\nnextProof();';
  const stripped = stripCommentsAndStringLiterals(source);
  for (const name of ['realProof', 'secondProof', 'nextProof']) {
    expect(stripped.indexOf(name)).toBe(source.indexOf(name));
  }
  expect(stripped).not.toContain('hiddenInner');
  expect(stripped).not.toContain('hiddenOuter');
  expect(stripped).toContain('secondProof({ nested: true })');
  expect(stripped.length).toBe(source.length);
  expect(stripped.indexOf('\n')).toBe(source.indexOf('\n'));
});

test('preserves code after nested template literals', () => {
  const source = [
    "const message = `${items.map((value) => `${value}`).join(', ')}.`;",
    'function isRuntimeContractEnforcement(value: string): boolean {',
    '  return true;',
    '}',
    'const data = Bun.YAML.parse(source);'
  ].join('\n');

  const stripped = stripCommentsAndStringLiterals(source);

  expect(stripped).toContain('function isRuntimeContractEnforcement');
  expect(stripped).toContain('Bun.YAML.parse');
});

test('removes string and comment proof fragments without removing code', () => {
  const source = [
    "'export function fakeProof() {}';",
    '// function hiddenInComment() {}',
    'export function realProof(): void {}'
  ].join('\n');

  const stripped = stripCommentsAndStringLiterals(source);

  expect(stripped).not.toContain('fakeProof');
  expect(stripped).not.toContain('hiddenInComment');
  expect(stripped).toContain('export function realProof');
});

test('removes regex literal proof fragments without removing division code', () => {
  const source = [
    'const fakePattern = /function hiddenInRegex\\(\\)|validateConnectorsContracts/;',
    'const ratio = total / count;',
    'export function realProof(): number {',
    '  return ratio;',
    '}'
  ].join('\n');

  const stripped = stripCommentsAndStringLiterals(source);

  expect(stripped).not.toContain('hiddenInRegex');
  expect(stripped).not.toContain('validateConnectorsContracts');
  expect(stripped).toContain('total / count');
  expect(stripped).toContain('export function realProof');
});

test('extracts test and it call names while ignoring literal lists', () => {
  const source = [
    "const fakeProof = ['real case', 'other case'];",
    "test('real case', () => {});",
    "it('other case', () => {});"
  ].join('\n');

  expect(extractTestCallNames(source)).toEqual(['real case', 'other case']);
});
