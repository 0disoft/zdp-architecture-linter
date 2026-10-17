import { CliFailure } from './cli-error-report.ts';

export interface RepositoryReadLimits {
  readonly maxFiles: number;
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
  readonly maxPaths: number;
  readonly maxDepth: number;
}

export const DEFAULT_REPOSITORY_READ_LIMITS: RepositoryReadLimits = Object.freeze({
  maxFiles: 50000,
  maxFileBytes: 50 * 1024 * 1024,
  maxTotalBytes: 256 * 1024 * 1024,
  maxPaths: 100000,
  maxDepth: 64
});

/** Synchronous admission keeps concurrent readers within a single context's budget. */
export class RepositoryReadBudget {
  readonly limits: RepositoryReadLimits;
  private readonly paths = new Set<string>();
  private readonly files = new Set<string>();
  private bytes = 0;

  constructor(overrides: Partial<RepositoryReadLimits> = {}) {
    this.limits = Object.freeze({ ...DEFAULT_REPOSITORY_READ_LIMITS, ...overrides });
    if (Object.values(this.limits).some(value => !Number.isSafeInteger(value) || value < 1)) {
      throw new Error('Repository read limits must be positive safe integers.');
    }
  }

  inspectPath(path: string): void {
    if (path.split('/').length > this.limits.maxDepth) this.exceeded('maxDepth');
    if (this.paths.has(path)) return;
    if (this.paths.size >= this.limits.maxPaths) this.exceeded('maxPaths');
    this.paths.add(path);
  }

  inspectFile(path: string): void {
    this.inspectPath(path);
    if (this.files.has(path)) return;
    if (this.files.size >= this.limits.maxFiles) this.exceeded('maxFiles');
    this.files.add(path);
  }

  reserveRead(path: string, size: number): void {
    this.inspectFile(path);
    if (!Number.isSafeInteger(size) || size < 0 || size > this.limits.maxFileBytes) this.exceeded('maxFileBytes');
    if (size > this.limits.maxTotalBytes - this.bytes) this.exceeded('maxTotalBytes');
    this.bytes += size;
  }

  private exceeded(resource: keyof RepositoryReadLimits): never {
    throw new CliFailure({
      code: 'validation_failed',
      message: `Repository input exceeds its ${resource} resource limit (${this.limits[resource]}).`,
      details: { resource, limit: this.limits[resource] }
    });
  }
}
