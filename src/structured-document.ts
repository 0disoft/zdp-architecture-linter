import { parseDocument } from 'yaml';
import { cachedRepositoryAnalysis } from './repository-file-index.ts';
import { SourceLines } from './source-analysis.ts';

/** Retain CST tokens and UTF-16 node ranges for all consumers of one contract. */
export function analyzeStructuredDocument(source: string, file: string) {
  return cachedRepositoryAnalysis('structured-document', file, source, () => ({
    document: parseDocument(source, { keepSourceTokens: true }), lines: new SourceLines(source)
  }));
}
