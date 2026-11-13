/**
 * Default backend for an application whose owning backend has not implemented
 * and approved "ATP MCP Application Adapter API v1". Performs no I/O, holds no
 * configuration and answers every method with BLOCKED_INTEGRATION.
 */
import { AtpError } from "../../core/errors.ts";
import { APPLICATIONS } from "../../core/types.ts";
import type { ApplicationBackend } from "../../core/ports.ts";
import type { Application, JobObservation, PreflightObservation, SessionBinding } from "../../core/types.ts";

export function createBlockedBackend(application: Application): ApplicationBackend {
  if (!APPLICATIONS.some((a) => a === application)) {
    throw new AtpError("BLOCKED_INTEGRATION", "UNKNOWN_APPLICATION_BACKEND");
  }
  const reason = `${application.toUpperCase()}_BACKEND_CONTRACT_NOT_CONFIGURED`;
  const blocked = (): AtpError => new AtpError("BLOCKED_INTEGRATION", reason, { retrySafe: false });

  const backend: ApplicationBackend = {
    application,
    available: false,
    async resolveSession(): Promise<SessionBinding> {
      throw blocked();
    },
    async getExecutionAttempt(): Promise<JobObservation> {
      throw blocked();
    },
    async simulateAuthorizedAction(): Promise<PreflightObservation> {
      throw blocked();
    },
    async requestAuthorizedExecution(): Promise<JobObservation> {
      throw blocked();
    },
    async getExecutionResult(): Promise<JobObservation> {
      throw blocked();
    },
  };
  return Object.freeze(backend);
}
