let currentWorkflowStep: () => {workflowKey:string;stepKey:string} | undefined = () => undefined;
export function configureHistoryStepResolver(resolver: typeof currentWorkflowStep): void { currentWorkflowStep = resolver; }

interface HistoryAuditInput {
  previousVersion: number;
  data: Record<string, unknown>;
  fallbackFuncName: string;
  operation?: 'INSERT' | 'UPDATE' | 'DELETE';
}

interface HistoryAuditResult {
  funcName: string;
  operation: 'INSERT' | 'UPDATE' | 'DELETE';
}

export function historyAuditFields(
  input: HistoryAuditInput,
): HistoryAuditResult {
  const step = currentWorkflowStep();
  const funcName =
    step != null
      ? `${step.workflowKey}/${step.stepKey}`
      : input.fallbackFuncName;

  let operation = input.operation;
  if (operation == null) {
    if (input.previousVersion === 0) {
      operation = 'INSERT';
    } else if (input.data.deletedAt != null) {
      operation = 'DELETE';
    } else {
      operation = 'UPDATE';
    }
  }

  return { funcName, operation };
}
