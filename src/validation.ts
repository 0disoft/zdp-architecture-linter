import {
  validateAiSensitiveDataContracts,
  validateAiUserDataContracts
} from './ai-contract-rules.ts';
import { validateAiInferenceRepositories } from './ai-inference-rules.ts';
import { validateRepositoryAiPlatformContract } from './ai-platform-contract-rules.ts';
import { validateRepositoryAiInferenceContract } from './ai-inference-contract-rules.ts';
import { validateRepositoryAgentReviewPlaybookContract } from './agent-review-playbook-contract-rules.ts';
import { validateChatgptAppsSdkGatewayContract } from './chatgpt-app-rules.ts';
import {
  mapServiceCatalogDiagnosticsToRepositoryServiceContract,
  validateRepositoryAutomationContract,
  validateRepositoryServiceDomainContract
} from './rules/index.ts';
import { validatePublicApiContracts } from './api-rules.ts';
import { validateRepositoryApiContractsContract } from './api-contracts-rules.ts';
import {
  validateDataClassAllowedDatastoreReferences,
  validateDataClassCatalog,
  validateDataClassDatastoreReciprocity,
  validateDatastoreDataClassReferences,
  validateServiceDataCatalogReferences,
  validateServiceDataOwnershipContracts
} from './data-class-rules.ts';
import {
  validateAiDirectNonOwnedDatastoreAccess,
  validateEdgeRuntimeDirectDatastoreAccess,
  validateLedgerDatastoreDependencyAccess,
  validateProductLikeDirectSensitiveDatastoreAccess
} from './data-access-rules.ts';
import {
  validateDatastoreOwnerReferences,
  validateServiceDatastoreReferences
} from './datastore-rules.ts';
import type { Diagnostic, ValidationResult } from './diagnostics.ts';
import {
  validateDataClassDeletionEventReferences,
  validateEventCatalog,
  validateEventDataClassReferences,
  validateEventPiiFloor,
  validateEventRepositoryReferences
} from './event-rules.ts';
import { validateEventSchemaReferences } from './event-schema-validation.ts';
import { validateFixtureExpectations } from './fixture-validation.ts';
import { runTasksInOrder } from './ordered-task-runner.ts';
import { createValidationPreparation } from './validation-preparation.ts';
import { runValidationRule, runValidationRuleAsync } from './validation-rule-runner.ts';
import { withRepositoryFiles } from './repository-file-index.ts';
import { validateRepositoryServiceFixtureExpectations } from './repository-service-fixture-validation.ts';
import {
  validateExternalProviderCatalog,
  validateServiceExternalDependencyReferences,
  validateServiceProviderContracts,
  validateServiceProviderWebhooks
} from './provider-rules.ts';
import {
  validateCreditMonetizationContracts,
  validateMoneyMovementContracts,
  validatePaymentDataFrontendContracts
} from './money-rules.ts';
import { validateRepositoriesCatalog } from './repository-rules.ts';
import {
  validateRepositoryBaselineFiles,
  validateRepositoryRootMarkdownFiles
} from './repository-baseline-rules.ts';
import {
  validateCostBudgetCatalog,
  validateSloTierCatalog
} from './operational-catalog-rules.ts';
import { validateOperatingPolicyExtensions } from './operating-policy-rules.ts';
import {
  validateServiceDependencyReferences,
  validateRepositoryServiceContractRepositoryReference,
  validateRepositoryServiceContractServiceCatalogReference,
  validateServiceRepositoryReferences
} from './service-rules.ts';
import {
  validateRepositoryServiceContractDataReferences,
  validateRepositoryServiceContractEventReferences,
  validateRepositoryServiceContractProviderReferences
} from './service-contract-reference-rules.ts';
import {
  validateRepositoryServiceContract,
  validateServiceSchemaFixtures
} from './service-schema-validation.ts';
import { validateRepositoryCoreContract } from './core-contract-rules.ts';
import { validateRepositoryAppShellContract } from './app-shell-rules.ts';
import { validateRepositoryRuntimeContract } from './runtime-contract-rules.ts';
import { validateRepositoryEdgeContract } from './edge-contract-rules.ts';
import { validateRepositoryObservabilityContract } from './observability-contract-rules.ts';
import { validateRepositoryInfraContract } from './infra-contract-rules.ts';
import { validateRepositorySecurityContract } from './security-contract-rules.ts';
import { validateRepositoryTokenContracts } from './token-contract-rules.ts';
import { validateTokenRawChainConsumptionContracts } from './token-service-rules.ts';
import { validateRepositoryDataPlatformContract } from './data-platform-contract-rules.ts';
import { validateRepositoryGrowthLabContract } from './growth-lab-contract-rules.ts';
import { validateRepositoryLibsContract } from './libs-contract-rules.ts';
import { validateRepositoryLocalizationContract } from './localization-contract-rules.ts';
import { validateRepositoryClientSdksContract } from './client-sdks-contract-rules.ts';
import { validateRepositoryMoneyPlatformContract } from './money-platform-contract-rules.ts';
import { validateRepositoryPrivacyContract } from './privacy-contract-rules.ts';
import { validateRepositoryCredentialVaultContract } from './credential-vault-contract-rules.ts';
import { validateRepositoryConnectorsContract } from './connectors-contract-rules.ts';
import {
  validateRepositorySplitCandidates,
  validateSplitTriggerCatalog
} from './split-rules.ts';
import {
  validateTierCriticalControls,
  validateTierOperationalContracts,
  validateTier3RiskyExperimentContracts
} from './tier-rules.ts';
import { validateRepositoryWebpubContract } from './webpub-rules.ts';
import { validateRepositorySecretExposureContract } from './xcut-secret-rules.ts';
import { validateRepositoryTermSheetContract } from './xcut-term-rules.ts';
import { validateRepositoryTimeContract } from './xcut-time-rules.ts';
import { validateRepositoryErrorEnvelopeContract } from './xcut-error-rules.ts';
import { validateRepositoryI18nContract } from './xcut-i18n-rules.ts';
import { validateRepositoryFeedContract } from './xcut-feed-rules.ts';
import { validateRepositoryColorContract } from './xcut-color-rules.ts';
import { validateRepositoryA11yContract } from './xcut-a11y-rules.ts';
import { validateRepositoryPerformanceContract } from './xcut-perf-rules.ts';
import { validateRepositorySecurityHeaderContract } from './xcut-secheader-rules.ts';
import { validateRepositoryAssetContract } from './xcut-asset-rules.ts';
import { validateRepositoryLlmsContract } from './xcut-llms-rules.ts';
import { validateSupportSourceRegistrationFixtures } from './support-source-registry-validation.ts';
import {
  filterDiagnosticsForSelection,
  applyRepositoryRuleDefaults,
  isValidationRuleSelected,
  validationSelectionUsesInput,
  type ValidationRuleId,
  type ValidationRuleSelection
} from './rule-registry.ts';
import {
  loadValidationContext,
  type ValidationContext
} from './validation-context.ts';

