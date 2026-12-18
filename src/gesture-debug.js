import { indexPose, imagePoints, palmCenter, palmSize, pinchMetrics } from './gesture-signal.js';
import { MAX_RECORDED_FRAMES, RECORDING_VERSION, replay, stationaryJitter, validateRecording } from './gesture-replay.js';
import { isIndexPointing } from './gesture-recognizer.js';

const precision = (value, n = 2) => Number.isFinite(value) ? value.toFixed(n) : '—';
const position = point => point ? `${precision(point.x, 3)}, ${precision(point.y, 3)}` : '—';

export class GestureDebug {
  constructor(panel, resetRecognition) {
    this.panel = panel;
    this.profile = new Map();
    this.recording = null;
    this.latest = null;
    this.trail = [];
    this.lastDraw = -Infinity;
    this.canvas = panel.querySelector('canvas');
    this.output = panel.querySelector('pre');
    this.message = panel.querySelector('[role="status"]');
    this.recordButton = panel.querySelector('#gesture-record');
    this.exportButton = panel.querySelector('#gesture-record-export');
    this.annotated = panel.querySelector('#gesture-fully-annotated');
    this.replayPosition = panel.querySelector('#gesture-replay-position');
    this.replayPosition.addEventListener('input', () => this.drawReplayFrame());
    panel.querySelector('#gesture-stationary-start').addEventListener('click', () => this.markStationary(false));
    panel.querySelector('#gesture-stationary-end').addEventListener('click', () => this.markStationary(true));
    panel.querySelector('#gesture-live').addEventListener('click', () => {
      this.replayFrames = null;
      this.replayPosition.hidden = true;
      this.trail = [];
      this.message.textContent = '已返回即時診斷。';
    });
    this.recordButton.addEventListener('click', () => {
      if (this.recording?.active) this.stopRecording();
      else if (this.latest?.live) {
        resetRecognition();
        this.startRecording();
      }
      else this.message.textContent = '請先開啟攝影機並等待推論。';
    });
    panel.querySelectorAll('[data-expected]').forEach(button => button.addEventListener('click', () => {
      if (!this.recording?.active) return;
      const time = performance.now() - this.recording.startedAt;
      this.recording.data.expected.push({ time, command: button.dataset.expected });
      this.message.textContent = `已標記 ${button.textContent}（${precision(time, 0)} ms）。`;
    }));
    this.exportButton.addEventListener('click', () => this.exportRecording());
    panel.querySelector('#gesture-record-import').addEventListener('change', event => this.importRecording(event));
    panel.querySelector('#gesture-replay').addEventListener('click', () => this.runReplay());
  }

  get active() { return !this.panel.hidden && this.panel.open; }

  setVisible(visible) {
    this.panel.hidden = !visible;
    this.panel.open = visible;
    if (!visible) this.stopRecording();
    this.clearFrame();
    this.profile.clear();
    this.replayFrames = null;
    this.replayPosition.hidden = true;
  }

  clearFrame() { this.latest = null; this.trail = []; }

  observe(key, value) {
    if (!this.active || !Number.isFinite(value)) return;
    if (!this.profile.has(key)) this.profile.set(key, []);
    const series = this.profile.get(key);
    series.push(value);
    if (series.length > 180) series.shift();
  }

  startRecording() {
    const { mode, pipeline, configuration, delegate, initialReleaseRequired } = this.latest;
    this.recording = {
      active: true, startedAt: performance.now(),
      data: { version: RECORDING_VERSION, source: 'webcam-landmarks', mode, pipeline, configuration,
        recognitionVersion: pipeline === 'optimized' ? 1 : 0,
        initialReleaseRequired, delegate, frames: [], expected: [] },
    };
    this.annotated.checked = false;
    this.replayFrames = null;
    this.replayPosition.hidden = true;
    this.recordButton.textContent = '停止錄製';
    this.exportButton.disabled = true;
    this.message.textContent = '正在記錄 Landmark。時間標記請在開始滑動前按下。';
  }

  stopRecording() {
    if (!this.recording?.active) return;
    this.recording.active = false;
    this.recordButton.textContent = '開始錄製';
    this.exportButton.disabled = !this.recording.data.frames.length;
    this.message.textContent = `已保留 ${this.recording.data.frames.length} 影格，可匯出或重播。`;
  }

