import { ASRManager } from "./ASRManager";
import { FasterWhisperProvider } from "./providers/FasterWhisperProvider";

/** 浏览器版本默认使用当前部署的本地 Faster-Whisper 服务。 */
export function createASRManager(): ASRManager {
  const fasterWhisper = new FasterWhisperProvider();

  return new ASRManager(
    [fasterWhisper],
    fasterWhisper.id,
  );
}
