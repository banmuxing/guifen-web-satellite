import type { TTSProvider } from "../../services/tts/TTSProvider";
import type { ObservableSpeechOutputCapability, SpeechOutputState, TerminalSpeechCallbacks } from "../../core/TerminalCapabilities";
import type { CapabilityEvent, CapabilityFault, CapabilitySnapshot } from "../../core/CapabilityState.ts";

export type SpeechOutputCallbacks = TerminalSpeechCallbacks;

/** 浏览器音频输出与播报队列。支持取消合成请求、停止当前播放和清空后续队列。 */
export class SpeechOutput implements ObservableSpeechOutputCapability {
  private audioContext: AudioContext | null = null;
  private currentSource: AudioBufferSourceNode | null = null;
  private currentGainNode: GainNode | null = null;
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
  private fault: CapabilityFault | null = null;
  private readonly eventListeners = new Set<(event: CapabilityEvent<SpeechOutputState>) => void>();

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

  /** Smoothly lower the currently playing utterance without stopping its source. */
  duckPlayback(targetGain = 0.25, rampMs = 100): boolean {
    return this.setPlaybackGain(targetGain, rampMs);
  }

  /** Restore the currently playing utterance to its normal volume. */
  restorePlayback(rampMs = 120): boolean {
    return this.setPlaybackGain(1, rampMs);
  }

  /** A snapshot keeps synthesis activity distinct from actual audio playback. */
  getSnapshot(): CapabilitySnapshot<SpeechOutputState> {
    return {
      state: { enabled: this.enabled, speaking: this.isSpeaking, playbackActive: this.playbackActive },
      fault: this.fault,
    };
  }

  subscribeEvents(listener: (event: CapabilityEvent<SpeechOutputState>) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  private emitStateChange(previousState: SpeechOutputState): void {
    const currentState = this.getSnapshot().state;
    if (previousState.enabled === currentState.enabled
      && previousState.speaking === currentState.speaking
      && previousState.playbackActive === currentState.playbackActive) return;
    const event: CapabilityEvent<SpeechOutputState> = { type: "state-changed", previousState, currentState };
    for (const listener of this.eventListeners) listener(event);
  }

  private setFault(fault: CapabilityFault | null): void {
    const previous = this.fault;
    if (previous === fault || (previous && fault
      && previous.code === fault.code && previous.message === fault.message
      && previous.recoverable === fault.recoverable)) return;
    this.fault = fault;
    const event: CapabilityEvent<SpeechOutputState> = fault
      ? { type: "fault-raised", currentState: this.getSnapshot().state, fault }
      : { type: "fault-cleared", currentState: this.getSnapshot().state };
    for (const listener of this.eventListeners) listener(event);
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

      const previousState = this.getSnapshot().state;
      this.enabled = true;
      this.emitStateChange(previousState);
      this.setFault(null);
      this.callbacks.onEnabled(true);
      this.callbacks.onStatus("语音已开启，桂芬儿可以说话了");
      void this.processQueue();
    } catch (error) {
      if (enableOperationId !== this.enableOperationId) return;
      console.error("开启语音失败：", error);
      this.setFault({ code: "tts.enable-failed", message: error instanceof Error ? error.message : "无法开启语音", recoverable: true });
      this.callbacks.onStatus("无法开启语音，请检查浏览器权限");
    }
  }

  disable(): void {
    this.enableOperationId += 1;
    const previousState = this.getSnapshot().state;
    this.enabled = false;
    this.emitStateChange(previousState);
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

    const previousState = this.getSnapshot().state;
    this.queue.push(normalized);
    this.emitStateChange(previousState);
    void this.processQueue();
  }