  capture(frame, meta, outcome, snapshot) {
    if (!this.active) return;
    this.latest = { ...meta, live: true };
    if (this.replayFrames) return null;
    if (frame.identityChanged || frame.resetBefore) this.trail = [];
    const points = snapshot || this.measureRaw(frame, meta);
    this.addTrail(points);
    const pending = this.recording;
    if (pending?.active && frame.time >= pending.startedAt) {
      if (pending.data.frames.length >= MAX_RECORDED_FRAMES) this.stopRecording();
      else pending.data.frames.push({ ...frame, time: frame.time - pending.startedAt,
        tracking: points.tracking ?? (frame.points ? 'TRACKED' : 'LOST'), result: outcome, executedCommand: null });
    }
    if (frame.time - this.lastDraw >= 125) {
      this.lastDraw = frame.time;
      this.render(meta, outcome, points, frame);
      this.draw(points, meta.configuration.optimized, frame);
    }
    return pending?.active ? pending.data.frames.at(-1) : null;
  }

  measureRaw(frame, meta) {
    if (!frame.points) return {};
    const points = imagePoints(frame.points, frame.width, frame.height);
    const scale = palmSize(points);
    const raw = palmCenter(points);
    return {
      raw, current: raw, scale,
      pointing: meta.pipeline === 'legacy' ? isIndexPointing(frame.points) : indexPose(points),
      pinch: pinchMetrics(points, scale),
      threshold: meta.mode === 'baseline' ? .13 : meta.configuration.swipeDistance,
    };
  }

  addTrail(points) {
    this.trail.push(points.raw && points.current ? [points.raw, points.current] : null);
    if (this.trail.length > 90) this.trail.shift();
  }

  render(meta, outcome, points, frame) {
    const m = points.features ?? {};
    const lines = [
      `模式 ${meta.mode} / ${meta.pipeline} · ${meta.delegate ?? '—'}`,
      `操作手 ${frame.hand ?? '—'} · 追蹤 ${points.tracking ?? (frame.points ? 'TRACKED' : 'LOST')}`,
      `狀態 ${outcome.state} · 食指姿態 ${points.pointing === undefined ? '—' : points.pointing ? '符合' : '不符合'}`,
      `捏合距離 ${precision(points.pinch?.gap, 3)} · 掌尺度比 ${precision(points.pinch?.ratio)} · 掌尺度 ${precision(points.scale, 3)}`,
      `原始 ${position(points.raw)} · 平滑 ${position(points.current)}`,
      `ΔX ${precision(m.dx, 3)} · ΔY ${precision(m.dy, 3)} · 速度 ${precision(m.velocity)}/s`,
      `耗時 ${precision(m.duration, 0)} ms · 姿態維持 ${precision(points.poseDuration, 0)} ms`,
      `方向一致性 ${precision(m.direction)} · 直線度 ${precision(m.straightness)}`,
      `觸發門檻 ${precision(points.threshold, 3)} · 結果 ${outcome.command ?? outcome.gesture}`,
      `未觸發原因 ${outcome.reason ?? (outcome.command ? '—' : outcome.gesture)}`,
    ];
    for (const [key, values] of this.profile) {
      const mean = values.reduce((a, b) => a + b, 0) / values.length;
      const sorted = [...values].sort((a, b) => a - b);
      lines.push(`${key} ${precision(mean)} · P95 ${precision(sorted[Math.ceil(sorted.length * .95) - 1])} · n=${values.length}`);
    }
    this.output.textContent = lines.join('\n');
  }

