import { BaselineRecognizer, FlickReturnRecognizer, PinchSwipeRecognizer } from './gesture-recognizer.js';
import { OptimizedRecognizer } from './optimized-gesture.js';
import { imagePoints, palmCenter } from './gesture-signal.js';

export const MAX_RECORDED_FRAMES = 12000;
export const RECORDING_VERSION = 1;

export function makeRecognizer(mode, pipeline, configuration = {}) {
  if (mode === 'baseline') return new BaselineRecognizer();
  const {
    swipeDistance = .13, swipeMinDuration = 180, pinchRatio = .30, pinchReleaseRatio = .42,
    pinchStableMs = 80, rearmCooldownMs = 0,
  } = configuration;
  if (pipeline === 'legacy') {
    const options = { swipeDistance, swipeMinDuration, pinchRatio, releaseRatio: pinchReleaseRatio, pinchStableMs, rearmCooldownMs };
    return mode === 'pinch' ? new PinchSwipeRecognizer(options) : new FlickReturnRecognizer(options);
  }
  return new OptimizedRecognizer(mode, {
    ...configuration.optimized,
    swipeDistance, pinchRatio, releaseRatio: pinchReleaseRatio, rearmCooldownMs,
  });
}

export function validateRecording(data) {
  if (data?.version !== RECORDING_VERSION || !['baseline', 'flick-return', 'pinch'].includes(data.mode)
    || !['legacy', 'optimized'].includes(data.pipeline)
    || !Array.isArray(data.frames) || !data.frames.length || data.frames.length > MAX_RECORDED_FRAMES
    || !Array.isArray(data.expected) || data.expected.length > MAX_RECORDED_FRAMES) {
    throw new Error('無法讀取這份 Landmark 紀錄。');
  }
  let previous = -1;
  for (const frame of data.frames) {
    if (!frame || !Number.isFinite(frame.time) || frame.time < 0 || frame.time <= previous
      || !Number.isFinite(frame.width) || frame.width < 1 || !Number.isFinite(frame.height) || frame.height < 1
      || !(frame.points === null || Array.isArray(frame.points) && frame.points.length === 21
        && frame.points.every(p => p && Number.isFinite(p.x) && Number.isFinite(p.y) && (p.z === undefined || Number.isFinite(p.z))))) {
      throw new Error('影格尺寸、座標或時間戳無效。');
    }
    previous = frame.time;
  }
  if (!data.expected.every(mark => mark && isCommand(mark.command) && Number.isFinite(mark.time) && mark.time >= 0 && mark.time <= previous + 800)) {
    throw new Error('預期動作標註無效。');
  }
  if (data.stationaryRange && (!Array.isArray(data.stationaryRange) || data.stationaryRange.length !== 2
    || !data.stationaryRange.every(Number.isFinite) || data.stationaryRange[0] < 0
    || data.stationaryRange[0] >= data.stationaryRange[1] || data.stationaryRange[1] > previous)) {
    throw new Error('靜止區間無效。');
  }
  return data;
}

export function isCommand(command) { return command === 'next' || command === 'previous'; }

export function matchCommands(expected, actual, windowMs = 800) {
  const marks = [...expected].sort((a, b) => a.time - b.time);
  const available = [...actual].sort((a, b) => a.time - b.time);
  const latencies = [];
  let missed = 0;
  for (const mark of marks) {
    const index = available.findIndex(event => event.command === mark.command && event.time >= mark.time
      && event.time <= mark.time + (mark.windowMs ?? windowMs));
    if (index < 0) missed++;
    else latencies.push(available.splice(index, 1)[0].time - mark.time);
  }
  const tp = latencies.length, fp = available.length, fn = missed;
  const precision = tp + fp ? tp / (tp + fp) : null;
  const recall = tp + fn ? tp / (tp + fn) : null;
  return { tp, fp, fn, precision, recall,
    f1: 2 * tp + fp + fn ? 2 * tp / (2 * tp + fp + fn) : null,
    latencyMs: latencies.length ? latencies.reduce((sum, time) => sum + time, 0) / latencies.length : null };
}

export function replay(recording, pipeline = recording.pipeline, filter, { onFrame } = {}) {
  const configuration = { ...recording.configuration };
  if (filter) configuration.optimized = { ...configuration.optimized, filter };
  const recognizer = makeRecognizer(recording.mode, pipeline, configuration);
  if (recording.mode === 'pinch' && recording.initialReleaseRequired !== false) recognizer.requireRelease();

  const commands = [];
  for (const frame of recording.frames) {
    if (frame.identityChanged) {
      recognizer.reset();
      if (recording.mode === 'pinch') recognizer.requireRelease();
    }
    // Keep the same pause/enable transitions while using the original relative camera timestamps.
    if (frame.resetBefore) {
      recognizer.reset();
      if (recording.mode === 'pinch') recognizer.requireRelease();
    }
    const outcome = recognizer.update(frame.points, frame.time, frame.enabled !== false, { ...frame, debug: Boolean(onFrame) });
    if (isCommand(outcome.command)) commands.push({ time: frame.time, command: outcome.command });
    if (onFrame) {
      const raw = frame.points ? palmCenter(imagePoints(frame.points, frame.width, frame.height)) : null;
      onFrame(frame, outcome, recognizer.debug ?? { raw, current: raw });
    }
  }
  const scored = recording.fullyAnnotated === true;
  return {
    commands,
    metrics: scored ? matchCommands(recording.expected, commands) : null,
    recordedTransitions: scored && recording.source === 'webcam-landmarks'
      ? matchCommands(recording.expected, recording.frames
        .filter(frame => isCommand(frame.executedCommand))
        .map(frame => ({ time: frame.time, command: frame.executedCommand }))) : null,
  };
}

export function stationaryJitter(points) {
  if (points.length < 2) return null;
  const mean = points.reduce((a, p) => ({ x: a.x + p.x / points.length, y: a.y + p.y / points.length }), { x: 0, y: 0 });
  return Math.sqrt(points.reduce((sum, p) => sum + (p.x - mean.x) ** 2 + (p.y - mean.y) ** 2, 0) / points.length);
}
