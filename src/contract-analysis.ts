import { Visitor, type Expression, type TSType, type TSInterfaceBody } from 'oxc-parser';
import { isAlias, isMap, isScalar, isSeq } from 'yaml';
import { analyzeSource, isJavaScriptSource, staticKey, staticName, unwrapExpression } from './source-analysis.ts';
import { analyzeStructuredDocument } from './structured-document.ts';
import { cachedRepositoryAnalysis } from './repository-file-index.ts';

export interface ContractField {
  readonly key: string;
  readonly value: ContractNode;
  readonly line: number;
}

export interface ContractNode {
  readonly kind: 'object' | 'array' | 'scalar' | 'expression';
  readonly value?: unknown;
  readonly fields: readonly ContractField[];
  readonly items: readonly ContractNode[];
  readonly line: number;
}

export interface ContractAnalysis {
  readonly roots: readonly ContractNode[];
  readonly objects: readonly ContractNode[];
  readonly fields: readonly ContractField[];
  readonly bindings: readonly ContractField[];
  /** Semantic keys and values, excluding comments and block-scalar pseudo-code. */
  readonly evidence: string;
}

export class ContractParseError extends Error {
  constructor(message: string) { super(message); }
}

export function isStructuredContract(file: string): boolean {
  return /\.(?:ya?ml|json)$/i.test(file);
}

function summarize(roots: readonly ContractNode[], bindings: readonly ContractField[] = []): ContractAnalysis {
  const objects: ContractNode[] = [];
  const fields: ContractField[] = [];
  const evidence: string[] = [];
  const visited = new Set<ContractNode>();
  function visit(node: ContractNode): void {
    if (visited.has(node)) return;
    visited.add(node);
    if (node.kind === 'object') objects.push(node);
    // Keep prose values for declarative evidence; never parse their contents as fields.
    if (node.kind === 'scalar') evidence.push(String(node.value ?? ''));
    for (const field of node.fields) {
      fields.push(field);
      evidence.push(field.key);
      visit(field.value);
    }
    for (const item of node.items) visit(item);
  }
  roots.forEach(visit);
  return { roots, objects, fields, bindings, evidence: evidence.join('\n') };
}

/** One structural view for YAML/JSON maps and JavaScript object expressions. */
export function analyzeContract(source: string, file: string): ContractAnalysis {
  return cachedRepositoryAnalysis('contract-ast', file, source, () => {
    if (isJavaScriptSource(file)) return analyzeJavaScriptContract(source, file);
    const { document, lines } = analyzeStructuredDocument(source, file);
    if (document.errors.length) throw new ContractParseError('Contract must be valid YAML or JSON.');
    const ancestors = new Set<object>();
    const cached = new WeakMap<object, ContractNode>();
    let count = 0;
    function convert(node: unknown, depth = 0): ContractNode {
      const offset = node && typeof node === 'object' && 'range' in node
        ? (node.range as number[] | undefined)?.[0] ?? 0 : 0;
      const base = { fields: [], items: [], line: lines.lineAt(offset) };
      if (!node || typeof node !== 'object') return { ...base, kind: 'scalar', value: null };
      if (ancestors.has(node) || depth > 128 || ++count > 100_000)
        throw new ContractParseError('Contract contains a cyclic alias or exceeds the structural analysis limit.');
      const previous = cached.get(node);
      if (previous) return previous;
      ancestors.add(node);
      let result: ContractNode;
      try {
        if (isAlias(node)) {
          const resolved = node.resolve(document);
          if (!resolved) throw new ContractParseError('Contract contains an unresolved YAML alias.');
          result = { ...convert(resolved, depth + 1), line: base.line };
        } else if (isScalar(node)) result = { ...base, kind: 'scalar', value: node.value };
        else if (isSeq(node)) result = { ...base, kind: 'array', items: node.items.map(item => convert(item, depth + 1)) };
        else if (isMap(node)) {
          const fields: ContractField[] = [];
          const merged: ContractField[] = [];
          for (const pair of node.items) {
            const key = convert(pair.key, depth + 1);
            if (key.kind !== 'scalar' || !['string', 'number'].includes(typeof key.value)) continue;
            const value = convert(pair.value, depth + 1);
            if (key.value === '<<') {
              const maps = value.kind === 'array' ? value.items : [value];
              merged.push(...maps.flatMap(map => map.fields));
            } else fields.push({ key: String(key.value), value, line: key.line });
          }
          const ownKeys = new Set(fields.map(field => field.key));
          result = { ...base, kind: 'object', fields: [...merged.filter(field => !ownKeys.has(field.key)), ...fields] };
        } else result = { ...base, kind: 'expression' };
      } finally { ancestors.delete(node); }
      cached.set(node, result);
      return result;
    }
    return summarize([convert(document.contents)]);
  });
}