  draw(points, config, frame) {
    const canvas = this.canvas;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;
    const aspect = frame.height / frame.width;
    const x = value => w * (1 - value);
    const y = value => h * value / aspect;
    ctx.clearRect(0, 0, w, h);
    ctx.lineWidth = 1.5;
    for (const [index, color] of ['#8b6778', '#325b75'].entries()) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      let connected = false;
      for (const pair of this.trail) {
        if (!pair) { connected = false; continue; }
        const p = pair[index];
        if (connected) ctx.lineTo(x(p.x), y(p.y));
        else ctx.moveTo(x(p.x), y(p.y));
        connected = true;
      }
      ctx.stroke();
    }
    const current = points.current;
    if (current) {
      ctx.fillStyle = '#325b75';
      ctx.fillRect(x(current.x) - 2, y(current.y) - 2, 4, 4);
    }
    const origin = points.origin;
    if (!origin || !config) return;
    const center = x(origin.x);
    ctx.strokeStyle = '#477054';
    ctx.beginPath();
    ctx.ellipse(center, y(origin.y), config.returnZone * w, config.returnZone * h / aspect, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = '#477054';
    ctx.fillRect(center - 2, y(origin.y) - 2, 4, 4);
    ctx.strokeStyle = '#6b7881';
    for (const [zone, dash] of [[config.neutralZone, [2, 3]], [points.threshold, [5, 3]]]) {
      if (!zone) continue;
      ctx.setLineDash(dash);
      for (const sign of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(center + sign * w * zone, 0); ctx.lineTo(center + sign * w * zone, h); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    if (current && points.features?.dx) {
      ctx.beginPath(); ctx.moveTo(center, y(origin.y)); ctx.lineTo(x(current.x), y(current.y)); ctx.stroke();
    }
  }

  exportRecording() {
    if (!this.recording?.data.frames.length) return;
    const data = { ...this.recording.data, fullyAnnotated: this.annotated.checked };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    Object.assign(document.createElement('a'), { href: url, download: 'slidewave-landmarks.json' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  async importRecording(event) {
    const file = event.target.files[0];
    if (!file) return;
    try {
      if (file.size > 30_000_000) throw new Error('紀錄檔過大。');
      const data = validateRecording(JSON.parse(await file.text()));
      this.stopRecording();
      this.recording = { data, active: false };
      this.annotated.checked = data.fullyAnnotated === true;
      this.exportButton.disabled = false;
      this.message.textContent = `已載入 ${data.frames.length} 影格。`;
    } catch (error) { this.message.textContent = error.message; }
    finally { event.target.value = ''; }
  }

  runReplay() {
    if (this.recording?.active || !this.recording?.data.frames.length) {
      this.message.textContent = '請先停止錄製，或匯入一份紀錄。';
      return;
    }
    const data = { ...this.recording.data, fullyAnnotated: this.annotated.checked };
    const choice = this.panel.querySelector('#gesture-replay-pipeline').value;
    const [pipeline, filter] = choice.split(':');
    this.trail = [];
    const replayFrames = [];
    let keyFrame = 0;
    const result = replay(data, pipeline, filter, {
      onFrame: (frame, outcome, points) => {
        const { rawLandmarks, filteredLandmarks, ...summary } = points;
        replayFrames.push({ frame, outcome, points: summary });
        if (outcome.command) keyFrame = replayFrames.length - 1;
      },
    });
    this.stationaryStart = null;
    this.replayFrames = replayFrames;
    this.replayMeta = { mode: data.mode, pipeline: choice, delegate: 'Replay' };
    this.replayPosition.max = String(replayFrames.length - 1);
    this.replayPosition.value = String(keyFrame || replayFrames.length - 1);
    this.replayPosition.hidden = false;
    this.drawReplayFrame();
    const scores = result.metrics;
    const scoreText = scores ? `TP ${scores.tp} / FP ${scores.fp} / FN ${scores.fn} · Precision ${precision(scores.precision)} · Recall ${precision(scores.recall)} · F1 ${precision(scores.f1)} · 延遲 ${precision(scores.latencyMs)} ms`
      : '確認全段標註後才會計算準確度。';
    const transitionText = result.recordedTransitions ? ` · 原錄製未配對翻頁 ${result.recordedTransitions.fp}` : '';
    this.message.textContent = `重播 ${result.commands.length} 次辨識 · ${scoreText}${transitionText}`;
  }

  drawReplayFrame() {
    const index = Number(this.replayPosition.value);
    const { frame, outcome, points } = this.replayFrames[index];
    this.trail = [];
    for (const entry of this.replayFrames.slice(Math.max(0, index - 89), index + 1)) this.addTrail(entry.points);
    this.draw(points, this.recording.data.configuration?.optimized, frame);
    this.render(this.replayMeta, outcome, points, frame);
    this.output.textContent = `重播時間 ${precision(frame.time, 0)} ms\n` + this.output.textContent;
    const range = this.recording.data.stationaryRange;
    if (range) {
      const stationary = this.replayFrames.filter(({ frame }) => frame.time >= range[0] && frame.time <= range[1]);
      const raw = stationary.map(({ points }) => points.raw).filter(Boolean);
      const filtered = stationary.map(({ points }) => points.current).filter(Boolean);
      this.output.textContent += `\n靜止 RMS · 原始 ${precision(stationaryJitter(raw), 4)} · 平滑 ${precision(stationaryJitter(filtered), 4)}`;
    }
  }

  markStationary(end) {
    if (!this.replayFrames) {
      this.message.textContent = '請先重播，再用時間軸選擇靜止區間。';
      return;
    }
    const time = this.replayFrames[Number(this.replayPosition.value)].frame.time;
    if (!end) {
      this.stationaryStart = time;
      this.message.textContent = `靜止區間從 ${precision(time, 0)} ms 開始。`;
      return;
    }
    if (!Number.isFinite(this.stationaryStart) || time <= this.stationaryStart) {
      this.message.textContent = '請選擇晚於起點的影格。';
      return;
    }
    this.recording.data.stationaryRange = [this.stationaryStart, time];
    this.message.textContent = '已標記靜止區間。';
    this.drawReplayFrame();
  }
}