export type ValidateArchitectureInput =
  | {
      readonly architectureRoot: string;
      readonly repositoryRoot?: string;
      readonly scope?: 'global' | 'repository' | 'structure';
      readonly selection?: ValidationRuleSelection;
    }
  | {
      readonly context: ValidationContext;
      readonly selection?: ValidationRuleSelection;
    };

interface RepositoryContractValidatorInput {
  readonly repositoryRoot: string;
  readonly repositoryServiceContract: unknown;
}

type RepositoryContractValidator = (
  input: RepositoryContractValidatorInput
) => readonly Diagnostic[] | Promise<readonly Diagnostic[]>;

interface RepositoryContractValidatorRegistration {
  readonly ruleId: ValidationRuleId;
  readonly validate: RepositoryContractValidator;
}

/**
 * mf:anchor zdp.architecture-linter.repository-contract-registry
 * purpose: Locate the metadata-backed registry that fans repository service.yaml contracts into repo-specific policy validators.
 * search: repository contract validator, service.yaml policy, rule registry, selective validation
 * invariant: Every repository-specific validator has a stable registry ID and can be skipped before filesystem work begins.
 * risk: data_consistency, dependency
 */
const REPOSITORY_CONTRACT_VALIDATORS: readonly RepositoryContractValidatorRegistration[] = [
  {
    ruleId: 'repository.contract.agent-review-playbook',
    validate: validateRepositoryAgentReviewPlaybookContract
  },
  {
    ruleId: 'repository.contract.ai-platform',
    validate: validateRepositoryAiPlatformContract
  },
  {
    ruleId: 'repository.contract.ai-inference',
    validate: validateRepositoryAiInferenceContract
  },
  {
    ruleId: 'repository.contract.webpub',
    validate: validateRepositoryWebpubContract
  },
  {
    ruleId: 'repository.contract.secret-exposure',
    validate: validateRepositorySecretExposureContract
  },
  {
    ruleId: 'repository.contract.term-sheet',
    validate: validateRepositoryTermSheetContract
  },
  {
    ruleId: 'repository.contract.time',
    validate: validateRepositoryTimeContract
  },
  {
    ruleId: 'repository.contract.error-envelope',
    validate: validateRepositoryErrorEnvelopeContract
  },
  {
    ruleId: 'repository.contract.i18n',
    validate: validateRepositoryI18nContract
  },
  {
    ruleId: 'repository.contract.feed',
    validate: validateRepositoryFeedContract
  },
  {
    ruleId: 'repository.contract.color',
    validate: validateRepositoryColorContract
  },
  {
    ruleId: 'repository.contract.accessibility',
    validate: validateRepositoryA11yContract
  },
  {
    ruleId: 'repository.contract.performance',
    validate: validateRepositoryPerformanceContract
  },
  {
    ruleId: 'repository.contract.security-headers',
    validate: validateRepositorySecurityHeaderContract
  },
  {
    ruleId: 'repository.contract.assets',
    validate: validateRepositoryAssetContract
  },
  {
    ruleId: 'repository.contract.llms',
    validate: validateRepositoryLlmsContract
  },
  {
    ruleId: 'repository.contract.core',
    validate: validateRepositoryCoreContract
  },
  {
    ruleId: 'repository.contract.app-shell',
    validate: validateRepositoryAppShellContract
  },
  {
    ruleId: 'repository.contract.runtime',
    validate: validateRepositoryRuntimeContract
  },
  {
    ruleId: 'repository.contract.api-contracts',
    validate: validateRepositoryApiContractsContract
  },
  {
    ruleId: 'repository.contract.libs',
    validate: validateRepositoryLibsContract
  },
  {
    ruleId: 'repository.contract.localization',
    validate: validateRepositoryLocalizationContract
  },
  {
    ruleId: 'repository.contract.client-sdks',
    validate: validateRepositoryClientSdksContract
  },
  {
    ruleId: 'repository.contract.edge',
    validate: validateRepositoryEdgeContract
  },
  {
    ruleId: 'repository.contract.observability',
    validate: validateRepositoryObservabilityContract
  },
  {
    ruleId: 'repository.contract.infra',
    validate: validateRepositoryInfraContract
  },
  {
    ruleId: 'repository.contract.security',
    validate: validateRepositorySecurityContract
  },
  {
    ruleId: 'repository.contract.token',
    validate: validateRepositoryTokenContracts
  },
  {
    ruleId: 'repository.contract.data-platform',
    validate: validateRepositoryDataPlatformContract
  },
  {
    ruleId: 'repository.contract.growth-lab',
    validate: validateRepositoryGrowthLabContract
  },
  {
    ruleId: 'repository.contract.privacy',
    validate: validateRepositoryPrivacyContract
  },
  {
    ruleId: 'repository.contract.credential-vault',
    validate: validateRepositoryCredentialVaultContract
  },
  {
    ruleId: 'repository.contract.connectors',
    validate: validateRepositoryConnectorsContract
  },
  {
    ruleId: 'repository.contract.money-platform',
    validate: validateRepositoryMoneyPlatformContract
  }
] as const;

