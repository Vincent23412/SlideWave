export const GESTURE_CONFIG = Object.freeze({
  swipeDistance: 0.13,
  swipeMinDuration: 180,
  swipeMaxDuration: 950,
  swipeNeutralDistance: 0.07,
  cooldown: 500,
  palmHold: 1200,
  historyWindow: 1050,
  maxSamples: 24,
  stabilityRatio: 0.55,
  dropoutGrace: 140,
});

const fingerExtended = (tip, pip, landmarks) => landmarks[tip].y < landmarks[pip].y;

export function isOpenPalm(landmarks) {
  if (!landmarks || landmarks.length < 21) return false;
  const fingers = [[8, 6], [12, 10], [16, 14], [20, 18]];
  return fingers.every(([tip, pip]) => fingerExtended(tip, pip, landmarks)) &&
    Math.abs(landmarks[4].x - landmarks[2].x) > 0.08;
}

export function isIndexPointing(landmarks) {
  if (!landmarks || landmarks.length < 21) return false;
  return fingerExtended(8, 6, landmarks) &&
    !fingerExtended(12, 10, landmarks) && !fingerExtended(16, 14, landmarks) &&
    !fingerExtended(20, 18, landmarks);
}

export class GestureRecognizer {
  constructor(config = {}) {
    this.config = { ...GESTURE_CONFIG, ...config };
    this.samples = [];
    this.cooldownUntil = 0;
    this.palmSince = null;
    this.palmLatched = false;
    this.neutralSince = null;
    this.swipeLatched = false;
    this.swipeNeutralSince = null;
    this.lastSeenAt = null;
    this.lastPointingAt = null;
    this.smoothedX = null;
    this.lastGesture = '等待手勢';
  }

  reset() {
    this.samples = [];
    this.palmSince = null;
    this.palmLatched = false;
    this.neutralSince = null;
    this.swipeLatched = false;
    this.swipeNeutralSince = null;
    this.lastSeenAt = null;
    this.lastPointingAt = null;
    this.smoothedX = null;
    this.lastGesture = '等待手勢';
  }

  update(landmarks, now = performance.now(), enabled = true) {
    if (!landmarks?.length) {
      if (this.lastSeenAt !== null && now - this.lastSeenAt <= this.config.dropoutGrace) {
        this.lastGesture = '追蹤中…';
        return { command: null, gesture: this.lastGesture, state: 'RECOGNIZING' };
      }
      this.samples = [];
      this.palmSince = null;
      this.neutralSince = null;
      this.swipeLatched = false;
      this.swipeNeutralSince = null;
      this.lastSeenAt = null;
      this.lastPointingAt = null;
      this.smoothedX = null;
      this.lastGesture = '未偵測到手部';
      return { command: null, gesture: this.lastGesture, state: now < this.cooldownUntil ? 'COOLDOWN' : (enabled ? 'READY' : 'DISABLED') };
    }
    this.lastSeenAt = now;

    const wrist = landmarks[0];
    const middleMcp = landmarks[9];
    const center = { x: (wrist.x + middleMcp.x) / 2, y: (wrist.y + middleMcp.y) / 2 };
    const palm = isOpenPalm(landmarks);

    // Palm hold has priority and clears swipe history to prevent conflicts.
    if (palm) {
      this.samples = [];
      this.smoothedX = null;
      this.neutralSince = null;
      this.palmSince ??= now;
      this.lastGesture = '張開手掌';
      if (!this.palmLatched && now - this.palmSince >= this.config.palmHold && now >= this.cooldownUntil) {
        this.palmLatched = true;
        this.cooldownUntil = now + this.config.cooldown;
        return { command: 'toggle', gesture: '張開手掌 · 控制狀態已切換', state: 'COOLDOWN' };
      }
      return { command: null, gesture: `${this.lastGesture} · ${Math.min(1, (now - this.palmSince) / this.config.palmHold)}`, state: 'RECOGNIZING' };
    }

    // Require a brief neutral pose before the same held gesture can re-arm.
    this.palmSince = null;
    if (this.palmLatched) {
      this.neutralSince ??= now;
      if (now - this.neutralSince < 180) return { command: null, gesture: '請回到中立姿勢', state: 'RECOGNIZING' };
      this.palmLatched = false;
    }
    this.neutralSince = null;

    const pointing = isIndexPointing(landmarks);
    if (this.swipeLatched) {
      this.samples = [];
      this.smoothedX = null;
      if (pointing) {
        this.swipeNeutralSince = null;
        return { command: null, gesture: '已翻頁，收回食指再揮', state: 'RECOGNIZING' };
      }
      this.swipeNeutralSince ??= now;
      if (now - this.swipeNeutralSince < 250) {
        return { command: null, gesture: '請先收回食指', state: 'RECOGNIZING' };
      }
      this.swipeLatched = false;
      this.swipeNeutralSince = null;
      this.lastPointingAt = null;
    }

    if (now < this.cooldownUntil) return { command: null, gesture: '冷卻中', state: 'COOLDOWN' };
    if (!enabled) {
      this.samples = [];
      this.lastGesture = '手勢控制已停用';
      return { command: null, gesture: this.lastGesture, state: 'DISABLED' };
    }

    if (!pointing) {
      if (this.lastPointingAt !== null && now - this.lastPointingAt <= this.config.dropoutGrace) {
        return { command: null, gesture: '追蹤中…', state: 'RECOGNIZING' };
      }
      this.samples = [];
      this.smoothedX = null;
      this.lastPointingAt = null;
      this.lastGesture = '等待手勢';
      return { command: null, gesture: this.lastGesture, state: 'READY' };
    }

    this.lastPointingAt = now;
    this.smoothedX = this.smoothedX === null ? center.x : this.smoothedX * 0.45 + center.x * 0.55;
    this.samples.push({ x: this.smoothedX, y: center.y, t: now });
    this.samples = this.samples.filter((sample) => now - sample.t <= this.config.historyWindow).slice(-this.config.maxSamples);
    const first = this.samples[0];
    const dx = center.x - first.x;
    const duration = now - first.t;
    this.lastGesture = Math.abs(dx) > 0.035 ? (dx < 0 ? '向右揮手' : '向左揮手') : '食指已就位';
    if (duration < this.config.swipeMinDuration || duration > this.config.swipeMaxDuration || Math.abs(dx) < this.config.swipeDistance) {
      return { command: null, gesture: this.lastGesture, state: 'RECOGNIZING' };
    }

    const direction = dx < 0 ? -1 : 1;
    const deltas = this.samples.slice(1).map((sample, index) => sample.x - this.samples[index].x);
    const aligned = deltas.filter((delta) => Math.sign(delta) === direction).length / Math.max(1, deltas.length);
    if (aligned < this.config.stabilityRatio) return { command: null, gesture: '動作不穩定，請重試', state: 'RECOGNIZING' };

    this.cooldownUntil = now + this.config.cooldown;
    this.samples = [];
    this.swipeLatched = true;
    this.swipeNeutralSince = null;
    const command = dx < 0 ? 'next' : 'previous'; // Preview is mirrored; invert screen-space direction.
    return { command, gesture: command === 'next' ? '向右揮手' : '向左揮手', state: 'COOLDOWN' };
  }
}
