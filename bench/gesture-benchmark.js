import { performance } from 'node:perf_hooks';
import { readFileSync } from 'node:fs';
import { replay, stationaryJitter, validateRecording } from '../src/gesture-replay.js';
import { palmCenter } from '../src/gesture-signal.js';
import { scenarios, validationScenarios, syntheticRecording, syntheticHand } from './gesture-fixtures.js';

const validation = process.argv.includes('--validation');
const paths = process.argv.slice(2).filter(arg => arg !== '--validation');
const cases = paths.length
  ? paths.map(path => [path, validateRecording(JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, '')))])
  : (validation ? validationScenarios : scenarios).map(([name, options]) => [name, syntheticRecording(options)]);
console.log(paths.length ? 'Imported Landmark recordings' : (validation ? 'SYNTHETIC validation set (not webcam accuracy)' : 'SYNTHETIC tuning set (not webcam accuracy)'));
const columns = [];
for (const [label, pipeline, filter, override] of [
  ['Legacy', 'legacy'], ['Optimized Raw', 'optimized', 'raw'], ['Optimized EMA', 'optimized', 'ema'], ['Optimized One Euro', 'optimized', 'one-euro'],
  ...(!paths.length ? [['One Euro fixed .13','optimized','one-euro',{ distanceMode:'fixed' }], ['One Euro fixed .09','optimized','one-euro',{ distanceMode:'fixed', swipeDistance:.09 }]] : []),
]) {
  const positionSamples = [];
  const inputs = override ? cases.map(([name, data]) => [name, { ...data, configuration: {
    ...data.configuration, swipeDistance: override.swipeDistance ?? data.configuration.swipeDistance,
    optimized: { ...data.configuration.optimized, distanceMode: override.distanceMode },
  } }]) : cases;
  const results = inputs.map(([scenario, data]) => {
    const stationaryRange = scenario === 'stationary' ? [0, Infinity] : data.stationaryRange;
    const result = replay(data, pipeline, filter, stationaryRange
      ? { onFrame: (frame, _, points) => { if (points.current && frame.time >= stationaryRange[0] && frame.time <= stationaryRange[1]) positionSamples.push(points.current); } }
      : {});
    return { scenario, commands: result.commands.map(event => event.command).join(', '), ...result.metrics };
  });
  const scores = results.filter(row => row.tp !== undefined);
  const sum = key => scores.reduce((count, row) => count + row[key], 0);
  const tp = sum('tp'), fp = sum('fp'), fn = sum('fn');
  const latencies = scores.filter(row => row.latencyMs !== null);
  const average = tp ? latencies.reduce((total, row) => total + row.latencyMs * row.tp, 0) / tp : null;
  const start = performance.now();
  for (let i = 0; i < 40; i++) for (const [, data] of inputs) replay(data, pipeline, filter);
  const frames = inputs.reduce((n, [, data]) => n + data.frames.length, 0) * 40;
  columns.push({
    pipeline: label, TP: tp, FP: fp, FN: fn,
    precision: tp + fp ? (tp / (tp + fp)).toFixed(3) : '—',
    recall: tp + fn ? (tp / (tp + fn)).toFixed(3) : '—',
    F1: 2 * tp + fp + fn ? (2 * tp / (2 * tp + fp + fn)).toFixed(3) : '—',
    'mean latency ms': average?.toFixed(1) ?? '—', 'stationary RMS': stationaryJitter(positionSamples)?.toFixed(4) ?? '—',
    'recognizer ms/frame': ((performance.now() - start) / frames).toFixed(3), 'scored recordings': scores.length,
  });
  console.log(label, results.map(({ scenario, commands, fp, fn }) => `${scenario}: ${commands || '—'}${fp || fn ? ` (FP ${fp}, FN ${fn})` : ''}`).join(' | '));
}
console.table(columns);
if (!paths.length) {
  const candidates = {
    'Index tip': p => p[8],
    'Index MCP': p => p[5],
    Wrist: p => p[0],
    'Legacy midpoint': p => ({ x: (p[0].x + p[9].x) / 2, y: (p[0].y + p[9].y) / 2 }),
    'Five-point palm centroid': palmCenter,
  };
  const rest = [];
  for (let frame = 0; frame < 120; frame++) {
    const points = syntheticHand().map((point, joint) => ({
      ...point, x: point.x + .006 * Math.sin(frame * 1.7 + joint * 2.4) + (joint === 8 ? .032 * Math.sin(frame * .21) : 0),
      y: point.y * .75 + .004 * Math.sin(frame * 2.3 + joint),
    }));
    rest.push(points);
  }
  console.table(Object.entries(candidates).map(([anchor, position]) => ({
    anchor, 'RMS under synthetic tip articulation and independent jitter': stationaryJitter(rest.map(position)).toFixed(4),
  })));
}
