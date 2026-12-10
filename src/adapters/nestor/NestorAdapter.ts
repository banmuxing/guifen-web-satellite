import {
  IDENTIFY,
  LocalStorageTokenStore,
  Manifest,
  Satellite,
} from "@nestor-home/satellite";
import type {
  BackendAdapter,
  BackendAdapterCallbacks,
} from "../../core/BackendAdapter";

export interface NestorAdapterOptions {
  core: string;
  room: string;
  deviceId: string;
  callbacks: BackendAdapterCallbacks;
}

/**
 * Nestor 是当前可替换的后台连接适配器。
 * SDK 的导入、初始化和事件映射全部限制在本文件内。
 */
export class NestorAdapter implements BackendAdapter {
  private satellite: Satellite | null = null;
  private started = false;

  constructor(private readonly options: NestorAdapterOptions) {}

  connect(signal: AbortSignal): void {
    if (this.started || signal.aborted) {
      return;
    }

    this.started = true;

    try {
      const { core, room, deviceId, callbacks } = this.options;
      const tokenStore = new LocalStorageTokenStore();
      const savedToken = tokenStore.load(core, deviceId);

      callbacks.onPaired(savedToken !== null);
      callbacks.onPairingCode(
        null,
        savedToken !== null ? "已恢复配对凭据，正在连接 Nestor……" : "正在等待配对……",
      );

      this.satellite = new Satellite({
        core,
        manifest: Manifest.of(
          {
            id: deviceId,
            model: "browser",
            room,
          },
          IDENTIFY,
        ),
        tokens: tokenStore,
        text: {
          display: (text, final) => {
            if (final) {
              callbacks.onMessage(text);
            }
          },
          input: true,
        },
        pairing: {
          display: (code, message) => {
            callbacks.onPairingCode(code, message);

            if (code === null) {
              callbacks.onPaired(true);
            } else {
              callbacks.onPaired(false);
              callbacks.onConnectionChange(false);
            }
          },
        },
        body: {
          connected: (connected) => {
            callbacks.onConnectionChange(connected);

            if (connected) {
              callbacks.onPaired(true);
            }
          },
          behavior: (behavior) => callbacks.onBehavior?.(behavior),
          identify: () => callbacks.onIdentify?.(),
        },
      });

      void this.satellite.run(signal).catch((error: unknown) => {
        if (signal.aborted) {
          return;
        }

        callbacks.onError(error);
      });
    } catch (error) {
      this.options.callbacks.onError(error);
    }
  }

  sendText(text: string): boolean {
    if (!this.satellite) {
      return false;
    }

    return this.satellite.sendText(text);
  }
}
