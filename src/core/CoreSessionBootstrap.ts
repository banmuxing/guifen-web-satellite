import type { CoreApiClient, CoreBackendCapabilities, CoreDevice } from "./CoreApiClient";

export interface CoreSessionSnapshot {
  readonly device: CoreDevice;
  readonly capabilities: CoreBackendCapabilities;
}

type CoreSessionApi = Pick<CoreApiClient, "getMe" | "getCapabilities">;

/**
 * Authenticate the browser before asking for authenticated capability data.
 * A 401 from /me is the normal unpaired state and must not trigger more API calls.
 */
export async function loadCoreSession(api: CoreSessionApi): Promise<CoreSessionSnapshot> {
  const me = await api.getMe();
  const capabilities = await api.getCapabilities();

  return {
    device: me.device,
    capabilities,
  };
}

/**
 * Use the HTTP status as the contract, rather than instanceof, so an
 * equivalent API error remains recognizable across duplicated module realms.
 */
export function isCoreUnauthorized(error: unknown): boolean {
  return typeof error === "object" &&
    error !== null &&
    "status" in error &&
    error.status === 401;
}
