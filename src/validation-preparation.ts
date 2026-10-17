import { buildAiSensitiveDataPolicy, buildAiUserDataPolicy } from './ai-contract-rules.ts';
import { buildAiInferencePolicy } from './ai-inference-rules.ts';
import { buildPublicApiContractPolicy } from './api-rules.ts';
import { buildLedgerDatastoreDependencyPolicy } from './data-access-rules.ts';
import { buildServiceDataCatalogPolicy, buildServiceDataOwnershipPolicy } from './data-class-rules.ts';
import { lazyValues } from './lazy-values.ts';
import { buildCreditMonetizationPolicy, buildMoneyMovementPolicy, buildPaymentDataFrontendPolicy } from './money-rules.ts';
import { buildProviderCatalogWebhookPolicy, buildProviderContractPolicy, buildProviderWebhookPolicy } from './provider-rules.ts';
import { buildRepositoryAreaRules, buildRepositoryPolicyNoteRules } from './repository-rules.ts';
import { buildRepositoryServiceContractCatalog } from './rules/index.ts';
import { buildTierCriticalControlsPolicy, buildTierOperationalContractPolicy, buildTier3RiskyExperimentPolicy } from './tier-rules.ts';
import { buildTokenRawChainConsumptionPolicy } from './token-service-rules.ts';
import type { ValidationContext } from './validation-context.ts';

/** Access these values only inside selected rule callbacks, including their dependencies. */
export function createValidationPreparation(context: ValidationContext, repositoryServiceContract: unknown) {
  const { catalogs } = context;
  const indexes = context.getIndexes();
  return lazyValues({
    repositoryIndex: () => indexes.repositories,
    datastoreIndex: () => indexes.datastores,
    dataClassIndex: () => indexes.dataClasses,
    eventIndex: () => indexes.events,
    serviceIndex: () => indexes.services,
    externalProviderIndex: () => indexes.externalProviders,
    repositoryAreaRules: () => buildRepositoryAreaRules(catalogs.repositoryRules),
    repositoryPolicyNoteRules: () => buildRepositoryPolicyNoteRules(catalogs.repositoryRules),
    repositoryRoadmapEvidence: () => ({ text: catalogs.repositoryRoadmapText ?? '' }),
    moneyMovementPolicy: () => buildMoneyMovementPolicy(catalogs.moneyRules),
    paymentDataFrontendPolicy: () => buildPaymentDataFrontendPolicy(catalogs.moneyRules),
    creditMonetizationPolicy: () => buildCreditMonetizationPolicy(catalogs.moneyRules),
    providerContractPolicy: () => buildProviderContractPolicy(catalogs.providerRules),
    providerWebhookPolicy: () => buildProviderWebhookPolicy(catalogs.providerRules),
    providerCatalogWebhookPolicy: () => buildProviderCatalogWebhookPolicy(catalogs.providerRules),
    serviceDataCatalogPolicy: () => buildServiceDataCatalogPolicy(catalogs.dataAccessRules),
    serviceDataOwnershipPolicy: () => buildServiceDataOwnershipPolicy(catalogs.dataAccessRules),
    ledgerDatastoreDependencyPolicy: () => buildLedgerDatastoreDependencyPolicy(catalogs.dataAccessRules),
    aiUserDataPolicy: () => buildAiUserDataPolicy(catalogs.aiDataAccessRules),
    aiSensitiveDataPolicy: () => buildAiSensitiveDataPolicy(catalogs.aiDataAccessRules),
    aiInferencePolicy: () => buildAiInferencePolicy(catalogs.aiInferenceRules),
    tierOperationalContractPolicy: () => buildTierOperationalContractPolicy(catalogs.tierRules),
    tierCriticalControlsPolicy: () => buildTierCriticalControlsPolicy(catalogs.tierRules),
    tier3RiskyExperimentPolicy: () => buildTier3RiskyExperimentPolicy(catalogs.tierRules),
    publicApiContractPolicy: () => buildPublicApiContractPolicy(catalogs.apiRules ?? catalogs.tierRules),
    tokenRawChainConsumptionPolicy: () => buildTokenRawChainConsumptionPolicy(catalogs.tokenRules, indexes.datastores),
    repositoryServiceContractCatalog: () => repositoryServiceContract === null
      ? null : buildRepositoryServiceContractCatalog(repositoryServiceContract)
  });
}
