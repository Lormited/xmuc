import { Children } from 'react';

export function findElement(node, predicate) {
  if (!node || typeof node !== 'object') return;
  if (predicate(node)) return node;
  for (const child of Children.toArray(node.props?.children)) {
    const match = findElement(child, predicate);
    if (match) return match;
  }
}
