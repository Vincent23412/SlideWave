export const FILTER_SETTINGS = Object.freeze({ emaHz: 5, minCutoff: 1.5, beta: 12, derivativeCutoff: 1, resetGapMs: 250 });
const INDEX_POSE = Object.freeze({
  enterPip: 136, holdPip: 123, minDip: 120, enterReach: .85, holdReach: .78,
  curledPip: 147, curledReach: .83, enterCurledCount: 2, holdCurledCount: 1,
});
const axes = ['x', 'y', 'z'];
const alpha = (hz, dt) => (2 * Math.PI * hz * dt) / (1 + 2 * Math.PI * hz * dt);

export class LandmarkFilter {
  constructor(type = 'one-euro', config = FILTER_SETTINGS) {
    this.type = type;
    this.config = config;
    this.reset();
  }

  reset() {
    this.time = null;
    this.raw = null;
    this.filtered = null;
    this.derivative = null;
  }

  update(points, time) {
    if (this.type === 'raw') return points;
    if (this.time !== null && time <= this.time) return this.filtered;
    const dt = (time - this.time) / 1000;
    if (this.time === null || time - this.time > this.config.resetGapMs) {
      this.time = time;
      this.raw = points;
      this.filtered = points;
      this.derivative = points.map(() => ({ x: 0, y: 0, z: 0 }));
      return points;
    }
    const derivativeAlpha = alpha(this.config.derivativeCutoff, dt);
    const result = points.map((point, index) => {
      const value = {};
      for (const axis of axes) {
        const derivative = this.derivative[index][axis];
        const speed = (point[axis] - this.raw[index][axis]) / dt;
        const smoothedSpeed = derivative + derivativeAlpha * (speed - derivative);
        this.derivative[index][axis] = smoothedSpeed;
        const cutoff = this.type === 'ema'
          ? this.config.emaHz : this.config.minCutoff + this.config.beta * Math.abs(smoothedSpeed);
        const previous = this.filtered[index][axis];
        value[axis] = previous + alpha(cutoff, dt) * (point[axis] - previous);
      }
      return value;
    });
    this.time = time;
    this.raw = points;
    this.filtered = result;
    return result;
  }
}

// MediaPipe x and z use the image width as scale. Convert y before computing distances.
export function imagePoints(landmarks, width, height) {
  const aspect = width > 0 && height > 0 ? height / width : 1;
  return landmarks.map(({ x, y, z = 0 }) => ({ x, y: y * aspect, z }));
}

const palmIndices = [0, 5, 9, 13, 17];
export function palmCenter(points) {
  const center = { x: 0, y: 0 };
  for (const index of palmIndices) {
    center.x += points[index].x / palmIndices.length;
    center.y += points[index].y / palmIndices.length;
  }
  return center;
}

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export function palmSize(points) {
  const measures = [distance(points[5], points[17]), distance(points[0], points[9]) * .8,
    (distance(points[0], points[5]) + distance(points[0], points[17])) * .42];
  return measures.sort((a, b) => a - b)[1];
}

function angle(a, b, c) {
  const mag = distance(a, b) * distance(b, c);
  if (mag < 1e-8) return 0;
  const dot = (a.x-b.x)*(c.x-b.x) + (a.y-b.y)*(c.y-b.y) + (a.z-b.z)*(c.z-b.z);
  return Math.acos(Math.max(-1, Math.min(1, dot / mag))) * 180 / Math.PI;
}

function extension(points, mcp) {
  const [a, b, c, d] = points.slice(mcp, mcp + 4);
  const length = distance(a, b) + distance(b, c) + distance(c, d);
  return { pip: angle(a, b, c), dip: angle(b, c, d), reach: length > 0 ? distance(a, d) / length : 0 };
}

export function indexPose(points, holding = false) {
  const index = extension(points, 5);
  const others = [9, 13, 17].map(mcp => extension(points, mcp));
  const thresholds = INDEX_POSE;
  const curled = others.filter(finger => finger.pip < thresholds.curledPip || finger.reach < thresholds.curledReach).length;
  return index.pip >= (holding ? thresholds.holdPip : thresholds.enterPip) && index.dip >= thresholds.minDip
    && index.reach >= (holding ? thresholds.holdReach : thresholds.enterReach)
    && curled >= (holding ? thresholds.holdCurledCount : thresholds.enterCurledCount);
}

export function pinchMetrics(points, scale = palmSize(points)) {
  const gap = distance(points[4], points[8]);
  return { gap, ratio: scale >= .015 ? gap / scale : null };
}

export function motionFeatures(origin, path, current, time) {
  const dx = current.x - origin.x;
  const dy = current.y - origin.y;
  const duration = time - origin.time;
  let horizontal = 0;
  let length = 0;
  let vertical = 0;
  let previous = origin;
  for (const point of path) {
    horizontal += Math.abs(point.x - previous.x);
    length += Math.hypot(point.x - previous.x, point.y - previous.y);
    vertical = Math.max(vertical, Math.abs(point.y - origin.y));
    previous = point;
  }
  return {
    dx, dy, duration, velocity: duration > 0 ? dx * 1000 / duration : 0,
    direction: horizontal ? Math.abs(dx) / horizontal : 0,
    straightness: length ? Math.hypot(dx, dy) / length : 0, vertical,
  };
}
