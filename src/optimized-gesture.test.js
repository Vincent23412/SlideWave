import { describe, expect, it } from 'vitest';
import { scenarios, syntheticHand, syntheticRecording, validationScenarios } from '../bench/gesture-fixtures.js';
import { LandmarkFilter, imagePoints, indexPose, pinchMetrics } from './gesture-signal.js';
import { HandIdentity } from './hand-tracking.js';
import { OptimizedRecognizer } from './optimized-gesture.js';
import { matchCommands, replay, stationaryJitter, validateRecording } from './gesture-replay.js';

const frame = { width: 640, height: 480, debug: true };
const hands = (x, pose) => syntheticHand(x, .43, { pose });

describe('geometry and filtering', () => {
  it('recognizes a slightly bent index at different scales, angles and hand orientations', () => {
    for (const angle of [0, .78, Math.PI, 4.6]) {
      for (const scale of [.55, 1.4]) {
        for (const mirror of [false, true]) {
          const pointing = syntheticHand(.5, .43, { angle, scale, mirror, bend: true });
          expect(indexPose(imagePoints(pointing, 640, 480))).toBe(true);
          const open = syntheticHand(.5, .43, { angle, scale, mirror, pose: 'open' });
          expect(indexPose(imagePoints(open, 640, 480))).toBe(false);
        }
      }
    }
  });

  it('normalizes pinch distance over scale and image aspect ratio', () => {
    const metric = points => pinchMetrics(points).ratio;
    const hand = syntheticHand(.5, .43, { scale: .55, pose: 'pinch' });
    const larger = syntheticHand(.5, .43, { scale: 1.55, pose: 'pinch' });
    expect(metric(imagePoints(hand, 640, 480))).toBeCloseTo(metric(imagePoints(larger, 640, 480)), 6);
    const wide = hand.map(p => ({ ...p, y: p.y * .75 / .5 }));
    expect(metric(imagePoints(wide, 800, 400))).toBeCloseTo(metric(imagePoints(hand, 640, 480)), 6);
  });

  it.each([16.7, 33.3, 55.5])('attenuates stationary jitter with irregular dt starting at %s ms', step => {
    const r = syntheticRecording({ jit: .008, step, irregular: true, duration: 1400 });
    const observed = { raw: [], ema: [], 'one-euro': [] };
    for (const filter of Object.keys(observed)) {
      replay(r, 'optimized', filter, { onFrame: (_, __, points) => observed[filter].push(points.current) });
    }
    for (const filter of ['ema', 'one-euro']) {
      expect(stationaryJitter(observed[filter])).toBeLessThan(stationaryJitter(observed.raw) * .8);
    }
  });

  it('rejects nonmonotonic timestamps and reseeds after reset instead of dragging an old position', () => {
    const filter = new LandmarkFilter('one-euro');
    const original = imagePoints(hands(.3), 640, 480);
    const moved = imagePoints(hands(.7), 640, 480);
    expect(filter.update(original, 100)).toBe(original);
    expect(filter.update(moved, 99)).toBe(original);
    expect(filter.update(moved, 100)).toBe(original);
    filter.reset();
    expect(filter.update(moved, 105)).toBe(moved);
    expect(filter.update(original, 500)).toBe(original);
  });
});