  /** 用户唤醒桂芬儿时调用：取消网络合成、停止当前音频并丢弃待播队列。 */
  interrupt(): void {
    if (this.disposed) return;
    const previousState = this.getSnapshot().state;
    this.queue.length = 0;
    this.cancelCurrentSpeech();
    this.setPlaybackActive(false);
    this.emitStateChange(previousState);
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
        this.eventListeners.clear();
      }
    })();

    return this.disposePromise;
  }

  private setPlaybackGain(targetGain: number, rampMs: number): boolean {
    const context = this.audioContext;
    const gainNode = this.currentGainNode;
    if (this.disposed || !this.playbackActive || !context || context.state !== "running" || !gainNode) {
      return false;
    }

    const gain = Number.isFinite(targetGain) ? Math.min(1, Math.max(0, targetGain)) : 1;
    const durationMs = Number.isFinite(rampMs) ? Math.max(0, rampMs) : 100;
    const parameter = gainNode.gain;
    const now = context.currentTime;

    parameter.cancelScheduledValues(now);
    parameter.setValueAtTime(parameter.value, now);
    if (durationMs === 0) {
      parameter.setValueAtTime(gain, now);
    } else {
      parameter.linearRampToValueAtTime(gain, now + durationMs / 1000);
    }
    return true;
  }

  private setPlaybackActive(active: boolean): void {
    if (this.playbackActive === active) return;
    const previousState = this.getSnapshot().state;
    this.playbackActive = active;
    this.emitStateChange(previousState);
    this.callbacks.onPlayback?.(active);
  }

  private cancelCurrentSpeech(): void {
    this.operationId += 1;
    this.synthesisController?.abort();
    this.synthesisController = null;

    const finishPlayback = this.finishCurrentPlayback;
    this.finishCurrentPlayback = null;

    const source = this.currentSource;
    const gainNode = this.currentGainNode;
    this.currentSource = null;
    this.currentGainNode = null;
    if (source) {
      try {
        source.stop();
      } catch {
        // 音频可能已经播放结束。
      }
      try {
        source.disconnect();
      } catch {
        // 节点可能已由浏览器释放。
      }
    }
    try {
      gainNode?.disconnect();
    } catch {
      // 节点可能已由浏览器释放。
    }

    // 不依赖浏览器是否及时派发 ended 事件；取消必须立即释放队列等待。
    finishPlayback?.();
  }

  private async processQueue(): Promise<void> {
    if (this.processing || !this.enabled || !this.audioContext) {
      return;
    }

    const previousState = this.getSnapshot().state;
    this.processing = true;
    this.emitStateChange(previousState);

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
            const gainNode = context.createGain();
            source.buffer = audioBuffer;
            gainNode.gain.setValueAtTime(1, context.currentTime);
            source.connect(gainNode);
            gainNode.connect(context.destination);
            this.currentSource = source;
            this.currentGainNode = gainNode;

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
                if (this.currentGainNode === gainNode) this.currentGainNode = null;
                this.setPlaybackActive(false);
                try {
                  source.disconnect();
                  gainNode.disconnect();
                } catch {
                  // Playback nodes may already have been disconnected during teardown.
                }
              }
              // 迟到的旧 ended 事件只能结束自己的等待，不能修改新音频状态。
              finish();
            };

            try {
              source.start(0);
              this.setFault(null);
              this.setPlaybackActive(true);
              this.callbacks.onStatus("桂芬儿正在播报……");
            } catch (error) {
              if (this.currentSource === source) this.currentSource = null;
              if (this.currentGainNode === gainNode) this.currentGainNode = null;
              try {
                source.disconnect();
                gainNode.disconnect();
              } catch {
                // Ignore partial node setup failures.
              }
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
            this.setFault({ code: "tts.playback-failed", message: error instanceof Error ? error.message : "语音合成或播放失败", recoverable: true });
            this.callbacks.onStatus("语音合成或播放失败，请检查当前 TTS 服务");
          }
        } finally {
          if (this.synthesisController === controller) {
            this.synthesisController = null;
          }
        }
      }
    } finally {
      const previousState = this.getSnapshot().state;
      this.processing = false;
      this.emitStateChange(previousState);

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
