import {
  LocalStorageTokenStore,
  Manifest,
  Satellite,
} from "@nestor-home/satellite";
import type {
  BackendAdapter,
  BackendAdapterCallbacks,
} from "../../core/BackendAdapter";
import { NestorTextTurnBuffer } from "./NestorTextTurnBuffer.ts";

/**
 * Nestor currently exposes text input rather than a typed wake-event API.
 * Keep this protocol translation inside the Nestor adapter so the terminal
 * remains independent from Nestor's SDK and message transport.
 */
const WAKE_WITHOUT_COMMAND_EVENT = [
  "【终端事件：用户只说了唤醒词】",
  "用户刚刚说了“桂芬儿”，本轮没有附带具体指令。",
  "请你以桂芬儿的身份，根据当前对话上下文，自行决定是否回应；如果回应，只用一句简短、自然、亲切的中文表示你已注意到用户并等待他继续说话。",
  "不要固定使用某一句话，不要回答未提出的问题，也不要解释这条终端事件。",
].join("\n");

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
  private readonly textTurnBuffer: NestorTextTurnBuffer;

  constructor(private readonly options: NestorAdapterOptions) {
    this.textTurnBuffer = new NestorTextTurnBuffer((text) => {
      this.options.callbacks.onMessage(text);
    });
  }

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
        ),
        tokens: tokenStore,
        text: {
          display: (text, final) => {
            this.textTurnBuffer.push(text, final);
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
            if (!connected) this.textTurnBuffer.reset();
            callbacks.onConnectionChange(connected);

            if (connected) {
              callbacks.onPaired(true);
            }
          },
        },
      });

      void this.satellite.run(signal).catch((error: unknown) => {
        if (signal.aborted) {
          return;
        }

        this.textTurnBuffer.reset();
        callbacks.onError(error);
      });
    } catch (error) {
      this.textTurnBuffer.reset();
      this.options.callbacks.onError(error);
    }
  }

  sendText(text: string): boolean {
    if (!this.satellite) {
      return false;
    }

    return this.satellite.sendText(text);
  }

  notifyWakeWithoutCommand(): boolean {
    if (!this.satellite) {
      return false;
    }

    return this.satellite.sendText(WAKE_WITHOUT_COMMAND_EVENT);
  }
}