async function validateRepositoryContractRegistry(input: {
  readonly repositoryRoot: string | undefined;
  readonly repositoryServiceContract: unknown;
  readonly selection: ValidationRuleSelection | undefined;
}): Promise<readonly Diagnostic[]> {
  const repositoryRoot = input.repositoryRoot;
  if (repositoryRoot === undefined) return [];
  const selected = REPOSITORY_CONTRACT_VALIDATORS.filter((registration) =>
    isValidationRuleSelected(registration.ruleId, input.selection)
  );
  const groups = await runTasksInOrder<readonly Diagnostic[]>(
    selected.map((registration) => () =>
      runValidationRuleAsync(registration.ruleId, () =>
        registration.validate({
          repositoryRoot,
          repositoryServiceContract: input.repositoryServiceContract
        })
      )
    )
  );
  return groups.flat();
}

/**
 * mf:anchor zdp.architecture-linter.validation-pipeline
 * purpose: Locate the full architecture validation pipeline that combines catalog checks, fixture checks, repository root checks, and contract diagnostics.
 * search: validateArchitecture, diagnostics pipeline, rule selection, fixture validation, repository root
 * invariant: Selectors skip unselected validators while schema preflight remains fail-closed and default execution preserves full validation.
 * risk: data_consistency, state
 */
