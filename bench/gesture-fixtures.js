// Deterministic synthetic geometry. These fixtures contain no webcam recordings.
export function syntheticHand(x = .55, y = .43, { scale = 1, pose = 'pointing', bend = false, angle = 0, mirror = false } = {}) {
  const local = [
    [0,.08], [-.045,.039], [-.061,.02], [-.073,0], [-.09,-.018],
    [-.057,-.041], [-.06,-.082], [-.06,-.108], [bend ? -.045 : -.06,-.13],
    [-.02,-.055], [-.02,-.08], [-.018,-.073], [-.019,-.05],
    [.021,-.045], [.023,-.071], [.024,-.065], [.025,-.043],
    [.061,-.029], [.063,-.053], [.064,-.048], [.065,-.031],
  ];
  if (pose === 'pinch') {
    local[8] = [-.065,-.023];
    local[4] = [-.075,-.018];
  } else if (pose === 'open') {
    for (const mcp of [5, 9, 13, 17]) {
      for (let i = 1; i <= 3; i++) local[mcp + i] = [local[mcp][0], local[mcp][1] - .028 * i];
    }
    local[4] = [-.10,.04];
  }
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return local.map(([u, v]) => {
    if (mirror) u = -u;
    return { x: x + scale * (u * cos - v * sin), y: (y + scale * (u * sin + v * cos)) / .75, z: 0 };
  });
}

function interpolate(stops, time) {
  if (time <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    const [end, value] = stops[i];
    if (time > end) continue;
    const [start, previous] = stops[i - 1];
    return previous + (value - previous) * (time - start) / (end - start);
  }
  return stops.at(-1)[1];
}

export function syntheticRecording({ mode = 'flick-return', x = [[0, .55]], y = [[0, .43]],
  step = 1000 / 60, duration = 950, pinch = () => false, open = () => false, loss = () => false,
  jit = 0, scale = 1, angle = 0, expected = [], initialReleaseRequired = true, irregular = false,
}) {
  const frames = [];
  for (let t = 0, i = 0; t <= duration; i++, t += irregular ? step * [1, .7, 1.4, .9][i % 4] : step) {
    const dx = jit * (Math.sin(i * 1.87) + .57 * Math.sin(i * .73));
    const pose = pinch(t) ? 'pinch' : mode === 'pinch' || open(t) ? 'open' : 'pointing';
    const points = loss(t) ? null : syntheticHand(interpolate(x, t) + dx, interpolate(y, t) - dx * .45, { scale, angle, pose });
    frames.push({ time: t, points, width: 640, height: 480, enabled: true, hand: 'Right' });
  }
  return { version: 1, source: 'synthetic', mode, pipeline: 'optimized', initialReleaseRequired,
    configuration: {}, fullyAnnotated: true, frames, expected: expected.map(([time, command]) => ({ time, command })) };
}

export const scenarios = [
  ['right', { x: [[200,.63],[430,.43]], expected: [[200,'next']] }],
  ['left', { x: [[200,.40],[420,.60]], expected: [[200,'previous']] }],
  ['fast 120ms', { x: [[220,.64],[340,.41]], expected: [[220,'next']] }],
  ['slow 490ms', { x: [[200,.65],[690,.42]], expected: [[200,'next']], step: 33.3 }],
  ['short at far distance', { scale: .65, x: [[200,.55],[400,.458]], expected: [[200,'next']] }],
  ['diagonal', { x: [[210,.61],[440,.42]], y: [[210,.42],[440,.59]] }],
  ['stationary', { jit: .007, irregular: true }],
  ['incomplete', { x: [[220,.54],[340,.48],[520,.54]] }],
  ['rotation', { angle: Math.PI * .68, x: [[220,.39],[460,.58]], expected: [[220,'previous']] }],
  ['return and reverse', { x: [[190,.54],[370,.36],[410,.36],[565,.54],[760,.54],[945,.74]],
    expected: [[190,'next'],[760,'previous']], duration: 1150 }],
  ['pinch twice', { mode: 'pinch', pinch: t => t >= 130 && t < 440 || t >= 625,
    x: [[220,.62],[410,.43],[460,.43],[575,.66],[720,.66],[910,.87]], expected: [[220,'next'],[720,'previous']] }],
  ['pinch loss and distant recovery', { mode: 'pinch', pinch: t => t >= 120 && t < 750,
    x: [[290,.65],[510,.25]], loss: t => t >= 290 && t < 520 }],
  ['pinch brief occlusion jump', { mode: 'pinch', pinch: t => t >= 120,
    x: [[350,.65],[410,.25]], loss: t => t >= 350 && t < 430 }],
  ['presentation motion with open hand', { x: [[100,.65],[325,.35],[550,.60]], open: () => true }],
];

// Validation set with different positions, intervals, trajectories and noise from the tuning suite.
export const validationScenarios = [
  ['noisy right at 25 fps', { step: 40, irregular: true, jit: .003, x: [[160,.68],[415,.52],[530,.41]], expected: [[160,'next']] }],
  ['left at 90 fps', { step: 11.1, angle: -.55, scale: 1.28, x: [[258,.33],[513,.60]], expected: [[258,'previous']] }],
  ['vertical with small lateral drift', { step: 27, x: [[190,.52],[460,.48]], y: [[190,.33],[460,.57]], jit: .002 }],
  ['held pinch then swipe', { mode: 'pinch', step: 40, irregular: true, duration: 1790, pinch: t => t >= 105,
    x: [[1280,.42],[1530,.67]], expected: [[1280,'previous']] }],
  ['pinch loss during return', { mode: 'pinch', step: 25, duration: 1200, pinch: t => t >= 110 && t < 1050,
    loss: t => t >= 515 && t <= 720, x: [[225,.68],[433,.44],[565,.44],[710,.70]], expected: [[225,'next']] }],
];
