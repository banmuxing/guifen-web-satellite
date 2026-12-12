import type { WakeWordProvider, WakeWordProviderCallbacks } from "../../../core/AudioDetectionProviders.ts";
import { WakeWordService } from "../../../services/wake-word/WakeWordService.ts";

/** Browser's default KWS provider. The terminal depends only on the provider contract. */
export function createBrowserWakeWordProvider(
  callbacks: WakeWordProviderCallbacks,
): WakeWordProvider {
  return new WakeWordService({
    onStateChange: callbacks.onStateChange,
    onWake: () => callbacks.onWake?.(),
    onError: callbacks.onError,
  });
}
