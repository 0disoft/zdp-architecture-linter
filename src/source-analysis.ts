import { parseSync, type Expression, type Node } from 'oxc-parser';
import { cachedRepositoryAnalysis } from './repository-file-index.ts';

/** JavaScript offsets are UTF-16 code units, including the offsets returned by oxc. */
export class SourceLines {
  private readonly starts = [0];

  constructor(source: string) {
    for (let index = 0; index < source.length; index++) {
      const char = source[index];
      if (char === '\r' && source[index + 1] === '\n') index++;
      if (char === '\r' || char === '\n' || char === '\u2028' || char === '\u2029') this.starts.push(index + 1);
    }
  }

  lineAt(offset: number): number {
    return upperBound(this.starts, offset);
  }
}

export function upperBound(values: readonly number[], target: number): number {
  let low = 0;
  let high = values.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (values[middle]! <= target) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function analyzeSource(source: string, file = 'proof.ts') {
  return cachedRepositoryAnalysis('source-ast', file, source, () => ({
    tree: parseSync(file, source), lines: new SourceLines(source)
  }));
}

export function isJavaScriptSource(file: string): boolean {
  return /\.[cm]?[jt]sx?$/i.test(file);
}

export function staticName(node: Node): string | undefined {
  if (node.type === 'Identifier') return node.name;
  if (node.type === 'Literal' && typeof node.value === 'string') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0)
    return node.quasis[0]?.value.cooked ?? undefined;
  return undefined;
}

export function staticKey(node: Node): boolean {
  return node.type === 'Literal' || (node.type === 'TemplateLiteral' && node.expressions.length === 0);
}

export function unwrapExpression(expression: Expression): Expression {
  while (expression.type === 'ParenthesizedExpression' || expression.type === 'TSAsExpression' ||
    expression.type === 'TSSatisfiesExpression' || expression.type === 'TSNonNullExpression' ||
    expression.type === 'TSTypeAssertion' || expression.type === 'ChainExpression') expression = expression.expression;
  return expression;
}

export function maskSource(source: string): string {
  return source.replace(/[^\r\n\u2028\u2029]/g, ' ');
}
