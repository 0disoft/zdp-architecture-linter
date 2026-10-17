import { Visitor, type JSXElement, type JSXAttribute, type JSXChild } from 'oxc-parser';
import { analyzeSource, unwrapExpression } from './source-analysis.ts';
import { ContractParseError } from './contract-analysis.ts';

export type JsxA11yIssue = 'input_label' | 'icon_button_name' | 'clickable_semantics';

function tagName(node: JSXElement): string | undefined {
  const name = node.openingElement.name;
  return name.type === 'JSXIdentifier' ? name.name : undefined;
}

function attribute(node: JSXElement, name: string): JSXAttribute | undefined {
  return node.openingElement.attributes.find((item): item is JSXAttribute =>
    item.type === 'JSXAttribute' && item.name.type === 'JSXIdentifier' && item.name.name === name);
}

function attributeValue(node: JSXElement, name: string, source: string): string | undefined {
  const attr = attribute(node, name);
  if (!attr) return undefined;
  const value = attr.value;
  if (!value) return '';
  if (value.type === 'Literal') return String(value.value).trim() || undefined;
  if (value.type !== 'JSXExpressionContainer' || value.expression.type === 'JSXEmptyExpression') return undefined;
  const expression = unwrapExpression(value.expression);
  if (expression.type === 'Literal') return typeof expression.value === 'string' && expression.value.trim() ? expression.value : undefined;
  return `expression:${source.slice(expression.start, expression.end)}`;
}

function hasAccessibleName(node: JSXElement, source: string): boolean {
  return ['aria-label', 'aria-labelledby', 'ariaLabel', 'labelledBy'].some(name => !!attributeValue(node, name, source));
}

function hasVisibleContent(child: JSXChild): boolean {
  if (child.type === 'JSXText') return child.value.trim().length > 0;
  if (child.type === 'JSXExpressionContainer') {
    if (child.expression.type === 'JSXEmptyExpression') return false;
    const expression = unwrapExpression(child.expression);
    return expression.type !== 'Literal' || (typeof expression.value === 'string' ? expression.value.trim().length > 0 : typeof expression.value === 'number');
  }
  if (child.type === 'JSXElement') {
    if (tagName(child) === 'svg') return false;
    const hidden = attribute(child, 'aria-hidden')?.value;
    if ((hidden?.type === 'Literal' && hidden.value === 'true') ||
      (hidden?.type === 'JSXExpressionContainer' && hidden.expression.type === 'Literal' && hidden.expression.value === true)) return false;
    return child.children.some(hasVisibleContent);
  }
  if (child.type === 'JSXFragment') return child.children.some(hasVisibleContent);
  return true;
}

function hasIcon(child: JSXChild): boolean {
  return child.type === 'JSXElement' ? tagName(child) === 'svg' || child.children.some(hasIcon)
    : child.type === 'JSXFragment' && child.children.some(hasIcon);
}

/** JSX owns tag boundaries, nesting and attribute expressions; text examples are never tags. */
export function collectJsxA11yIssues(source: string, file: string): readonly JsxA11yIssue[] {
  const { tree } = analyzeSource(source, file);
  if (tree.errors.length) throw new ContractParseError('UI source must be valid JavaScript or TypeScript.');
  const elements: { node: JSXElement; inLabel: boolean }[] = [];
  let labelDepth = 0;
  new Visitor({
    JSXElement(node) {
      elements.push({ node, inLabel: labelDepth > 0 });
      if (tagName(node) === 'label') labelDepth++;
    },
    'JSXElement:exit'(node) { if (tagName(node) === 'label') labelDepth--; }
  }).visit(tree.program);
  const labelIds = new Set(elements.filter(({ node }) => tagName(node) === 'label')
    .map(({ node }) => attributeValue(node, 'htmlFor', source) ?? attributeValue(node, 'for', source)).filter(Boolean));
  const issues = new Set<JsxA11yIssue>();
  for (const { node, inLabel } of elements) {
    const name = tagName(node);
    if (name === 'input') {
      const type = attributeValue(node, 'type', source)?.toLowerCase();
      const id = attributeValue(node, 'id', source);
      if (!['hidden', 'button', 'submit', 'reset', 'image'].includes(type ?? '') && !inLabel &&
        !hasAccessibleName(node, source) && !(id && labelIds.has(id))) issues.add('input_label');
    }
    if (name === 'button' && node.children.some(hasIcon) && !node.children.some(hasVisibleContent) && !hasAccessibleName(node, source))
      issues.add('icon_button_name');
    if (name && ['div', 'span', 'p', 'li', 'section', 'article'].includes(name) && attribute(node, 'onClick') &&
      !(attributeValue(node, 'role', source) && attribute(node, 'tabIndex') && (attribute(node, 'onKeyDown') || attribute(node, 'onKeyUp'))))
      issues.add('clickable_semantics');
  }
  return [...issues];
}
