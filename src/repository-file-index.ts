import { AsyncLocalStorage } from 'node:async_hooks';
import { opendir, stat } from 'node:fs/promises';
import type { Dirent, Stats } from 'node:fs';
import { resolve } from 'node:path';
import { isMissingPathError } from './contract-value-helpers.ts';
import { readRootBoundText, resolveRootBoundPath } from './root-bound-input.ts';
import { RepositoryReadBudget, type RepositoryReadLimits } from './repository-read-budget.ts';

export const IGNORED_REPOSITORY_DIRECTORIES: ReadonlySet<string> = new Set([
  '.git', '.astro', '.svelte-kit', 'coverage', 'dist', 'node_modules', 'storybook-static', 'target'
]);

/** A lazy, command-scoped snapshot. Cache promises before awaiting concurrent consumers. */
export class RepositoryFileIndex {
  readonly root: string;
  private readonly texts = new Map<string, Promise<string>>();
  private readonly metadata = new Map<string, Promise<Stats>>();
  private readonly directories = new Map<string, Promise<readonly Dirent[]>>();
  private readonly trees = new Map<string, Promise<readonly string[]>>();
  private readonly analyses = new Map<string, { source: string; value: unknown }>();
  private readonly counts = { fileReads: 0, directoryReads: 0, metadataReads: 0 };
  private readonly budget: RepositoryReadBudget;

  constructor(root: string, limits?: Partial<RepositoryReadLimits>) {
    this.root = resolve(root);
    this.budget = new RepositoryReadBudget(limits);
  }

  get ioCounts(): Readonly<typeof this.counts> { return { ...this.counts }; }

  analyze<T>(kind: string, file: string, source: string, create: () => T): T {
    const key = `${kind}:${file}`;
    const cached = this.analyses.get(key);
    if (cached?.source === source) return cached.value as T;
    const value = create();
    this.analyses.set(key, { source, value });
    return value;
  }

  readText(path: string): Promise<string> {
    return this.memoize(this.texts, path, () => {
      this.counts.fileReads++;
      return readRootBoundText(this.root, path, size => this.budget.reserveRead(path, size));
    });
  }

  stat(path: string): Promise<Stats> {
    return this.memoize(this.metadata, path, async () => {
      this.counts.metadataReads++;
      const target = await resolveRootBoundPath(this.root, path);
      const info = await stat(target);
      const current = await resolveRootBoundPath(this.root, path);
      if (current !== target) throw new Error('Repository input changed while it was being inspected.');
      if (info.isFile()) this.budget.inspectFile(path);
      return info;
    });
  }

  async isFile(path: string): Promise<boolean> { return this.hasKind(path, 'file'); }
  async isDirectory(path: string): Promise<boolean> { return this.hasKind(path, 'directory'); }

  readDirectory(path: string): Promise<readonly Dirent[]> {
    return this.memoize(this.directories, path, async () => {
      if (!(await this.isDirectory(path))) return [];
      const target = await resolveRootBoundPath(this.root, path);
      this.counts.directoryReads++;
      const entries: Dirent[] = [];
      // Stream directory entries so a wide directory cannot allocate an unbounded list.
      for await (const entry of await opendir(target)) {
        const child = `${path}/${entry.name}`;
        this.budget.inspectPath(child);
        if (entry.isFile()) this.budget.inspectFile(child);
        entries.push(entry);
      }
      const current = await resolveRootBoundPath(this.root, path);
      const after = await stat(current);
      const before = await this.stat(path);
      if (current !== target || before.dev !== after.dev || before.ino !== after.ino) {
        throw new Error('Repository directory changed while it was being inspected.');
      }
      return entries.sort((left, right) => left.name < right.name ? -1 : left.name > right.name ? 1 : 0);
    });
  }

  /** Share the unfiltered tree; each rule retains its own file/surface filter. */
  async collectFiles(directory: string, accepts: (path: string) => boolean = () => true): Promise<readonly string[]> {
    const files = await this.memoize(this.trees, directory, async () => {
      const entries = await this.readDirectory(directory);
      const files: string[] = [];
      for (const entry of entries) {
        const path = `${directory}/${entry.name}`;
        if (entry.isDirectory() && !IGNORED_REPOSITORY_DIRECTORIES.has(entry.name)) {
          files.push(...await this.collectFiles(path));
        } else if (entry.isFile()) {
          files.push(path);
        }
        // As before, do not traverse directory-entry symlinks (including cycles).
        // Explicitly requested paths still go through the root-bound readers.
      }
      return files;
    });
    return files.filter(accepts);
  }

  private async hasKind(path: string, kind: 'file' | 'directory'): Promise<boolean> {
    try {
      const info = await this.stat(path);
      return kind === 'file' ? info.isFile() : info.isDirectory();
    } catch (error) {
      if (isMissingPathError(error)) return false;
      throw error;
    }
  }

  private memoize<T>(cache: Map<string, Promise<T>>, path: string, load: () => Promise<T>): Promise<T> {
    let value = cache.get(path);
    if (value === undefined) {
      // Reject before caching so failed probes cannot grow the maps past maxPaths.
      try { this.budget.inspectPath(path); }
      catch (error) { return Promise.reject(error); }
      value = Promise.resolve().then(load);
      cache.set(path, value);
    }
    return value;
  }
}

// Bind existing validator/helper signatures to one context without a process-global cache.
// Standalone validators remain root-bound and use fresh, uncached-across-calls readers.
const activeFiles = new AsyncLocalStorage<RepositoryFileIndex>();

/** Parsed trees live only as long as the validation context; standalone calls stay fresh. */
export function cachedRepositoryAnalysis<T>(kind: string, file: string, source: string, create: () => T): T {
  return activeFiles.getStore()?.analyze(kind, file, source, create) ?? create();
}

export function withRepositoryFiles<T>(files: RepositoryFileIndex | undefined, run: () => T): T {
  return files === undefined ? run() : activeFiles.run(files, run);
}

export function repositoryFiles(root: string): RepositoryFileIndex {
  const active = activeFiles.getStore();
  return active?.root === resolve(root) ? active : new RepositoryFileIndex(root);
}

export function readRepositoryText(root: string, path: string): Promise<string> {
  return repositoryFiles(root).readText(path);
}

export function collectRepositoryFiles(root: string, directory: string, accepts: (path: string) => boolean): Promise<readonly string[]> {
  return repositoryFiles(root).collectFiles(directory, accepts);
}

export function hasFileExtension(path: string, extensions: readonly string[]): boolean {
  const normalized = path.toLowerCase();
  return extensions.some(extension => normalized.endsWith(extension));
}
