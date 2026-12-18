import { FILTER_SETTINGS, LandmarkFilter, imagePoints, indexPose, motionFeatures, palmCenter, palmSize, pinchMetrics } from './gesture-signal.js';

export const OPTIMIZED_SETTINGS = Object.freeze({
  filter: 'one-euro', filterSettings: FILTER_SETTINGS, distanceMode: 'adaptive', swipeDistance: .13, referencePalm: .15,
  minDistance: .045, maxDistance: .23, minVelocity: .14, maxVelocity: 3.5,
  swipeMinDuration: 65, swipeMaxDuration: 590, verticalTolerance: .62,
  directionConsistency: .72, straightness: .76, neutralZone: .025, returnZone: .06,
  stillSpeed: .20, stillDuration: 105, poseStableMs: 45, poseGraceMs: 95, anchorRefreshMs: 110, scaleTimeConstantMs: 110,
  dropoutGrace: 160, releaseStableMs: 45, pinchStableMs: 45,
  pinchRatio: .30, releaseRatio: .42, rearmCooldownMs: 0,
});

export const REJECTION_TEXT = Object.freeze({
  'no-hand': '請將手移入畫面。',
  'tracking-lost': '追蹤中斷，暫停判斷。',
  'reacquired': '已重新追蹤，正在確認手勢。',
  'invalid-index': '伸出食指並自然彎曲其他手指。',
  'pose-stabilizing': '請短暫保持姿勢。',
  'insufficient-motion': '請繼續水平滑動。',
  'vertical-motion': '移動太斜，請水平滑動。',
  'too-slow': '滑動太慢，請重新開始。',
  'too-fast': '動作太快，請重新操作。',
  'unstable-direction': '請保持同一方向滑動。',
  'incomplete': '動作中斷，請重新開始。',
  'waiting-return': '請移回起點附近並停穩。',
  'waiting-release': '請放開拇指與食指。',
  'pinch-not-active': '先捏合拇指與食指。',
  'ambiguous-pinch': '請維持捏合或確實放開。',
  'rearm-interval': '等待重新啟動。',
  'disabled': '手勢控制已停用。',
});

const positionWithTime = (point, time, scale) => ({ ...point, time, scale });
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const lockedFlick = state => state === 'RETURNING' || state === 'EXECUTED';
const lockedPinch = state => state === 'WAIT_RELEASE' || state === 'EXECUTED';

export class OptimizedRecognizer {
  constructor(mode, config = {}) {
    this.mode = mode;
    this.configure(config);
  }

  configure(config) {
    this.config = { ...OPTIMIZED_SETTINGS, ...config };
    this.config.releaseRatio = Math.max(this.config.releaseRatio, this.config.pinchRatio + .05);
    this.filter = new LandmarkFilter(this.config.filter, { ...FILTER_SETTINGS, ...this.config.filterSettings });
    this.reset();
  }

  reset() {
    this.filter.reset();
    this.state = this.mode === 'pinch' ? 'IDLE' : 'RESET';
    this.tracking = 'LOST';
    this.lastSeen = null;
    this.lastTime = -Infinity;
    this.origin = null;
    this.path = [];
    this.poseSince = null;
    this.lastValidPose = null;
    this.releaseSince = null;
    this.stillSince = null;
    this.neutralSince = null;
    this.returnPrevious = null;
    this.readyAfter = -Infinity;
    this.direction = 0;
    this.scale = null;
    this.debug = null;
  }

  requireRelease() {
    this.reset();
    this.state = 'WAIT_RELEASE';
  }

  result(reason, command = null) {
    if (this.debug) {
      this.debug.state = this.state;
      this.debug.tracking = this.tracking;
      this.debug.origin = this.origin;
      this.debug.reason = reason;
      this.debug.threshold = this.origin ? this.threshold(this.origin.scale) : null;
      this.debug.poseDuration = this.poseSince === null ? 0 : this.lastTime - this.poseSince;
    }
    return {
      command, state: this.state, reason,
      gesture: command ? (command === 'next' ? '向右滑動' : '向左滑動')
        : REJECTION_TEXT[reason] ?? (this.state === 'ARMED' ? '保持捏合並水平滑動。' : '已就緒。'),
    };
  }

  threshold(scale) {
    const cfg = this.config;
    const factor = cfg.distanceMode === 'fixed' || !scale ? 1 : clamp(scale / cfg.referencePalm, .55, 1.35);
    return clamp(cfg.swipeDistance * factor, cfg.minDistance, cfg.maxDistance);
  }

