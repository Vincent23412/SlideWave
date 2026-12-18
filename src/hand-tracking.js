export const HAND_TRACKING_OPTIONS = Object.freeze({
  runningMode: 'VIDEO',
  minHandDetectionConfidence: .5,
  minHandPresenceConfidence: .5,
  minTrackingConfidence: .5,
});

export const CAMERA_OPTIONS = Object.freeze({
  facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 },
});

export function physicalHand(reported) {
  return reported === 'Left' ? 'Right' : reported === 'Right' ? 'Left' : 'Unknown';
}

const position = points => ({
  x: (points[0].x + points[9].x) / 2,
  y: (points[0].y + points[9].y) / 2,
});
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class HandIdentity {
  constructor() { this.reset(); }

  reset() { this.lock = null; }

  select(landmarks = [], handedness = [], preferred = 'any', time = 0) {
    const hands = landmarks.map((points, index) => ({
      points, name: physicalHand(handedness[index]?.[0]?.categoryName), position: position(points),
    })).filter(hand => preferred === 'any' || hand.name === preferred);
    if (!hands.length) return null;
    const lock = this.lock;
    const continuous = lock && time - lock.time <= 240;
    const matching = continuous
      ? hands.filter(hand => distance(hand.position, lock.position) <= .21
        && (hand.name === lock.name || hand.name === 'Unknown' || lock.name === 'Unknown'))
      : hands;
    if (!matching.length) return null;
    const reference = continuous ? lock.position : { x: .5, y: .5 };
    matching.sort((a, b) => distance(a.position, reference) - distance(b.position, reference));
    const hand = matching[0];
    const changed = Boolean(lock && !continuous && (
      hand.name !== lock.name || distance(hand.position, lock.position) > .21));
    this.lock = { ...hand, time, name: continuous && lock.name !== 'Unknown' ? lock.name : hand.name };
    return { ...hand, name: this.lock.name, changed };
  }
}