function analyzeJavaScriptContract(source: string, file: string): ContractAnalysis {
  const { tree, lines } = analyzeSource(source, file);
  if (tree.errors.length) throw new ContractParseError('Contract source must be valid JavaScript or TypeScript.');
  const cached = new WeakMap<object, ContractNode>();
  const types = new Map<string, TSType | TSInterfaceBody>();
  new Visitor({
    TSInterfaceDeclaration(node) { types.set(node.id.name, node.body); },
    TSTypeAliasDeclaration(node) { types.set(node.id.name, node.typeAnnotation); }
  }).visit(tree.program);
  const resolving = new Set<object>();
  function convertType(node: TSType | TSInterfaceBody, depth = 0): ContractNode {
    const base = { fields: [], items: [], line: lines.lineAt(node.start) };
    if (depth > 128) throw new ContractParseError('Contract exceeds the structural analysis limit.');
    const previous = cached.get(node);
    if (previous) return previous;
    // Recursive type references are valid syntax; do not expand a cycle as evidence.
    if (resolving.has(node)) return { ...base, kind: 'expression' };
    resolving.add(node);
    let result: ContractNode;
    try {
      if (node.type === 'TSInterfaceBody' || node.type === 'TSTypeLiteral') {
        const fields: ContractField[] = [];
        for (const member of node.type === 'TSInterfaceBody' ? node.body : node.members) {
          if (member.type !== 'TSPropertySignature' || !member.typeAnnotation ||
            (member.computed && !staticKey(member.key))) continue;
          const key = staticName(member.key);
          if (key !== undefined) fields.push({ key, line: lines.lineAt(member.key.start),
            value: convertType(member.typeAnnotation.typeAnnotation, depth + 1) });
        }
        result = { ...base, kind: 'object', fields };
      } else if (node.type === 'TSParenthesizedType') result = convertType(node.typeAnnotation, depth + 1);
      else if (node.type === 'TSTypeReference' && node.typeName.type === 'Identifier' && types.has(node.typeName.name))
        result = convertType(types.get(node.typeName.name)!, depth + 1);
      else if (node.type === 'TSLiteralType') result = convert(node.literal as Expression, depth + 1);
      else result = { ...base, kind: 'expression' };
    } finally { resolving.delete(node); }
    cached.set(node, result);
    return result;
  }
  function convert(expression: Expression, depth = 0): ContractNode {
    expression = unwrapExpression(expression);
    const previous = cached.get(expression);
    if (previous) return previous;
    if (depth > 128) throw new ContractParseError('Contract exceeds the structural analysis limit.');
    const base = { fields: [], items: [], line: lines.lineAt(expression.start) };
    let result: ContractNode;
    if (expression.type === 'ObjectExpression') {
      const fields: ContractField[] = [];
      for (const property of expression.properties) {
        if (property.type !== 'Property' || property.method || property.kind !== 'init' ||
          (property.computed && !staticKey(property.key))) continue;
        const key = staticName(property.key);
        if (key !== undefined) fields.push({ key, line: lines.lineAt(property.key.start),
          value: convert(property.value as Expression, depth + 1) });
      }
      result = { ...base, kind: 'object', fields };
    } else if (expression.type === 'ArrayExpression') result = { ...base, kind: 'array',
      items: expression.elements.flatMap(item => item && item.type !== 'SpreadElement' ? [convert(item, depth + 1)] : []) };
    else if (expression.type === 'Literal') result = { ...base, kind: 'scalar', value: expression.value };
    else if (expression.type === 'TemplateLiteral' && expression.expressions.length === 0)
      result = { ...base, kind: 'scalar', value: expression.quasis[0]?.value.cooked };
    else result = { ...base, kind: 'expression' };
    cached.set(expression, result);
    return result;
  }
  const roots: ContractNode[] = [];
  const bindings: ContractField[] = [];
  new Visitor({
    ObjectExpression(node) { roots.push(convert(node)); },
    TSInterfaceDeclaration(node) {
      const value = convertType(node.body);
      roots.push(value);
      bindings.push({ key: node.id.name, line: lines.lineAt(node.id.start), value });
    },
    TSTypeAliasDeclaration(node) {
      const value = convertType(node.typeAnnotation);
      roots.push(value);
      bindings.push({ key: node.id.name, line: lines.lineAt(node.id.start), value });
    },
    VariableDeclarator(node) {
      if (node.id.type === 'Identifier' && node.init)
        bindings.push({ key: node.id.name, line: lines.lineAt(node.id.start), value: convert(node.init) });
    }
  }).visit(tree.program);
  return summarize(roots, bindings);
}

export function scalarValues(node: ContractNode): readonly unknown[] {
  const values: unknown[] = [];
  const visited = new Set<ContractNode>();
  function visit(node: ContractNode): void {
    if (visited.has(node)) return;
    visited.add(node);
    if (node.kind === 'scalar') values.push(node.value);
    node.items.forEach(visit);
    node.fields.forEach(field => visit(field.value));
  }
  visit(node);
  return values;
}
