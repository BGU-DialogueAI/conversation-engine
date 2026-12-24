import type { Tracks } from "@pipecat-ai/client-js";
import type { WebSocketTransportConstructorOptions } from "@pipecat-ai/websocket-transport";

type TransportMediaManager = NonNullable<WebSocketTransportConstructorOptions["mediaManager"]>;

/** Keep the WebSocket session text-only; microphone capture belongs to MediaRecorder. */
export function createTextOnlyMediaManager(): TransportMediaManager {
  const manager = {
    mediaSupport: { mic: false, cam: false, screenShare: false, botAudio: false },
    selectedMic: {},
    selectedSpeaker: {},
    isMicEnabled: false,
    setUserAudioCallback: () => {},
    setClientOptions: () => {},
    initialize: async () => {},
    connect: async () => {},
    disconnect: async () => {},
    interruptBotAudio: async () => {},
    bufferBotAudio: () => {},
    getAllMics: async (): Promise<MediaDeviceInfo[]> => [],
    getAllCams: async (): Promise<MediaDeviceInfo[]> => [],
    getAllSpeakers: async (): Promise<MediaDeviceInfo[]> => [],
    updateMic: async () => {},
    updateCam: () => {},
    updateSpeaker: () => {},
    enableMic: () => {},
    tracks: (): Tracks => ({ local: {} }),
  };

  return manager as unknown as TransportMediaManager;
}