  clearTrajectory() {
    this.path = [];
    this.origin = null;
    this.direction = 0;
  }

  recover(time, longLoss) {
    this.filter.reset();
    this.poseSince = null;
    this.lastValidPose = null;
    this.releaseSince = null;
    this.stillSince = null;
    this.neutralSince = null;
    this.returnPrevious = null;
    this.scale = null;
    if (this.mode === 'pinch') {
      if (lockedPinch(this.state) || (longLoss && this.state === 'ARMED')) this.state = 'WAIT_RELEASE';
      this.clearTrajectory();
    } else if (!lockedFlick(this.state)) {
      this.state = 'RESET';
      this.clearTrajectory();
    }
    this.lastSeen = time;
  }

  update(landmarks, time, enabled = true, frame = {}) {
    if (!enabled) {
      this.debug = null;
      return this.result('disabled');
    }
    if (time <= this.lastTime) return this.result('reacquired');
    this.lastTime = time;
    if (!landmarks?.length) {
      const gap = this.lastSeen === null ? Infinity : time - this.lastSeen;
      const previousTracking = this.tracking;
      this.tracking = gap <= this.config.dropoutGrace ? 'TEMPORARILY_LOST' : 'LOST';
      this.debug = frame.debug ? {} : null;
      if (this.tracking === 'LOST' && previousTracking !== 'LOST' && this.lastSeen !== null) {
        this.recover(this.lastSeen, true);
      }
      return this.result(this.lastSeen === null ? 'no-hand' : 'tracking-lost');
    }

    const gap = this.lastSeen === null ? 0 : time - this.lastSeen;
    const interrupted = this.lastSeen !== null
      && (['TEMPORARILY_LOST', 'LOST'].includes(this.tracking) || gap > this.config.dropoutGrace);
    if (interrupted) this.recover(time, gap > this.config.dropoutGrace);
    this.lastSeen = time;
    this.tracking = interrupted ? 'REACQUIRED' : 'TRACKED';
    const points = imagePoints(landmarks, frame.width, frame.height);
    const filtered = this.filter.update(points, time);
    const raw = palmCenter(points);
    const current = palmCenter(filtered);
    const observedScale = palmSize(points);
    this.scale = this.scale === null ? observedScale
      : this.scale + (observedScale - this.scale) * (1 - Math.exp(-gap / this.config.scaleTimeConstantMs));
    const pointing = indexPose(points, this.lastValidPose !== null);
    const pinch = pinchMetrics(points, this.origin?.scale || this.scale);
    const sample = positionWithTime(current, time, this.scale);
    this.debug = frame.debug ? { raw, current, rawLandmarks: points, filteredLandmarks: filtered,
      scale: this.scale, pointing, pinch, features: null } : null;
    if (interrupted) {
      if (this.state === 'ARMED') {
        this.origin = sample;
      }
      return this.result('reacquired');
    }

    return this.mode === 'pinch' ? this.updatePinch(sample, pinch.ratio) : this.updateFlick(sample, pointing);
  }

  evaluate(sample) {
    const cfg = this.config;
    this.path.push(sample);
    const features = motionFeatures(this.origin, this.path, sample, sample.time);
    if (this.debug) this.debug.features = features;
    if (features.duration > cfg.swipeMaxDuration) return ['too-slow', features];
    if (features.vertical > cfg.neutralZone + Math.abs(features.dx) * cfg.verticalTolerance) return ['vertical-motion', features];
    if (Math.abs(features.velocity) > cfg.maxVelocity) return ['too-fast', features];
    if (Math.abs(features.dx) < this.threshold(this.origin.scale) || features.duration < cfg.swipeMinDuration) return ['insufficient-motion', features];
    if (Math.abs(features.velocity) < cfg.minVelocity) return ['too-slow', features];
    if (features.direction < cfg.directionConsistency || features.straightness < cfg.straightness) return ['unstable-direction', features];
    return [null, features];
  }

