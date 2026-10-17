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
const TEST_ROOTS = new Set(['test', 'it']);
const DECLARATION_ROOTS = new Set([...TEST_ROOTS, 'describe']);

function isTestFactory(expression: Expression, roots = TEST_ROOTS): boolean {
  expression = unwrapExpression(expression);
  return expression.type === 'MemberExpression' && (!expression.computed || staticKey(expression.property)) &&
    TEST_FACTORIES.has(staticName(expression.property) ?? '') && isTestCallee(expression.object, roots);
}

function isTestCallee(expression: Expression, roots = TEST_ROOTS): boolean {
  expression = unwrapExpression(expression);
  if (expression.type === 'Identifier') return roots.has(expression.name);
  if (expression.type === 'CallExpression') return isTestFactory(expression.callee, roots);
  return expression.type === 'MemberExpression' && (!expression.computed || staticKey(expression.property)) &&
    TEST_MODIFIERS.has(staticName(expression.property) ?? '') && isTestCallee(expression.object, roots);
}

/** Called only for recognized test/suite chains; unknown conditions cannot establish proof. */
function isInactiveTestCallee(expression: Expression): boolean {
  expression = unwrapExpression(expression);
  if (expression.type === 'MemberExpression') {
    const modifier = staticName(expression.property);
    return modifier === 'skip' || modifier === 'todo' || isInactiveTestCallee(expression.object);
  }
  if (expression.type === 'CallExpression') {
    const callee = unwrapExpression(expression.callee);
    if (callee.type === 'MemberExpression') {
      const modifier = staticName(callee.property);
      if (modifier === 'skipIf' || modifier === 'runIf') {
        const argument = expression.arguments[0];
        const condition = argument && argument.type !== 'SpreadElement' ? unwrapExpression(argument) : undefined;
        if (condition?.type !== 'Literal' || condition.value !== (modifier === 'runIf')) return true;
      }
    }
    return isInactiveTestCallee(expression.callee);
  }
  return false;
}

export function extractTestCallNames(source: string, file = 'proof.ts'): readonly string[] {
  const { tree } = analyzeSource(source, file);
  if (tree.errors.length) return [];
  const names: string[] = [];
  let inactiveDepth = 0;
  new Visitor({
    CallExpression(node) {
      if (inactiveDepth > 0 || (isTestCallee(node.callee, DECLARATION_ROOTS) && isInactiveTestCallee(node.callee))) {
        inactiveDepth++;
        return;
      }
      const argument = node.arguments[0];
      if (!isTestCallee(node.callee) || isTestFactory(node.callee) || !argument || argument.type === 'SpreadElement') return;
      const literal = unwrapExpression(argument);
      if (literal.type === 'Literal' && typeof literal.value === 'string') names.push(literal.value);
      else if (literal.type === 'TemplateLiteral' && literal.expressions.length === 0)
        names.push(literal.quasis[0]?.value.cooked ?? '');
    },
    'CallExpression:exit'() {
      if (inactiveDepth > 0) inactiveDepth--;
    }
  }).visit(tree.program);
  return names;
}
