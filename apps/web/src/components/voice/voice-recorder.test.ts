import { createVoiceRecorder, type RecordingIntent, type RecordingState } from "./voice-recorder";
import { expect, mock, test } from "bun:test";

class TestRecorder {
  state: MediaRecorder["state"] = "inactive";
  mimeType = "audio/webm;codecs=opus";
  ondataavailable: MediaRecorder["ondataavailable"] = null;
  onstop: MediaRecorder["onstop"] = null;
  onerror: MediaRecorder["onerror"] = null;
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
  }
}

function capturedTrack(track: Partial<MediaStreamTrack>) {
  // SAFETY: This capture double supplies the lifecycle used by createVoiceRecorder.
  return track as MediaStreamTrack;
}

function fixture() {
  const stopped = mock(() => {});
  const track = capturedTrack({ stop: stopped });
  // SAFETY: The recorder reads only these two track lists from the stream.
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] } as MediaStream;
  const recorder = new TestRecorder();
  // SAFETY: This test recorder implements every method and event used by createVoiceRecorder.
  const nativeRecorder = recorder as MediaRecorder;
  const states: RecordingState[] = [];
  const recorded = mock((_file: File, _intent: RecordingIntent) => {});
  const streamChanged = mock((_stream: MediaStream | null) => {});
  const failed = mock((_error: Error) => {});
  const permission = Promise.withResolvers<MediaStream>();
  const service = createVoiceRecorder({
    maxBytes: 100,
    getStream: () => permission.promise,
    makeRecorder: () => nativeRecorder,
    changed: (state) => states.push(state),
    recorded,
    failed,
    streamChanged,
  });
  return {
    service,
    track,
    stream,
    recorder,
    states,
    recorded,
    failed,
    stopped,
    permission,
    streamChanged,
    data(bytes: number) {
      const event = Object.assign(new Event("dataavailable"), {
        data: new Blob([new Uint8Array(bytes)]),
        timecode: 0,
      });
      recorder.ondataavailable?.call(nativeRecorder, event);
    },
    end() {
      recorder.onstop?.call(nativeRecorder, new Event("stop"));
    },
  };
}

test("cancel during permission acquisition releases a late microphone without attaching audio", async () => {
  const f = fixture();
  const starting = f.service.start();
  f.service.cancel();
  f.permission.resolve(f.stream);
  await starting;
  expect(f.stopped).toHaveBeenCalledTimes(1);
  expect(f.recorded).not.toHaveBeenCalled();
  expect(f.streamChanged).not.toHaveBeenCalled();
  expect(f.states).toEqual(["starting", "idle"]);
});

test("stopping collects the final chunk once and releases the microphone before upload", async () => {
  const f = fixture();
  f.permission.resolve(f.stream);
  await f.service.start();
  f.data(10);
  f.service.stop();
  expect(f.stopped).toHaveBeenCalled();
  f.data(5);
  f.end();
  f.end();
  expect(f.recorded).toHaveBeenCalledTimes(1);
  expect(f.recorded.mock.calls[0]![0]).toMatchObject({ size: 15, type: "audio/webm" });
  expect(f.recorded.mock.calls[0]![1]).toBe("preview");
  expect(f.streamChanged.mock.calls.map(([stream]) => stream)).toEqual([f.stream, null]);
});

test("Send captures its intent once, includes the final audio chunk, and cannot be sent again by a second tap", async () => {
  const f = fixture();
  f.permission.resolve(f.stream);
  await f.service.start();
  f.data(10);
  f.service.stop("send");
  f.service.stop("send");
  f.data(5);
  f.end();
  f.end();
  expect(f.recorded.mock.calls.map(([file, intent]) => ({ size: file.size, intent }))).toEqual([
    { size: 15, intent: "send" },
  ]);
  expect(f.stopped).toHaveBeenCalledTimes(1);
});

test("a muted microphone stops capture and keeps the final chunk for review", async () => {
  const f = fixture();
  f.permission.resolve(f.stream);
  await f.service.start();
  f.data(10);
  f.track.onmute?.call(f.track, new Event("mute"));
  expect(f.stopped).toHaveBeenCalledTimes(1);
  f.service.stop("send");
  f.data(5);
  f.end();
  expect(f.recorded.mock.calls.map(([file, intent]) => ({ size: file.size, intent }))).toEqual([
    { size: 15, intent: "preview" },
  ]);
});

test("cancel discards accepted audio and late chunks without uploading", async () => {
  const f = fixture();
  f.permission.resolve(f.stream);
  await f.service.start();
  f.data(10);
  f.service.cancel();
  expect(f.stopped).toHaveBeenCalledTimes(1);
  expect(f.recorder.state).toBe("inactive");
  expect(f.states.at(-1)).toBe("idle");
  expect(f.streamChanged.mock.calls.map(([stream]) => stream)).toEqual([f.stream, null]);
  f.data(5);
  f.end();
  expect(f.recorded).not.toHaveBeenCalled();
  expect(f.failed).not.toHaveBeenCalled();
});

test("oversize notes never reach the uploader", async () => {
  const f = fixture();
  f.permission.resolve(f.stream);
  await f.service.start();
  f.data(101);
  f.end();
  expect(f.recorded).not.toHaveBeenCalled();
  expect(f.failed.mock.calls[0]![0].message).toContain("too large");
  expect(f.stopped).toHaveBeenCalled();
});
