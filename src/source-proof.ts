import { Visitor, type Expression } from 'oxc-parser';
import { analyzeSource, maskSource, staticKey, staticName, unwrapExpression } from './source-analysis.ts';

/** Mask parser-owned ranges so executable fragments retain their original offsets. */
export function stripCommentsAndStringLiterals(source: string, file = 'proof.ts'): string {
  const { tree } = analyzeSource(source, file);
  if (tree.errors.length) return maskSource(source);
  const ranges = tree.comments.map(({ start, end }) => ({ start, end }));
  new Visitor({
    Literal(node) { if (typeof node.value === 'string' || 'regex' in node) ranges.push(node); },
    JSXText(node) { ranges.push(node); },
    TemplateLiteral(node) {
      let start = node.start;
      for (const expression of node.expressions) {
        ranges.push({ start, end: expression.start });
        start = expression.end;
      }
      ranges.push({ start, end: node.end });
    }
  }).visit(tree.program);
  ranges.sort((left, right) => left.start - right.start);
  const parts: string[] = [];
  let end = 0;
  for (const range of ranges) {
    if (range.end <= end) continue;
    parts.push(source.slice(end, Math.max(end, range.start)), maskSource(source.slice(Math.max(end, range.start), range.end)));
    end = range.end;
  }
  parts.push(source.slice(end));
  return parts.join('');
}

const TEST_MODIFIERS = new Set(['only', 'skip', 'todo', 'each', 'concurrent', 'serial', 'fails', 'failing', 'skipIf', 'runIf']);
const TEST_FACTORIES = new Set(['each', 'skipIf', 'runIf']);

function isTestFactory(expression: Expression): boolean {
  expression = unwrapExpression(expression);
  return expression.type === 'MemberExpression' && (!expression.computed || staticKey(expression.property)) &&
    TEST_FACTORIES.has(staticName(expression.property) ?? '') && isTestCallee(expression.object);
}

function isTestCallee(expression: Expression): boolean {
  expression = unwrapExpression(expression);
  if (expression.type === 'Identifier') return expression.name === 'test' || expression.name === 'it';
  if (expression.type === 'CallExpression') return isTestFactory(expression.callee);
  return expression.type === 'MemberExpression' && (!expression.computed || staticKey(expression.property)) &&
    TEST_MODIFIERS.has(staticName(expression.property) ?? '') && isTestCallee(expression.object);
}

export function extractTestCallNames(source: string, file = 'proof.ts'): readonly string[] {
  const { tree } = analyzeSource(source, file);
  if (tree.errors.length) return [];
  const names: string[] = [];
  new Visitor({
    CallExpression(node) {
      const argument = node.arguments[0];
      if (!isTestCallee(node.callee) || isTestFactory(node.callee) || !argument || argument.type === 'SpreadElement') return;
      const literal = unwrapExpression(argument);
      if (literal.type === 'Literal' && typeof literal.value === 'string') names.push(literal.value);
      else if (literal.type === 'TemplateLiteral' && literal.expressions.length === 0)
        names.push(literal.quasis[0]?.value.cooked ?? '');
    }
  }).visit(tree.program);
  return names;
}