  updateFlick(sample, pointing) {
    const cfg = this.config;
    const { time } = sample;

    if (lockedFlick(this.state)) {
      this.state = 'RETURNING';
      const within = Math.hypot(sample.x - this.origin.x, sample.y - this.origin.y) <= cfg.returnZone;
      const previous = this.returnPrevious;
      this.returnPrevious = sample;
      const speed = previous ? Math.hypot(sample.x - previous.x, sample.y - previous.y) * 1000 / (time - previous.time) : Infinity;
      // A deliberate neutral pose offers a way to reposition after tracking loss.
      this.neutralSince = pointing ? null : this.neutralSince ?? time;
      this.stillSince = within && speed <= cfg.stillSpeed ? this.stillSince ?? time : null;
      const settledAtStart = this.stillSince !== null && time - this.stillSince >= cfg.stillDuration;
      const deliberateNeutral = this.neutralSince !== null && time - this.neutralSince >= cfg.stillDuration + cfg.poseGraceMs;
      if (settledAtStart || deliberateNeutral) {
        this.clearTrajectory();
        this.stillSince = null;
        this.neutralSince = null;
        this.poseSince = null;
        this.state = 'RESET';
        this.readyAfter = time + cfg.rearmCooldownMs;
        return this.result(null);
      }
      return this.result('waiting-return');
    }

    if (!pointing) {
      this.poseSince = null;
      if (this.lastValidPose === null || time - this.lastValidPose > cfg.poseGraceMs) {
        this.state = 'RESET';
        this.clearTrajectory();
        this.lastValidPose = null;
      }
      return this.result('invalid-index');
    }
    this.lastValidPose = time;
    this.poseSince ??= time;
    if (time < this.readyAfter) return this.result('rearm-interval');
    if (this.state === 'RESET') {
      this.origin ??= sample;
      if (time - this.poseSince < cfg.poseStableMs) return this.result('pose-stabilizing');
      this.state = 'READY';
    }
    const dx = sample.x - this.origin.x;
    const elapsed = time - this.origin.time;
    if (this.state === 'READY' && Math.abs(dx) < cfg.neutralZone) {
      if (elapsed > cfg.anchorRefreshMs || Math.abs(sample.y - this.origin.y) > cfg.neutralZone) {
        this.origin = sample;
        this.path = [];
      }
      return this.result(null);
    }

    if (this.state === 'READY') this.direction = Math.sign(dx);
    this.state = 'SWIPING';
    if (dx * this.direction <= cfg.neutralZone * .5) {
      this.state = 'RETURNING';
      return this.result('incomplete');
    }
    const [reason, features] = this.evaluate(sample);
    if (!reason) {
      this.state = 'EXECUTED';
      return this.result(null, features.dx < 0 ? 'next' : 'previous');
    }
    if (['too-fast', 'too-slow', 'vertical-motion', 'unstable-direction'].includes(reason)) this.state = 'RETURNING';
    return this.result(reason);
  }

  updatePinch(sample, ratio) {
    const cfg = this.config;
    const { time } = sample;
    if (ratio === null) return this.result('ambiguous-pinch');

    if (ratio >= cfg.releaseRatio) {
      this.poseSince = null;
      this.releaseSince ??= time;
      if (time - this.releaseSince < cfg.releaseStableMs) return this.result('waiting-release');
      if (this.state !== 'IDLE') this.readyAfter = time + cfg.rearmCooldownMs;
      this.clearTrajectory();
      this.state = 'IDLE';
      return this.result('pinch-not-active');
    }
    this.releaseSince = null;
    if (lockedPinch(this.state)) {
      this.state = 'WAIT_RELEASE';
      return this.result('waiting-release');
    }

    if (this.state === 'IDLE') {
      if (time < this.readyAfter) return this.result('rearm-interval');
      if (ratio > cfg.pinchRatio) {
        this.clearTrajectory();
        this.poseSince = null;
        return this.result('pinch-not-active');
      }
      this.poseSince ??= time;
      this.origin ??= sample;
      if (time - this.poseSince < cfg.pinchStableMs) return this.result('pose-stabilizing');
      this.state = 'ARMED';
      return this.result(null);
    }

    this.origin ??= sample;
    if (!this.path.length && Math.abs(sample.x - this.origin.x) < cfg.neutralZone) {
      if (time - this.origin.time > cfg.anchorRefreshMs) this.origin = sample;
      return this.result(null);
    }
    const [reason, features] = this.evaluate(sample);
    if (!reason) {
      this.state = 'EXECUTED';
      return this.result(null, features.dx < 0 ? 'next' : 'previous');
    }
    if (['too-fast', 'too-slow', 'vertical-motion', 'unstable-direction'].includes(reason)) this.state = 'WAIT_RELEASE';
    return this.result(reason);
  }
}
