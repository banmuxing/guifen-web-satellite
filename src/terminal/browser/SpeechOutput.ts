import type { TTSProvider } from "../../services/tts/TTSProvider";
import type { TerminalSpeechCallbacks } from "../../core/TerminalCapabilities";

export type SpeechOutputCallbacks = TerminalSpeechCallbacks;

/** 浏览器音频输出与播报队列。支持取消合成请求、停止当前播放和清空后续队列。 */
export class SpeechOutput {
  private audioContext: AudioContext | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private finishCurrentPlayback: (() => void) | null = null;
  private synthesisController: AbortController | null = null;
  private operationId = 0;
  private enableOperationId = 0;
  private readonly queue: string[] = [];
  private processing = false;
  private enabled = false;
  private playbackActive = false;
  private disposed = false;
  private disposePromise: Promise<void> | null = null;
  private readonly provider: TTSProvider;
  private readonly callbacks: SpeechOutputCallbacks;

  constructor(provider: TTSProvider, callbacks: SpeechOutputCallbacks) {
    this.provider = provider;
    this.callbacks = callbacks;
  }

  /** True while the output queue is being processed, including synthesis waits. */
  get isSpeaking(): boolean {
    return this.processing || this.queue.length > 0;
  }

  /** True only while a decoded audio source is actively playing. */
  get isPlaybackActive(): boolean {
    return this.playbackActive;
  }

  async enable(): Promise<void> {
    if (this.disposed) return;
    const enableOperationId = ++this.enableOperationId;

    try {
      if (!this.audioContext) {
        this.audioContext = new AudioContext();
      }

      const context = this.audioContext;
      await context.resume();

      // resume() 是异步操作；等待期间可能已经关闭语音或销毁终端。
      // 过期的开启请求不得重新启用输出，也不得操作已替换的 AudioContext。
      if (
        enableOperationId !== this.enableOperationId
        || this.audioContext !== context
      ) {
        return;
      }

      if (context.state !== "running") {
        throw new Error("浏览器音频环境尚未启动");
      }

      this.enabled = true;
      this.callbacks.onEnabled(true);
      this.callbacks.onStatus("语音已开启，桂芬儿可以说话了");
      void this.processQueue();
    } catch (error) {
      if (enableOperationId !== this.enableOperationId) return;
      console.error("开启语音失败：", error);
      this.callbacks.onStatus("无法开启语音，请检查浏览器权限");
    }
  }

  disable(): void {
    this.enableOperationId += 1;
    this.enabled = false;
    this.queue.length = 0;
    this.cancelCurrentSpeech();
    this.setPlaybackActive(false);
    this.callbacks.onEnabled(false);
    this.callbacks.onSpeaking(false);
    this.callbacks.onStatus("语音已关闭");
  }

  toggle(): void {
    if (this.disposed) return;
    if (this.enabled) {
      this.disable();
    } else {
      void this.enable();
    }
  }

  speak(text: string): void {
    if (this.disposed) return;
    const normalized = text.trim();

    if (!this.enabled || !normalized) {
      return;
    }

    this.queue.push(normalized);
    void this.processQueue();
  }

  /** 用户唤醒桂芬儿时调用：取消网络合成、停止当前音频并丢弃待播队列。 */
  interrupt(): void {
    if (this.disposed) return;
    this.queue.length = 0;
    this.cancelCurrentSpeech();
    this.setPlaybackActive(false);
    this.callbacks.onSpeaking(false);
    this.callbacks.onStatus("检测到唤醒词，已停止桂芬儿播报，请说出指令");
  }

  dispose(): Promise<void> {
    if (this.disposePromise) return this.disposePromise;

    this.disposed = true;
    this.disable();
    const context = this.audioContext;

    this.disposePromise = (async () => {
      try {
        if (context) await context.close();
      } finally {
        if (this.audioContext === context) {
          this.audioContext = null;
        }
      }
    })();

    return this.disposePromise;
  }

  private setPlaybackActive(active: boolean): void {
    if (this.playbackActive === active) return;
    this.playbackActive = active;
    this.callbacks.onPlayback?.(active);
  }