describe('trajectory recognition', () => {
  it.each([...scenarios, ...validationScenarios])('matches expected commands for %s', (_, options) => {
    const data = syntheticRecording(options);
    const result = replay(data, 'optimized', 'one-euro');
    expect(result.metrics.fp).toBe(0);
    expect(result.metrics.fn).toBe(0);
    expect(result.metrics.tp).toBe(data.expected.length);
  });

  it('cuts fast motion lag relative to fixed EMA without treating a frame jump as a swipe', () => {
    const fast = syntheticRecording(scenarios.find(([name]) => name === 'fast 120ms')[1]);
    expect(replay(fast, 'optimized', 'one-euro').metrics.latencyMs).toBeLessThan(replay(fast, 'optimized', 'ema').metrics.latencyMs);
    const recognizer = new OptimizedRecognizer('pinch', { filter: 'raw' });
    recognizer.update(hands(.75, 'pinch'), 0, true, frame);
    expect(recognizer.update(hands(.75, 'pinch'), 60, true, frame).state).toBe('ARMED');
    const jump = recognizer.update(hands(.2, 'pinch'), 67, true, frame);
    expect(jump.command).toBeNull();
    expect(jump.reason).toBe('too-fast');
  });

  it('remains armed through an idle wait, ignores a one-frame release, and requires release after execution', () => {
    const recognizer = new OptimizedRecognizer('pinch', { filter: 'raw' });
    for (let time = 0; time <= 2700; time += 20) recognizer.update(hands(.65, 'pinch'), time, true, frame);
    expect(recognizer.state).toBe('ARMED');
    const commands = [2700, 2720, 2740, 2760, 2780, 2800, 2820].map((time, index) =>
      recognizer.update(hands(.65 - index * .028, index === 2 ? 'open' : 'pinch'), time, true, frame).command);
    expect(commands.filter(Boolean)).toEqual(['next']);
    expect(recognizer.update(hands(.68, 'pinch'), 2840, true, frame).state).toBe('WAIT_RELEASE');
  });

  it('blocks held pinch on enabling or mode reset and retains lock across tracking loss', () => {
    const r = new OptimizedRecognizer('pinch', { filter: 'raw' });
    r.requireRelease();
    for (const [t, x] of [[0, .65], [70, .65], [160, .46]]) {
      expect(r.update(hands(x, 'pinch'), t, true, frame).state).toBe('WAIT_RELEASE');
    }
    r.update(null, 400, true, frame);
    expect(r.update(hands(.65, 'pinch'), 500, true, frame).command).toBeNull();
    expect(r.update(hands(.65, 'pinch'), 520, true, frame).state).toBe('WAIT_RELEASE');
    r.update(hands(.65, 'open'), 560, true, frame);
    expect(r.update(hands(.65, 'open'), 620, true, frame).state).toBe('IDLE');
    r.update(hands(.65, 'pinch'), 640, false, frame);
    expect(r.update(hands(.65, 'pinch'), 660, true, frame).command).toBeNull();
  });

  it('reports tracking recovery without counting the jump or emitting a command', () => {
    const r = new OptimizedRecognizer('pinch', { filter: 'raw' });
    r.update(hands(.7, 'pinch'), 0, true, frame);
    r.update(hands(.7, 'pinch'), 70, true, frame);
    r.update(null, 100, true, frame);
    expect(r.tracking).toBe('TEMPORARILY_LOST');
    const recovered = r.update(hands(.4, 'pinch'), 140, true, frame);
    expect(r.tracking).toBe('REACQUIRED');
    expect(recovered.command).toBeNull();
    expect(r.update(hands(.4, 'pinch'), 170, true, frame).command).toBeNull();
    expect(r.tracking).toBe('TRACKED');
  });

  it('keeps the same hand across array reordering and reports a replacement after the grace period', () => {
    const selector = new HandIdentity();
    const label = categoryName => [{ categoryName }];
    expect(selector.select([hands(.50), hands(.83)], [label('Left'), label('Right')], 'any', 0).name).toBe('Right');
    expect(selector.select([hands(.76), hands(.56)], [label('Right'), label('Left')], 'any', 40).name).toBe('Right');
    expect(selector.select([hands(.59)], [label('Right')], 'any', 70)).toBeNull();
    expect(selector.select([hands(.59)], [label('Right')], 'any', 420).changed).toBe(true);
    expect(selector.select([hands(.59)], [label('Right')], 'Right', 450)).toBeNull();
  });
});

describe('recording metrics', () => {
  it('matches same-direction events only once within their window', () => {
    const expected = [{ time: 100, command: 'next' }, { time: 160, command: 'next' }];
    const actual = [{ time: 120, command: 'previous' }, { time: 170, command: 'next' }, { time: 1100, command: 'next' }];
    expect(matchCommands(expected, actual)).toMatchObject({ tp: 1, fp: 2, fn: 1, latencyMs: 70 });
  });

  it('rejects malformed recordings and does not invent metrics for unannotated recordings', () => {
    const r = syntheticRecording({});
    expect(validateRecording(r)).toBe(r);
    expect(() => validateRecording({ ...r, frames: [...r.frames, r.frames[0]] })).toThrow();
    expect(replay({ ...r, fullyAnnotated: false }).metrics).toBeNull();
  });
});