export async function validateArchitecture(
  input: ValidateArchitectureInput
): Promise<ValidationResult> {
  const selection = !('context' in input) && input.scope === 'repository'
    ? applyRepositoryRuleDefaults(input.selection)
    : input.selection;
  if (!('context' in input) && input.scope === 'repository' && input.repositoryRoot === undefined) {
    throw new Error('Repository validation scope requires a repository root.');
  }
  const loadedContext =
    'context' in input
      ? input.context
      : await loadValidationContext({
          architectureRoot: input.architectureRoot,
          repositoryRoot: input.repositoryRoot,
          checkOperationalAssetTimeliness: input.scope !== 'repository' && input.scope !== 'structure'
        });
  return withRepositoryFiles(loadedContext.repositoryFiles, () => validateArchitectureContext(loadedContext, selection));
}

async function validateArchitectureContext(
  loadedContext: ValidationContext,
  selection: ValidationRuleSelection | undefined
): Promise<ValidationResult> {
  const { architectureRoot, repositoryRoot, catalogSchemaPreflight } = loadedContext;
  if (catalogSchemaPreflight.validation.diagnostics.length > 0) {
    return catalogSchemaPreflight.validation;
  }
  const shouldLoadRepositoryContract =
    repositoryRoot !== undefined &&
    validationSelectionUsesInput(selection, 'repository-contract');
  const repositoryServiceContract = shouldLoadRepositoryContract
    ? await loadedContext.getRepositoryServiceContract()
    : null;
  const { catalogs } = loadedContext;
  const preparation = createValidationPreparation(loadedContext, repositoryServiceContract?.value ?? null);

  const catalogRepositoryDiagnostics = runSelectedRule(
    selection,
    'catalog.repositories',
    () => [
      ...validateRepositoriesCatalog(
        catalogs.repositories,
        preparation.repositoryAreaRules,
        preparation.repositoryRoadmapEvidence,
        preparation.repositoryPolicyNoteRules
      ),
      ...validateAiInferenceRepositories(catalogs.repositories, preparation.aiInferencePolicy)
    ]
  );
  const catalogSplitDiagnostics = runSelectedRule(selection, 'catalog.splits', () => [
    ...validateSplitTriggerCatalog(catalogs.splitTriggers, preparation.repositoryIndex),
    ...validateRepositorySplitCandidates(catalogs.repositories)
  ]);
  const catalogDataDiagnostics = runSelectedRule(selection, 'catalog.data', () => [
    ...validateDataClassCatalog(catalogs.dataClasses),
    ...validateDataClassAllowedDatastoreReferences(
      catalogs.dataClasses,
      preparation.datastoreIndex
    )
  ]);
  const catalogEventDiagnosticsPromise = runSelectedRuleAsync(
    selection,
    'catalog.events',
    async () => [
      ...(await validateEventSchemaReferences({
        architectureRoot: architectureRoot,
        value: catalogs.events
      })),
      ...validateEventCatalog(catalogs.events),
      ...validateEventDataClassReferences(catalogs.events, preparation.dataClassIndex),
      ...validateEventPiiFloor(catalogs.events, preparation.dataClassIndex),
      ...validateEventRepositoryReferences(catalogs.events, preparation.repositoryIndex),
      ...validateDataClassDeletionEventReferences(catalogs.dataClasses, preparation.eventIndex)
    ]
  );
  const catalogOperationDiagnostics = runSelectedRule(
    selection,
    'catalog.operations',
    () => [
      ...validateCostBudgetCatalog(catalogs.costBudgets),
      ...validateSloTierCatalog(catalogs.sloTiers, preparation.repositoryIndex, preparation.serviceIndex),
      ...validateOperatingPolicyExtensions(catalogs.costBudgets, catalogs.sloTiers, catalogs.repositories)
    ]
  );
  const catalogProviderDiagnostics = runSelectedRule(
    selection,
    'catalog.providers',
    () =>
      validateExternalProviderCatalog(
        catalogs.externalProviders,
        preparation.providerCatalogWebhookPolicy
      )
  );
  const catalogServiceDiagnostics = runSelectedRule(
    selection,
    'catalog.services',
    () => [
      ...validateServiceRepositoryReferences(catalogs.services, preparation.repositoryIndex),
      ...validateServiceDependencyReferences(catalogs.services, preparation.serviceIndex)
    ]
  );
  const catalogDatastoreDiagnostics = runSelectedRule(
    selection,
    'catalog.datastores',
    () => [
      ...validateDatastoreOwnerReferences(catalogs.datastores, preparation.repositoryIndex),
      ...validateDatastoreDataClassReferences(catalogs.datastores, preparation.dataClassIndex),
      ...validateDataClassDatastoreReciprocity(
        catalogs.dataClasses,
        catalogs.datastores
      ),
      ...validateServiceDatastoreReferences(catalogs.services, preparation.datastoreIndex)
    ]
  );
  const serviceDataAccessDiagnostics = runSelectedRule(
    selection,
    'service.data-access',
    () => [
      ...validateServiceDataCatalogReferences(
        catalogs.services,
        preparation.serviceDataCatalogPolicy,
        preparation.dataClassIndex,
        preparation.datastoreIndex
      ),
      ...validateServiceDataOwnershipContracts(
        catalogs.services,
        preparation.serviceDataOwnershipPolicy
      )
    ]
  );
  const serviceProviderReferenceDiagnostics = runSelectedRule(
    selection,
    'service.provider-references',
    () =>
      validateServiceExternalDependencyReferences(
        catalogs.services,
        preparation.externalProviderIndex
      )
  );
  const serviceChatgptAppsDiagnostics = runSelectedRule(
    selection,
    'service.chatgpt-apps',
    () =>
      validateChatgptAppsSdkGatewayContract({
        repositories: catalogs.repositories,
        services: catalogs.services,
        externalProviders: catalogs.externalProviders
      })
  );
  const serviceProviderDiagnostics = runSelectedRule(
    selection,
    'service.providers',
    () => [
      ...validateServiceProviderContracts(
        catalogs.services,
        preparation.providerContractPolicy
      ),
      ...validateServiceProviderWebhooks(catalogs.services, preparation.providerWebhookPolicy)
    ]
  );
  const serviceAiDiagnostics = runSelectedRule(selection, 'service.ai', () => [
    ...validateAiUserDataContracts(catalogs.services, preparation.aiUserDataPolicy),
    ...validateAiSensitiveDataContracts(catalogs.services, preparation.aiSensitiveDataPolicy)
  ]);
  const serviceDatastoreBoundaryDiagnostics = runSelectedRule(
    selection,
    'service.datastore-boundaries',
    () => [
      ...validateProductLikeDirectSensitiveDatastoreAccess(
        catalogs.services,
        preparation.repositoryIndex,
        preparation.datastoreIndex
      ),
      ...validateLedgerDatastoreDependencyAccess(
        catalogs.services,
        preparation.ledgerDatastoreDependencyPolicy
      ),
      ...validateAiDirectNonOwnedDatastoreAccess(
        catalogs.services,
        preparation.repositoryIndex,
        preparation.datastoreIndex
      ),
      ...validateEdgeRuntimeDirectDatastoreAccess(
        catalogs.services,
        preparation.datastoreIndex
      )
    ]
  );
  const serviceMoneyDiagnostics = runSelectedRule(
    selection,
    'service.money',
    () => [
      ...validateMoneyMovementContracts(catalogs.services, preparation.moneyMovementPolicy),
      ...validatePaymentDataFrontendContracts(
        catalogs.services,
        preparation.paymentDataFrontendPolicy,
        preparation.repositoryIndex
      ),
      ...validateCreditMonetizationContracts(
        catalogs.services,
        preparation.creditMonetizationPolicy
      )
    ]
  );
  const serviceTierDiagnostics = runSelectedRule(
    selection,
    'service.tiers',
    () => [
      ...validateTierOperationalContracts(
        catalogs.services,
        preparation.tierOperationalContractPolicy
      ),
      ...validateTierCriticalControls(catalogs.services, preparation.tierCriticalControlsPolicy),
      ...validateTier3RiskyExperimentContracts(
        catalogs.services,
        preparation.tier3RiskyExperimentPolicy
      )
    ]
  );
  const serviceApiDiagnostics = runSelectedRule(selection, 'service.api', () =>
    validatePublicApiContracts(catalogs.services, preparation.publicApiContractPolicy)
  );
  const serviceTokenDiagnostics = runSelectedRule(
    selection,
    'service.token',
    () =>
      validateTokenRawChainConsumptionContracts(
        catalogs.services,
        preparation.tokenRawChainConsumptionPolicy,
        preparation.repositoryIndex
      )
  );

  const fixtureDiagnosticsPromise = runSelectedRuleAsync(
    selection,
    'fixture.policy',
    () =>
      validateFixtureExpectations({
        architectureRoot: architectureRoot,
        repositoryIndex: preparation.repositoryIndex,
        datastoreIndex: preparation.datastoreIndex,
        dataClassIndex: preparation.dataClassIndex,
        eventIndex: preparation.eventIndex,
        serviceDataCatalogPolicy: preparation.serviceDataCatalogPolicy,
        serviceDataOwnershipPolicy: preparation.serviceDataOwnershipPolicy,
        ledgerDatastoreDependencyPolicy: preparation.ledgerDatastoreDependencyPolicy,
        aiUserDataPolicy: preparation.aiUserDataPolicy,
        aiSensitiveDataPolicy: preparation.aiSensitiveDataPolicy,
        moneyMovementPolicy: preparation.moneyMovementPolicy,
        paymentDataFrontendPolicy: preparation.paymentDataFrontendPolicy,
        creditMonetizationPolicy: preparation.creditMonetizationPolicy,
        providerContractPolicy: preparation.providerContractPolicy,
        providerWebhookPolicy: preparation.providerWebhookPolicy,
        tierOperationalContractPolicy: preparation.tierOperationalContractPolicy,
        tierCriticalControlsPolicy: preparation.tierCriticalControlsPolicy,
        tier3RiskyExperimentPolicy: preparation.tier3RiskyExperimentPolicy,
        publicApiContractPolicy: preparation.publicApiContractPolicy,
        tokenRawChainConsumptionPolicy: preparation.tokenRawChainConsumptionPolicy
      })
  );
  const repositoryServiceFixtureDiagnosticsPromise = runSelectedRuleAsync(
    selection,
    'fixture.repository-service',
    () =>
      validateRepositoryServiceFixtureExpectations({
        architectureRoot: architectureRoot,
        repositoryIndex: preparation.repositoryIndex,
        serviceIndex: preparation.serviceIndex,
        dataClassIndex: preparation.dataClassIndex,
        datastoreIndex: preparation.datastoreIndex,
        eventIndex: preparation.eventIndex,
        externalProviderIndex: preparation.externalProviderIndex
      })
  );
  const serviceSchemaDiagnosticsPromise = runSelectedRuleAsync(
    selection,
    'fixture.service-schema',
    () => validateServiceSchemaFixtures(architectureRoot)
  );
  const supportSourceRegistrationFixtureDiagnosticsPromise = runSelectedRuleAsync(
    selection,
    'fixture.support-sources',
    () =>
      validateSupportSourceRegistrationFixtures({
        architectureRoot: architectureRoot,
        catalog: catalogs.supportSourceAdapters
      })
  );
  const repositoryBaselineDiagnosticsPromise = runSelectedRuleAsync(
    selection,
    'repository.baseline',
    () => validateRepositoryBaselineFiles(repositoryRoot)
  );
  const repositoryMarkdownDiagnosticsPromise = runSelectedRuleAsync(
    selection,
    'repository.markdown',
    () =>
      repositoryRoot === undefined
        ? []
        : validateRepositoryRootMarkdownFiles({
            repositoryRoot,
            repositoryServiceContract: repositoryServiceContract?.value ?? null,
            repositoryIndex: preparation.repositoryIndex
          })
  );
  const repositoryContractDiagnosticsPromise = validateRepositoryContractRegistry({
    repositoryRoot: repositoryRoot,
    repositoryServiceContract: repositoryServiceContract?.value ?? null,
    selection
  });
  const repositoryServiceDiagnosticsPromise = runSelectedRuleAsync(
    selection,
    'repository.service-schema',
    () =>
      repositoryRoot === undefined
        ? []
        : validateRepositoryServiceContract({
            architectureRoot,
            repositoryRoot,
            repositoryServiceContract
          })
  );
  const repositoryServiceReferenceDiagnostics = runSelectedRule(
    selection,
    'repository.service-references',
    () =>
      repositoryServiceContract === null
        ? []
        : [
            ...validateRepositoryServiceContractRepositoryReference(
              repositoryServiceContract.value,
              preparation.repositoryIndex
            ),
            ...validateRepositoryServiceContractServiceCatalogReference(
              repositoryServiceContract.value,
              preparation.serviceIndex
            ),
            ...validateRepositoryServiceContractDataReferences(
              repositoryServiceContract.value,
              preparation.dataClassIndex,
              preparation.datastoreIndex
            ),
            ...validateRepositoryServiceContractProviderReferences(
              repositoryServiceContract.value,
              preparation.externalProviderIndex
            ),
            ...validateRepositoryServiceContractEventReferences(
              repositoryServiceContract.value,
              preparation.eventIndex
            )
          ]
  );
  const repositoryDomainDiagnostics = runSelectedRule(
    selection,
    'repository.domain',
    () =>
      repositoryServiceContract === null
        ? []
        : validateRepositoryServiceDomainContract(repositoryServiceContract.value)
  );
  const repositoryAutomationDiagnosticsPromise = runSelectedRuleAsync(
    selection,
    'repository.automation',
    () =>
      repositoryServiceContract === null
        ? []
        : validateRepositoryAutomationContract({
            repositoryRoot,
            repositoryServiceContract: repositoryServiceContract.value,
            repositoryIndex: preparation.repositoryIndex
          })
  );

  const [
    catalogEventDiagnostics,
    fixtureDiagnostics,
    repositoryServiceFixtureDiagnostics,
    serviceSchemaDiagnostics,
    supportSourceRegistrationFixtureDiagnostics,
    repositoryBaselineDiagnostics,
    repositoryMarkdownDiagnostics,
    repositoryContractDiagnostics,
    repositoryServiceDiagnostics,
    repositoryAutomationDiagnostics
  ] = await runTasksInOrder<readonly Diagnostic[]>([
    () => catalogEventDiagnosticsPromise,
    () => fixtureDiagnosticsPromise,
    () => repositoryServiceFixtureDiagnosticsPromise,
    () => serviceSchemaDiagnosticsPromise,
    () => supportSourceRegistrationFixtureDiagnosticsPromise,
    () => repositoryBaselineDiagnosticsPromise,
    () => repositoryMarkdownDiagnosticsPromise,
    () => repositoryContractDiagnosticsPromise,
    () => repositoryServiceDiagnosticsPromise,
    () => repositoryAutomationDiagnosticsPromise
  ]);

  const repositoryServiceDataAccessDiagnostics = mapRepositoryServiceDiagnostics(
    repositoryServiceContract,
    runSelectedRule(selection, 'repository.service-data-access', () =>
      preparation.repositoryServiceContractCatalog === null
        ? []
        : [
            ...validateProductLikeDirectSensitiveDatastoreAccess(
              preparation.repositoryServiceContractCatalog,
              preparation.repositoryIndex,
              preparation.datastoreIndex
            ),
            ...validateLedgerDatastoreDependencyAccess(
              preparation.repositoryServiceContractCatalog,
              preparation.ledgerDatastoreDependencyPolicy
            ),
            ...validateAiDirectNonOwnedDatastoreAccess(
              preparation.repositoryServiceContractCatalog,
              preparation.repositoryIndex,
              preparation.datastoreIndex
            ),
            ...validateEdgeRuntimeDirectDatastoreAccess(
              preparation.repositoryServiceContractCatalog,
              preparation.datastoreIndex
            )
          ]
    )
  );
  const repositoryServiceProviderDiagnostics = mapRepositoryServiceDiagnostics(
    repositoryServiceContract,
    runSelectedRule(selection, 'repository.service-providers', () =>
      preparation.repositoryServiceContractCatalog === null
        ? []
        : [
            ...validateServiceProviderContracts(
              preparation.repositoryServiceContractCatalog,
              preparation.providerContractPolicy
            ),
            ...validateServiceProviderWebhooks(
              preparation.repositoryServiceContractCatalog,
              preparation.providerWebhookPolicy
            )
          ]
    )
  );
  const repositoryServiceAiDiagnostics = mapRepositoryServiceDiagnostics(
    repositoryServiceContract,
    runSelectedRule(selection, 'repository.service-ai', () =>
      preparation.repositoryServiceContractCatalog === null
        ? []
        : [
            ...validateAiUserDataContracts(
              preparation.repositoryServiceContractCatalog,
              preparation.aiUserDataPolicy
            ),
            ...validateAiSensitiveDataContracts(
              preparation.repositoryServiceContractCatalog,
              preparation.aiSensitiveDataPolicy
            )
          ]
    )
  );
  const repositoryServiceMoneyDiagnostics = mapRepositoryServiceDiagnostics(
    repositoryServiceContract,
    runSelectedRule(selection, 'repository.service-money', () =>
      preparation.repositoryServiceContractCatalog === null
        ? []
        : [
            ...validateMoneyMovementContracts(
              preparation.repositoryServiceContractCatalog,
              preparation.moneyMovementPolicy
            ),
            ...validatePaymentDataFrontendContracts(
              preparation.repositoryServiceContractCatalog,
              preparation.paymentDataFrontendPolicy,
              preparation.repositoryIndex
            ),
            ...validateCreditMonetizationContracts(
              preparation.repositoryServiceContractCatalog,
              preparation.creditMonetizationPolicy
            )
          ]
    )
  );
  const repositoryServiceTierDiagnostics = mapRepositoryServiceDiagnostics(
    repositoryServiceContract,
    runSelectedRule(selection, 'repository.service-tiers', () =>
      preparation.repositoryServiceContractCatalog === null
        ? []
        : [
            ...validateTierOperationalContracts(
              preparation.repositoryServiceContractCatalog,
              preparation.tierOperationalContractPolicy
            ),
            ...validateTierCriticalControls(
              preparation.repositoryServiceContractCatalog,
              preparation.tierCriticalControlsPolicy
            ),
            ...validateTier3RiskyExperimentContracts(
              preparation.repositoryServiceContractCatalog,
              preparation.tier3RiskyExperimentPolicy
            )
          ]
    )
  );
  const repositoryServiceApiDiagnostics = mapRepositoryServiceDiagnostics(
    repositoryServiceContract,
    runSelectedRule(selection, 'repository.service-api', () =>
      preparation.repositoryServiceContractCatalog === null
        ? []
        : validatePublicApiContracts(
            preparation.repositoryServiceContractCatalog,
            preparation.publicApiContractPolicy
          )
    )
  );
  const repositoryServiceTokenDiagnostics = mapRepositoryServiceDiagnostics(
    repositoryServiceContract,
    runSelectedRule(selection, 'repository.service-token', () =>
      preparation.repositoryServiceContractCatalog === null
        ? []
        : validateTokenRawChainConsumptionContracts(
            preparation.repositoryServiceContractCatalog,
            preparation.tokenRawChainConsumptionPolicy,
            preparation.repositoryIndex
          )
    )
  );

  return {
    diagnostics: filterDiagnosticsForSelection(
      [
        ...catalogRepositoryDiagnostics,
        ...catalogSplitDiagnostics,
        ...catalogDataDiagnostics,
        ...catalogEventDiagnostics,
        ...catalogOperationDiagnostics,
        ...catalogProviderDiagnostics,
        ...catalogServiceDiagnostics,
        ...catalogDatastoreDiagnostics,
        ...serviceDataAccessDiagnostics,
        ...serviceProviderReferenceDiagnostics,
        ...serviceChatgptAppsDiagnostics,
        ...serviceProviderDiagnostics,
        ...serviceAiDiagnostics,
        ...serviceDatastoreBoundaryDiagnostics,
        ...serviceMoneyDiagnostics,
        ...serviceTierDiagnostics,
        ...serviceApiDiagnostics,
        ...serviceTokenDiagnostics,
        ...fixtureDiagnostics,
        ...repositoryServiceFixtureDiagnostics,
        ...serviceSchemaDiagnostics,
        ...supportSourceRegistrationFixtureDiagnostics,
        ...repositoryBaselineDiagnostics,
        ...repositoryMarkdownDiagnostics,
        ...repositoryContractDiagnostics,
        ...repositoryServiceDiagnostics,
        ...repositoryServiceReferenceDiagnostics,
        ...repositoryDomainDiagnostics,
        ...repositoryAutomationDiagnostics,
        ...repositoryServiceDataAccessDiagnostics,
        ...repositoryServiceProviderDiagnostics,
        ...repositoryServiceAiDiagnostics,
        ...repositoryServiceMoneyDiagnostics,
        ...repositoryServiceTierDiagnostics,
        ...repositoryServiceApiDiagnostics,
        ...repositoryServiceTokenDiagnostics
      ],
      selection
    )
  };
}

function runSelectedRule(
  selection: ValidationRuleSelection | undefined,
  ruleId: ValidationRuleId,
  validate: () => readonly Diagnostic[]
): readonly Diagnostic[] {
  return isValidationRuleSelected(ruleId, selection) ? runValidationRule(ruleId, validate) : [];
}

async function runSelectedRuleAsync(
  selection: ValidationRuleSelection | undefined,
  ruleId: ValidationRuleId,
  validate: () => readonly Diagnostic[] | Promise<readonly Diagnostic[]>
): Promise<readonly Diagnostic[]> {
  return isValidationRuleSelected(ruleId, selection) ? await runValidationRuleAsync(ruleId, validate) : [];
}

function mapRepositoryServiceDiagnostics(
  repositoryServiceContract: unknown,
  diagnostics: readonly Diagnostic[]
): readonly Diagnostic[] {
  return repositoryServiceContract === null
    ? []
    : mapServiceCatalogDiagnosticsToRepositoryServiceContract(diagnostics);
}