  private cancelCurrentSpeech(): void {
    this.operationId += 1;
    this.synthesisController?.abort();
    this.synthesisController = null;

    const finishPlayback = this.finishCurrentPlayback;
    this.finishCurrentPlayback = null;

    const source = this.currentSource;
    this.currentSource = null;
    if (source) {
      try {
        source.stop();
      } catch {
        // 音频可能已经播放结束。
      }
    }

    // 不依赖浏览器是否及时派发 ended 事件；取消必须立即释放队列等待。
    finishPlayback?.();
  }

  private async processQueue(): Promise<void> {
    if (this.processing || !this.enabled || !this.audioContext) {
      return;
    }

    this.processing = true;

    try {
      while (this.queue.length > 0 && this.enabled) {
        const text = this.queue.shift();
        if (!text) continue;

        const operationId = this.operationId;
        const controller = new AbortController();
        this.synthesisController = controller;
        this.callbacks.onSpeaking(true);
        this.callbacks.onStatus("桂芬儿正在准备语音……");

        try {
          const audioData = await this.provider.synthesize(text, controller.signal);

          if (
            operationId !== this.operationId
            || controller.signal.aborted
            || !this.enabled
            || !this.audioContext
          ) {
            continue;
          }

          if (this.audioContext.state !== "running") {
            await this.audioContext.resume();
          }

          // resume() 会让出执行权；等待期间可能已经发生唤醒打断或语音关闭。
          // 必须在创建播放节点前再次确认本次播报仍然有效。
          if (
            operationId !== this.operationId
            || controller.signal.aborted
            || !this.enabled
            || !this.audioContext
            || this.audioContext.state !== "running"
          ) {
            continue;
          }

          const audioBuffer = await this.audioContext.decodeAudioData(audioData);

          if (
            operationId !== this.operationId
            || controller.signal.aborted
            || !this.enabled
            || !this.audioContext
          ) {
            continue;
          }

          await new Promise<void>((resolve, reject) => {
            const context = this.audioContext;
            if (!context) {
              reject(new Error("音频环境不存在"));
              return;
            }

            const source = context.createBufferSource();
            source.buffer = audioBuffer;
            source.connect(context.destination);
            this.currentSource = source;

            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              if (this.finishCurrentPlayback === finish) {
                this.finishCurrentPlayback = null;
              }
              resolve();
            };
            this.finishCurrentPlayback = finish;

            source.onended = () => {
              if (this.currentSource === source) {
                this.currentSource = null;
                this.setPlaybackActive(false);
              }
              // 迟到的旧 ended 事件只能结束自己的等待，不能修改新音频状态。
              finish();
            };

            try {
              source.start(0);
              this.setPlaybackActive(true);
              this.callbacks.onStatus("桂芬儿正在播报……");
            } catch (error) {
              if (this.currentSource === source) this.currentSource = null;
              if (this.finishCurrentPlayback === finish) {
                this.finishCurrentPlayback = null;
              }
              reject(error);
            }
          });
        } catch (error) {
          const wasCancelled = controller.signal.aborted || operationId !== this.operationId;
          if (!wasCancelled) {
            console.error("语音播放失败：", error);
            this.callbacks.onStatus("语音合成或播放失败，请检查当前 TTS 服务");
          }
        } finally {
          if (this.synthesisController === controller) {
            this.synthesisController = null;
          }
        }
      }
    } finally {
      this.processing = false;

      // dispose() 已经通过 disable() 发布最终状态；销毁后的异步队列
      // 收尾不得再次触碰 UI/终端回调，也不得重新启动队列。
      if (!this.disposed) {
        this.setPlaybackActive(false);
        this.callbacks.onSpeaking(false);

        if (this.enabled && this.queue.length === 0) {
          this.callbacks.onStatus("语音已开启，等待桂芬儿回复");
        }

        if (this.enabled && this.queue.length > 0) {
          void this.processQueue();
        }
      }
    }
  }
}
