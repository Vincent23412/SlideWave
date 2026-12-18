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

// Original index-finger swipe recognizer retained unchanged for the HCI baseline.
export class BaselineRecognizer {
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
// Backward-compatible name used by the original recognizer tests.
export const GestureRecognizer = BaselineRecognizer;

const centerOfPalm = (landmarks) => ({
  x: (landmarks[0].x + landmarks[9].x) / 2,
  y: (landmarks[0].y + landmarks[9].y) / 2,
});

export class FlickReturnRecognizer {
  constructor(config = {}) {
    this.config = { ...GESTURE_CONFIG, returnDistance: 0.065, stillSpeed: 0.00012, stillDuration: 180, rearmCooldownMs: 0, ...config };
    this.reset();
  }
  reset() { this.state = 'RESET'; this.origin = null; this.samples = []; this.stillSince = null; this.readyAfter = 0; this.swipeDirection = 0; this.lastGesture = '等待手勢'; }
  update(landmarks, now = performance.now(), enabled = true) {
    if (!enabled) { this.reset(); return { command: null, gesture: '手勢控制已停用', state: 'DISABLED' }; }
    if (!landmarks?.length) {
      this.reset();
      return { command: null, gesture: '追蹤中斷，已安全重置', state: 'RESET' };
    }
    if (!isIndexPointing(landmarks)) {
      if (this.state === 'READY' || this.state === 'RESET') return { command: null, gesture: '等待食指', state: this.state };
      return { command: null, gesture: '請保持食指伸出並返回起點', state: this.state };
    }
    const p = centerOfPalm(landmarks);
    if (this.state === 'RESET') { if(now<this.readyAfter)return {command:null,gesture:'重新啟動間隔中',state:'RESET'};this.origin = p; this.samples = [{ ...p, t: now }]; this.state = 'READY'; }
    if (this.state === 'READY' || this.state === 'SWIPING') {
      this.samples.push({ ...p, t: now });
      this.samples = this.samples.filter(s => now - s.t <= this.config.historyWindow).slice(-this.config.maxSamples);
      const start = this.samples[0], dx = p.x - start.x, dt = now - start.t;
      if (this.state === 'SWIPING' && this.swipeDirection && dx * this.swipeDirection < -0.015) {
        this.state='READY';this.swipeDirection=0;this.samples=[{...p,t:now}];
        return {command:null,gesture:'動作已返回起點，重新就位',state:this.state};
      }
      if (this.state === 'SWIPING' && Math.abs(dx) < 0.025) {
        this.state='READY';this.swipeDirection=0;this.samples=[{...p,t:now}];
        return {command:null,gesture:'已回到滑動起點',state:this.state};
      }
      if (this.state === 'READY' && Math.abs(dx) >= 0.035) { this.state = 'SWIPING'; this.swipeDirection=Math.sign(dx); }
      if (this.state === 'SWIPING' && dt > this.config.swipeMaxDuration) {
        this.origin=start;this.state='RETURNING';this.samples=[{...p,t:now}];
        return {command:null,gesture:'滑動逾時，請回到起始位置',state:this.state};
      }
      if (dt >= this.config.swipeMinDuration && dt <= this.config.swipeMaxDuration && Math.abs(dx) >= this.config.swipeDistance) {
        const deltas = this.samples.slice(1).map((s, i) => s.x - this.samples[i].x);
        const aligned = deltas.filter(d => Math.sign(d) === Math.sign(dx)).length / Math.max(1, deltas.length);
        if (aligned >= this.config.stabilityRatio) {
          this.origin = start;
          this.state = 'EXECUTED'; this.samples = [{ ...p, t: now }];
          return { command: dx < 0 ? 'next' : 'previous', gesture: dx < 0 ? '向右揮動 · 下一頁' : '向左揮動 · 上一頁', state: this.state };
        }
      }
      return { command: null, gesture: this.state === 'SWIPING' ? '滑動辨識中' : '食指已就位', state: this.state };
    }
    if (this.state === 'EXECUTED') this.state = 'RETURNING';
    if (this.state === 'RETURNING') {
      const distance = Math.hypot(p.x - this.origin.x, p.y - this.origin.y);
      const prev = this.samples.at(-1), speed = prev ? Math.hypot(p.x - prev.x, p.y - prev.y) / Math.max(1, now - prev.t) : Infinity;
      this.samples.push({ ...p, t: now }); this.samples = this.samples.slice(-4);
      if (distance <= this.config.returnDistance && speed <= this.config.stillSpeed) {
        this.stillSince ??= now;
        if (now - this.stillSince >= this.config.stillDuration) { this.state = 'RESET'; this.origin = p; this.samples = []; this.stillSince = null; this.readyAfter=now+this.config.rearmCooldownMs; return { command: null, gesture: '已回到原位 · 可再次揮動', state: this.state }; }
      } else this.stillSince = null;
      return { command: null, gesture: distance <= this.config.returnDistance ? '回到原位，請稍停' : '返回起始位置', state: this.state };
    }
    return { command: null, gesture: '準備再次揮動', state: this.state };
  }
}

export class PinchSwipeRecognizer {
  constructor(config = {}) { this.config = { pinchRatio: 0.30, releaseRatio: 0.42, pinchStableMs: 80, swipeDistance: 0.13, dropoutGrace: 180, rearmCooldownMs: 0, ...config };this.config.releaseRatio=Math.max(this.config.releaseRatio,Math.min(.55,this.config.pinchRatio+.05)); this.reset(); }
  reset() { this.active = false; this.executed = false; this.blockedUntilRelease = false; this.startX = null; this.lastX = null; this.pinchSince = null; this.lastSeen = null; this.idleSince = 0; this.lastGesture = '等待捏合'; }
  requireRelease() { this.reset(); this.blockedUntilRelease = true; }
  update(landmarks, now = performance.now(), enabled = true) {
    if (!enabled) { this.reset(); return { command: null, gesture: '手勢控制已停用', state: 'DISABLED' }; }
    if (!landmarks?.length || landmarks.length < 21) { if (this.active && this.lastSeen !== null && now-this.lastSeen <= this.config.dropoutGrace) return {command:null,gesture:'追蹤短暫中斷，請保持捏合',state:'ARMED'}; const hadActivePinch=this.active; this.reset(); if(hadActivePinch)this.blockedUntilRelease=true; return { command: null, gesture: '未偵測到手部 · 請放開後重新捏合', state: 'IDLE' }; }
    this.lastSeen = now;
    const distance = Math.hypot(landmarks[4].x-landmarks[8].x, landmarks[4].y-landmarks[8].y);
    const palmWidth = Math.hypot(landmarks[5].x-landmarks[17].x, landmarks[5].y-landmarks[17].y);
    if (!palmWidth) return {command:null,gesture:'手掌姿勢不清楚',state:this.active?'ARMED':'IDLE'};
    const ratio = distance / palmWidth;
    if(this.blockedUntilRelease){if(ratio>=this.config.releaseRatio){this.blockedUntilRelease=false;this.idleSince=now;return {command:null,gesture:'已確認放開，可再次捏合',state:'IDLE'};}return {command:null,gesture:'追蹤恢復，請先放開捏合',state:'WAIT_RELEASE'};}
    const pinched = this.active ? ratio < this.config.releaseRatio : ratio < this.config.pinchRatio;
    const x = (landmarks[0].x + landmarks[9].x) / 2;
    if (!pinched) { this.reset();this.idleSince=now; return { command: null, gesture: '已放開捏合', state: 'IDLE' }; }
    if(now-this.idleSince<this.config.rearmCooldownMs)return {command:null,gesture:'重新啟動間隔中',state:'IDLE'};
    if (!this.active) { this.pinchSince ??= now; if(now-this.pinchSince < this.config.pinchStableMs) return {command:null,gesture:'確認捏合…',state:'IDLE'}; this.active = true; this.executed = false; this.startX = x; this.lastX = x; return { command: null, gesture: '捏合已啟動，移動以翻頁', state: 'ARMED' }; }
    const dx = x - this.startX; this.lastX = x;
    if (!this.executed && Math.abs(dx) >= this.config.swipeDistance) { this.executed = true; const command = dx < 0 ? 'next' : 'previous'; return { command, gesture: command === 'next' ? '捏合向右 · 下一頁' : '捏合向左 · 上一頁', state: 'EXECUTED' }; }
    return { command: null, gesture: this.executed ? '本次捏合已翻頁，請放開' : '捏合滑動中', state: this.executed ? 'WAIT_RELEASE' : 'ARMED' };
  }
}
