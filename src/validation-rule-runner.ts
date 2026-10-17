import type { Diagnostic } from './diagnostics.ts';
import { createCliErrorReport } from './cli-error-report.ts';
import type { ValidationRuleId } from './rule-registry.ts';

export const VALIDATOR_FAILURE_RULE_ID = 'ZDP-VALIDATOR-001';

/** Keep independent rules observable when one validator cannot complete. */
export function runValidationRule(
  ruleId: ValidationRuleId,
  validate: () => readonly Diagnostic[]
): readonly Diagnostic[] {
  try {
    return validate();
  } catch (error) {
    return [validatorFailure(ruleId, error)];
  }
}

export async function runValidationRuleAsync(
  ruleId: ValidationRuleId,
  validate: () => readonly Diagnostic[] | Promise<readonly Diagnostic[]>
): Promise<readonly Diagnostic[]> {
  try {
    return await validate();
  } catch (error) {
    return [validatorFailure(ruleId, error)];
  }
}

function validatorFailure(ruleId: ValidationRuleId, error: unknown): Diagnostic {
  return {
    ruleId: VALIDATOR_FAILURE_RULE_ID,
    severity: 'error',
    file: '<validation>',
    path: ruleId,
    message: `Validation rule \`${ruleId}\` could not complete: ${createCliErrorReport(error).error.message}`
  };
}
