import { buildArchitectureGraph, createArchitectureGraphIndexes, type ArchitectureGraph, type ArchitectureGraphIndexes } from './architecture-graph.ts';
import { registerArchitectureCatalogSourceRoot } from './architecture-source-root.ts';
import type { ArchitectureCatalogs } from './catalog-loader.ts';
import {
  catalogSchemaPreflightFailed,
  loadArchitectureCatalogSchemaPreflight,
  type ArchitectureCatalogSchemaPreflight
} from './catalog-schema-validation.ts';
import { CliFailure } from './cli-error-report.ts';
import { loadRepositoryServiceContract, type RepositoryServiceContract } from './service-schema-validation.ts';
import { RepositoryFileIndex, withRepositoryFiles } from './repository-file-index.ts';
import type { RepositoryReadLimits } from './repository-read-budget.ts';

export interface LoadValidationContextInput {
  readonly architectureRoot: string;
  readonly repositoryRoot?: string;
  readonly checkOperationalAssetTimeliness?: boolean;
  readonly repositoryReadLimits?: Partial<RepositoryReadLimits>;
}
export interface CreateValidationContextInput extends LoadValidationContextInput {
  readonly catalogSchemaPreflight: ArchitectureCatalogSchemaPreflight;
  readonly repositoryServiceContract?: RepositoryServiceContract | null;
}
export interface ValidationContext {
  readonly architectureRoot: string;
  readonly repositoryRoot?: string;
  readonly repositoryFiles?: RepositoryFileIndex;
  readonly catalogSchemaPreflight: ArchitectureCatalogSchemaPreflight;
  readonly catalogs: ArchitectureCatalogs;
  readonly getRepositoryServiceContract: () => Promise<RepositoryServiceContract | null>;
  readonly getIndexes: () => ArchitectureGraphIndexes;
  readonly getGraph: () => Promise<ArchitectureGraph>;
}

/**
 * mf:anchor zdp.architecture-linter.validation-context
 * purpose: Share catalog preflight, repository service contract loading, and graph construction across one CLI command.
 * search: validation context, shared catalog load, shared service contract, memoized architecture graph
 * invariant: One context reads each source at most once and reuses the same graph without persisting stale state across commands.
 * risk: data_consistency
 */
export async function loadValidationContext(input: LoadValidationContextInput): Promise<ValidationContext> {
  const catalogSchemaPreflight = await loadArchitectureCatalogSchemaPreflight(input.architectureRoot, {
    checkOperationalAssetTimeliness: input.checkOperationalAssetTimeliness
  });
  return createValidationContext({ ...input, catalogSchemaPreflight });
}

export function createValidationContext(input: CreateValidationContextInput): ValidationContext {
  const repositoryFiles = input.repositoryRoot === undefined ? undefined : new RepositoryFileIndex(input.repositoryRoot, input.repositoryReadLimits);
  let repositoryServiceContractPromise: Promise<RepositoryServiceContract | null> | undefined =
    input.repositoryServiceContract === undefined ? undefined : Promise.resolve(input.repositoryServiceContract);
  let graphPromise: Promise<ArchitectureGraph> | undefined;
  const catalogs = input.catalogSchemaPreflight.catalogs;
  const indexes = createArchitectureGraphIndexes(catalogs);
  registerArchitectureCatalogSourceRoot(catalogs, input.architectureRoot);
  const getRepositoryServiceContract = (): Promise<RepositoryServiceContract | null> =>
    (repositoryServiceContractPromise ??= input.repositoryRoot === undefined ? Promise.resolve(null) : withRepositoryFiles(repositoryFiles, () => loadRepositoryServiceContract(input.repositoryRoot!)));
  const getGraph = (): Promise<ArchitectureGraph> => {
    graphPromise ??= Promise.resolve().then(async () => {
      if (catalogSchemaPreflightFailed(input.catalogSchemaPreflight)) {
        throw new CliFailure({
          code: 'validation_failed',
          message: 'Cannot build an architecture graph because catalog preflight failed.',
          details: { diagnostics: input.catalogSchemaPreflight.validation.diagnostics }
        });
      }
      const repositoryServiceContract = await getRepositoryServiceContract();
      return buildArchitectureGraph({ catalogs, indexes, repositoryServiceContract: repositoryServiceContract?.value ?? null });
    });
    return graphPromise;
  };
  return {
    architectureRoot: input.architectureRoot, repositoryRoot: input.repositoryRoot, repositoryFiles,
    catalogSchemaPreflight: input.catalogSchemaPreflight, catalogs, getRepositoryServiceContract, getIndexes: () => indexes, getGraph
  };
}
