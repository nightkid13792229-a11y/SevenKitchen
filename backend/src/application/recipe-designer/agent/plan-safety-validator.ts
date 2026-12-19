import type {
  FediafAssessmentTarget,
  FediafDogScenarioCode,
} from '../../../domain/recipe-designer/types';
import {
  ClinicalPlanValidationError,
  validatePlanConstraintsAgainstFediaf as validateCore,
  type PlanSafetyWarning,
} from '../clinical-plan/plan-safety-validator';
import type { AgentPlanConstraint } from '../clinical-plan/clinical-plan.types';
import { AgentToolError } from './agent-types';

export { ClinicalPlanValidationError, type PlanSafetyWarning };

export function validatePlanConstraintsAgainstFediaf(input: {
  constraints: AgentPlanConstraint[];
  baseTargets: FediafAssessmentTarget[];
  flow: 'ORDER' | 'CATALOG';
  scenario?: FediafDogScenarioCode;
}): { warnings: PlanSafetyWarning[] } {
  try {
    return validateCore(input);
  } catch (error) {
    if (error instanceof ClinicalPlanValidationError) {
      throw new AgentToolError('INVALID_ARGUMENT', error.message);
    }
    throw error;
  }
}
