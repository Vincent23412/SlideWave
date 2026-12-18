import * as pdfjsLib from 'pdfjs-dist';
import { HandLandmarker } from '@mediapipe/tasks-vision';
import visionWasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import visionWasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import { HandIdentity, HAND_TRACKING_OPTIONS, CAMERA_OPTIONS, physicalHand } from './hand-tracking.js';
import { makeRecognizer } from './gesture-replay.js';
import { OPTIMIZED_SETTINGS } from './optimized-gesture.js';
import { GestureDebug } from './gesture-debug.js';
import { imagePoints, indexPose, palmCenter, pinchMetrics } from './gesture-signal.js';
import { isIndexPointing } from './gesture-recognizer.js';
import { PresentationController } from './presentation-controller.js';
import { readResearchData, writeResearchData } from './research-data.js';
import './style.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

const $ = (selector) => document.querySelector(selector);
const controller = new PresentationController();
const requestedMode = new URLSearchParams(location.search).get('mode');
if (['baseline','flick-return','pinch'].includes(requestedMode)) $('#gesture-mode').value = requestedMode;
const mode = () => $('#gesture-mode').value;
const pipeline = () => mode() === 'baseline' ? 'legacy' : $('#pipeline-setting').value;
const modes = ['baseline', 'flick-return', 'pinch'];
const identity = new HandIdentity();
const debug = new GestureDebug($('#gesture-debug'), () => resetGesture(true));
const optimizable = [...document.querySelectorAll('[data-optimized]')];
let recognizers = {};
let resetBeforeFrame = false;

const activeRecognizer = () => recognizers[mode()];
function resetGesture(requireRelease = false, resetIdentity = true) {
  if (resetIdentity) identity.reset();
  Object.values(recognizers).forEach(recognizer => recognizer.reset());
  if (requireRelease && mode() === 'pinch') activeRecognizer().requireRelease();
  resetBeforeFrame = true;
}
$('#debug-toggle').addEventListener('change', event => {
  debug.setVisible(event.target.checked);
  controller.onRenderTiming = event.target.checked ? ms => debug.observe('PDF 繪製 ms', ms) : null;
  syncTuningControls();
});
const video = $('#camera-video');
const cameraCanvas = $('#landmark-canvas');
const cameraContext = cameraCanvas.getContext('2d');
const landmarkLinks = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
let overlayDrawn = false;
let stream = null;
let landmarker = null;
let cameraFrame = null;
let cameraScheduler = 'raf';
let loopGeneration = 0;
let presentedFrame = null;
let lastInferenceAt = null;
let lastInferenceTimestamp = -Infinity;
let delegate = null;
let inferenceFailures = 0;
const modelCache = new Map();
let gestureEnabled = false;
let lastVideoTime = -1;
let toastTimer;
let gesturePaused = false;
let previousRecognizerState = '';
let calibration = null;
let swipeRange = 0;
let swipeAnchor = null;
const events = [];
function logResearchEvent(eventType, details = {}) {
  const context=JSON.parse(localStorage.getItem('slidewave.activeTask')||'null');
  const data=readResearchData();
  data.events.push({participantId:context?.participantId??'',sessionId:context?.sessionId??'',mode:$('#gesture-mode').value,taskId:context?.taskId??'',trialId:context?.trialId??'',timestamp:new Date().toISOString(),eventType,configuration:currentConfig(),...details});
  writeResearchData(data);
}

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 1500);
}

const gestureLabels = {
  READY: '就緒', IDLE: '待命', SWIPING: '辨識中', RECOGNIZING: '辨識中',
  ARMED: '已啟動', EXECUTED: '已確認', RETURNING: '返回起點', RESET: '重置',
  WAIT_RELEASE: '等待放開', COOLDOWN: '等待重置', TRACKING_LOST: '追蹤中斷',
  OUT_OF_RANGE: '超出範圍', WRONG_HAND: '操作手不符', PAUSED: '已暫停',
  DISABLED: '停用', CAMERA_OFF: '攝影機未啟動', CALIBRATING: '校正中',
};

const gestureState = $('#gesture-state');
const gestureHint = $('#current-gesture');
const fullscreenFeedback = $('#fullscreen-feedback');

function showGestureFeedback(state, hint) {
  const label = gestureLabels[state];
  if (gestureState.dataset.state !== state) {
    gestureState.dataset.state = state;
    gestureState.textContent = label;
  }
  if (gestureHint.textContent !== hint) gestureHint.textContent = hint;

  // In fullscreen, show only the guidance needed to continue using gestures.
  if (document.fullscreenElement) {
    const text = gestureEnabled && state !== 'DISABLED' ? label + ' · ' + hint : '';
    if (fullscreenFeedback.textContent !== text) fullscreenFeedback.textContent = text;
  }
}

const settingsDialog = $('#settings-dialog');
const settingsButton = $('#settings-button');
function openSettings() {
  settingsDialog.showModal();
}
settingsButton.addEventListener('click', openSettings);
if (new URLSearchParams(location.search).get('settings') === '1') {
  openSettings();
  const url = new URL(location.href);
  url.searchParams.delete('settings');
  history.replaceState(null, '', url);
}
settingsDialog.addEventListener('close', () => settingsButton.focus());
document.querySelectorAll('[data-open-pdf]').forEach(button => {
  button.addEventListener('click', () => $('#pdf-input').click());
});

function setCameraStatus(label, state = '') {
  $('#camera-status').innerHTML = `<i></i>${label}`;
  $('#camera-status').className = `status-pill ${state}`;
}

function updatePage({ page, total }) {
  $('#current-page').textContent = page;
  $('#total-pages').textContent = total;
  $('#previous-button').disabled = page <= 1;
  $('#next-button').disabled = page >= total;
  $('#export-button').disabled = events.length === 0;
}

controller.onChange = updatePage;

async function navigate(command, method, gestureState = '') {
  if (!controller.total) {
    events.push({ timestamp: new Date().toISOString(), inputMethod: method, command, success: false, page: 0, gestureState });
    $('#last-command').textContent = '尚未載入 PDF';
    $('#last-time').textContent = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
    $('#export-button').disabled = false;
    notify('請先載入 PDF 簡報');
    return false;
  }
  const pageBefore = controller.page;
  const wasAtBoundary = command === 'next' ? controller.page >= controller.total : controller.page <= 1;
  const moved = command === 'next' ? await controller.next() : await controller.previous();
  const success = Boolean(moved) && !wasAtBoundary;
  const label = command === 'next' ? '下一頁' : '上一頁';
  const timestamp = new Date().toISOString();
  const event = { timestamp, inputMethod: method, command, success, page: controller.page, gestureState };
  events.push(event);
  const activeTask = JSON.parse(localStorage.getItem('slidewave.activeTask') || 'null');
  const mode = method.startsWith('Gesture:') ? method.slice(8) : activeTask?.mode ?? $('#gesture-mode').value;
  const expectedAction = localStorage.getItem('slidewave.expectedPending') === 'true';
  if (expectedAction) localStorage.removeItem('slidewave.expectedPending');
  const research = readResearchData();
  research.events.push({ participantId:activeTask?.participantId??'',sessionId:activeTask?.sessionId??'',mode,taskId:activeTask?.taskId??'',trialId:activeTask?.trialId??'',timestamp,eventType:'command-executed',detectedGesture:`${command}-swipe`,gestureState,executedCommand:command,success,slideBefore:pageBefore,slideAfter:controller.page,expectedAction,configuration:JSON.parse(localStorage.getItem('slidewave.config')||'{}') });
  writeResearchData(research);
  const inputLabel = method.startsWith('Gesture:') ? '手勢' : method === 'Keyboard' ? '鍵盤' : '按鈕';
  $('#last-command').textContent = `${label} · ${inputLabel}${success ? '' : ' · 已到邊界'}`;
  $('#last-time').textContent = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
  $('#export-button').disabled = false;
  if (success && method.startsWith('Gesture:')) notify(`${label} · 第 ${controller.page} 頁`);
  else if (!success && controller.total) notify(command === 'next' ? '已是最後一頁' : '已是第一頁');
  return success;
}

$('#pdf-input').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
    notify('請選擇 PDF 檔案'); event.target.value = ''; return;
  }
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
    await controller.load(pdf);
    $('#file-name').textContent = file.name;
    notify(`已載入 ${pdf.numPages} 張投影片`);
  } catch (error) {
    console.error('PDF load failed', error);
    notify('無法讀取此 PDF，請確認檔案完整且未加密');
  } finally { event.target.value = ''; }
});

$('#previous-button').addEventListener('click', () => navigate('previous', 'Button'));
$('#next-button').addEventListener('click', () => navigate('next', 'Button'));
window.addEventListener('keydown', (event) => {
  if (settingsDialog.open || event.target.closest?.('input, select, textarea, [contenteditable]')) return;
  if (event.key === 'ArrowRight') { event.preventDefault(); navigate('next', 'Keyboard'); }
  if (event.key === 'ArrowLeft') { event.preventDefault(); navigate('previous', 'Keyboard'); }
  if (event.key.toLowerCase() === 'f') toggleFullscreen();
});

function toggleFullscreen() {
  if (!document.fullscreenElement) $('#slide-stage').requestFullscreen?.();
  else document.exitFullscreen?.();
}
$('#fullscreen-button').addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', () => {
  fullscreenFeedback.textContent = '';
  if (controller.pdf) controller.render().catch(console.error);
});

$('#gesture-toggle').addEventListener('change', (event) => {
  gestureEnabled = event.target.checked;
  resetGesture(true);
  showGestureFeedback(gesturePaused ? 'PAUSED' : gestureEnabled ? (stream ? 'READY' : 'CAMERA_OFF') : 'DISABLED', gestureEnabled ? (stream ? '請將手移入畫面。' : '請先開啟攝影機。') : '啟用手勢後可用手部動作翻頁。');
  logResearchEvent('gesture-enable-change',{enabled:gestureEnabled});
});

function updateModeInstruction(){const mode=$('#gesture-mode').value;const copy={baseline:'伸出食指滑動。翻頁後收回食指再操作。張開手掌 1.2 秒可切換手勢控制。', 'flick-return':'伸出食指滑動。翻頁後移回起點並停穩，即可再次操作。',pinch:'捏合拇指與食指，停穩後滑動。放開後可再次操作。'};$('#mode-instruction').textContent=copy[mode];}
updateModeInstruction();
$('#gesture-mode').addEventListener('change', () => {
  updateModeInstruction();
  cancelCalibration();
  debug.stopRecording();
  debug.clearFrame();
  configureRecognizers();
  if (stream) startTracking();
  const state = gesturePaused ? 'PAUSED' : !gestureEnabled ? 'DISABLED' : stream ? 'RESET' : 'CAMERA_OFF';
  showGestureFeedback(state, $('#mode-instruction').textContent);
  logResearchEvent('mode-switch');
});

function currentConfig() {
  const pinchRatio = Number($('#pinch-setting').value);
  const settings = {
    sensitivity: $('#sensitivity').value, hand: $('#hand-choice').value,
    swipeDistance: Number($('#distance-setting').value), swipeMinDuration: Number($('#duration-setting').value),
    pinchRatio, pinchReleaseRatio: Math.max(Number($('#release-setting').value), pinchRatio + .05),
    pinchStableMs: Number($('#stability-setting').value), rearmCooldownMs: Number($('#cooldown-setting').value),
    stabilityRatio: .55, baselineCooldownMs: 500, mirrorDirection: 'visible mirror right maps to next',
    pipeline: pipeline(),
    preferredPipeline: $('#pipeline-setting').value,
    preferredDelegate: $('#delegate-setting').value,
    optimized: { ...OPTIMIZED_SETTINGS },
  };
  for (const input of optimizable) {
    const key = input.dataset.optimized;
    settings.optimized[key] = input.type === 'number'
      ? Math.max(Number(input.min), Math.min(Number(input.max), input.valueAsNumber || OPTIMIZED_SETTINGS[key]))
      : input.value;
  }
  return settings;
}

function configureRecognizers() {
  const config = currentConfig();
  // Preserve the live Baseline instance, including its original cooldown semantics.
  recognizers.baseline ??= makeRecognizer('baseline', 'legacy');
  for (const name of modes.slice(1)) recognizers[name] = makeRecognizer(name, pipeline(), config);
  resetGesture(true);
}
function applyConfig() {
  debug.stopRecording();
  configureRecognizers();
  localStorage.setItem('slidewave.config', JSON.stringify(currentConfig()));
}
$('#pipeline-setting').addEventListener('change', () => { cancelCalibration(); applyConfig(); if (stream) startTracking(); });
$('#delegate-setting').addEventListener('change', () => { applyConfig(); if (stream) startTracking(); });
for (const input of optimizable) input.addEventListener('change', () => {
  if (input.type === 'number') {
    const number = input.valueAsNumber;
    input.value = Math.max(Number(input.min), Math.min(Number(input.max), Number.isFinite(number) ? number : OPTIMIZED_SETTINGS[input.dataset.optimized]));
  }
  applyConfig();
});
$('#hand-choice').addEventListener('change', applyConfig);
$('#sensitivity').addEventListener('change', () => {
  const level = $('#sensitivity').value;
  $('#distance-setting').value = level === 'low' ? .17 : level === 'high' ? .1 : .13;
  $('#distance-value').value = $('#distance-setting').value;
  applyConfig();
});
const sliderSettings = [
  ['swipeDistance', 'distance'], ['swipeMinDuration', 'duration', ' ms'],
  ['pinchRatio', 'pinch'], ['pinchReleaseRatio', 'release'],
  ['pinchStableMs', 'stability', ' ms'], ['rearmCooldownMs', 'cooldown', ' ms'],
];
for (const [key, id, suffix = ''] of sliderSettings) {
  const input = $(`#${id}-setting`);
  input.addEventListener('input', () => {
    if (key === 'pinchRatio' || key === 'pinchReleaseRatio') {
      const minimum = Number($('#pinch-setting').value) + .05;
      const release = $('#release-setting');
      if (Number(release.value) < minimum) release.value = minimum.toFixed(2);
      $('#release-value').value = release.value;
    }
    $(`#${id}-value`).value = input.value + suffix;
    applyConfig();
  });
}
try {
  const saved = JSON.parse(localStorage.getItem('slidewave.config') || 'null');
  if (saved) {
    $('#hand-choice').value = saved.hand ?? 'any';
    $('#sensitivity').value = saved.sensitivity ?? 'default';
    const preferredPipeline = saved.preferredPipeline ?? saved.pipeline;
    if (['legacy', 'optimized'].includes(preferredPipeline)) $('#pipeline-setting').value = preferredPipeline;
    if (saved.preferredDelegate === 'cpu') $('#delegate-setting').value = 'cpu';
    for (const [key, id, suffix = ''] of sliderSettings) {
      if (saved[key] === undefined) continue;
      const input = $(`#${id}-setting`);
      input.value = saved[key];
      $(`#${id}-value`).value = input.value + suffix;
    }
    for (const input of optimizable) {
      const value = saved.optimized?.[input.dataset.optimized];
      if (input.type === 'number' && Number.isFinite(value)) input.value = Math.min(Number(input.max), Math.max(Number(input.min), value));
      else if ([...(input.options ?? [])].some(option => option.value === value)) input.value = value;
    }
  }
} catch (error) { console.warn('Gesture settings could not be loaded', error); }
configureRecognizers();
localStorage.setItem('slidewave.config', JSON.stringify(currentConfig()));

function syncTuningControls() {
  const locked = Boolean(localStorage.getItem('slidewave.activeTask'));
  for (const control of document.querySelectorAll('.advanced-settings input, .advanced-settings select, .advanced-settings button, #hand-choice, #sensitivity, #debug-toggle')) control.disabled = locked;
  if (locked && $('#debug-toggle').checked) {
    $('#debug-toggle').checked = false;
    debug.setVisible(false);
    controller.onRenderTiming = null;
  }
  if (locked) cancelCalibration();
}
window.addEventListener('storage', event => {
  if (event.key === 'slidewave.activeTask' || event.key === null) {
    previousRecognizerState = '';
    syncTuningControls();
  }
});
syncTuningControls();
function beginCalibration(state, instruction) {
  if (!stream || !landmarker) {
    $('#calibration-status').textContent = '請先開啟攝影機並等待追蹤模型。';
    return;
  }
  cancelCalibration();
  debug.stopRecording();
  resetGesture(true);
  calibration = state;
  swipeRange = 0;
  swipeAnchor = null;
  $('#cancel-calibration').hidden = false;
  $('#calibration-status').textContent = instruction;
  logResearchEvent('calibration-start', { calibrationType: state.phase ?? 'swipe' });
}
$('#calibration-button').addEventListener('click', () => {
  beginCalibration({ ranges: [] }, '請做三次水平滑動。使用 Optimized 時，每次滑動結束請收回食指以確認量測。');
  if (calibration) $('#calibration-button').textContent = '校正中（0/3）';
});
$('#pinch-calibration').addEventListener('click', () => {
  beginCalibration({ phase: 'pinch', ratios: [] }, '請維持捏合，完成量測後依提示放開。');
});
$('#cancel-calibration').addEventListener('click', cancelCalibration);
$('#pause-gesture').addEventListener('click', () => {
  gesturePaused = !gesturePaused;
  resetGesture(!gesturePaused);
  $('#pause-gesture').textContent = gesturePaused ? '恢復手勢' : '暫停手勢';
  const state = gesturePaused ? 'PAUSED' : !gestureEnabled ? 'DISABLED' : stream ? 'RESET' : 'CAMERA_OFF';
  showGestureFeedback(state, gesturePaused ? '按「恢復手勢」繼續。' : '已解除暫停。');
  logResearchEvent('gesture-pause-change', { paused: gesturePaused });
});

function initLandmarker(profile, preferredDelegate) {
  const key = profile + ':' + preferredDelegate;
  if (modelCache.has(key)) return modelCache.get(key);
  const vision = { wasmLoaderPath: visionWasmLoaderPath, wasmBinaryPath: visionWasmBinaryPath };
  const create = async delegate => {
    const model = await HandLandmarker.createFromOptions(vision, {
      ...HAND_TRACKING_OPTIONS,
      baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', delegate },
      numHands: profile === 'optimized' ? 2 : 1,
    });
    return { model, delegate };
  };
  const model = preferredDelegate === 'cpu' ? create('CPU') : create('GPU').catch(() => create('CPU'));
  const initialization = model.catch(error => {
    modelCache.delete(key);
    throw error;
  });
  modelCache.set(key, initialization);
  return initialization;
}

function cancelTracking() {
  loopGeneration++;
  if (cameraFrame !== null) {
    if (cameraScheduler === 'video') video.cancelVideoFrameCallback(cameraFrame);
    else cancelAnimationFrame(cameraFrame);
  }
  cameraFrame = null;
  landmarker = null;
}

function scheduleFrame(generation) {
  if (generation !== loopGeneration || !stream) return;
  const callback = (time, metadata) => trackingLoop(generation, time, metadata);
  cameraFrame = cameraScheduler === 'video' ? video.requestVideoFrameCallback(callback) : requestAnimationFrame(callback);
}

async function startTracking() {
  cancelTracking();
  debug.stopRecording();
  debug.clearFrame();
  debug.profile.clear();
  const generation = loopGeneration;
  const profile = pipeline();
  const preferredDelegate = profile === 'optimized' ? $('#delegate-setting').value : 'auto';
  $('#hand-status').innerHTML = '<i></i>載入手部追蹤模型…';
  try {
    const result = await initLandmarker(profile, preferredDelegate);
    if (generation !== loopGeneration || !stream) return;
    ({ model: landmarker, delegate } = result);
    cameraScheduler = profile === 'optimized' && typeof video.requestVideoFrameCallback === 'function' ? 'video' : 'raf';
    lastVideoTime = -1;
    presentedFrame = null;
    lastInferenceAt = null;
    inferenceFailures = 0;
    setCameraStatus('已連線', 'online');
    $('#hand-status').innerHTML = '<i></i>等待手部';
    scheduleFrame(generation);
  } catch (error) {
    if (generation !== loopGeneration || !stream) return;
    console.error('Hand tracking model failed to load', error);
    setCameraStatus('模型載入失敗', 'error');
    $('#hand-status').innerHTML = '<i></i>攝影機預覽可用';
    notify('手部模型載入失敗。請確認網路後重開攝影機。');
  }
}

function drawLandmarks(landmarks) {
  if (!landmarks || !$('#landmark-toggle').checked) {
    if (overlayDrawn) cameraContext.clearRect(0, 0, cameraCanvas.width, cameraCanvas.height);
    overlayDrawn = false;
    return;
  }
  const rect = video.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(rect.width * ratio));
  const height = Math.max(1, Math.round(rect.height * ratio));
  if (cameraCanvas.width !== width || cameraCanvas.height !== height) { cameraCanvas.width = width; cameraCanvas.height = height; }
  cameraContext.clearRect(0, 0, width, height);
  const scale = Math.min(width / video.videoWidth, height / video.videoHeight);
  const videoWidth = video.videoWidth * scale;
  const videoHeight = video.videoHeight * scale;
  const xy = (point) => ({
    x: (width - videoWidth) / 2 + (1 - point.x) * videoWidth,
    y: (height - videoHeight) / 2 + point.y * videoHeight,
  });
  const screenPoints = landmarks.map(xy);
  cameraContext.strokeStyle = '#7df0c3';
  cameraContext.lineWidth = 2.5 * ratio;
  cameraContext.beginPath();
  for (const [a, b] of landmarkLinks) {
    cameraContext.moveTo(screenPoints[a].x, screenPoints[a].y);
    cameraContext.lineTo(screenPoints[b].x, screenPoints[b].y);
  }
  cameraContext.stroke();
  cameraContext.fillStyle = '#fff';
  cameraContext.beginPath();
  const radius = 3.2 * ratio;
  for (const { x, y } of screenPoints) {
    cameraContext.moveTo(x + radius, y);
    cameraContext.arc(x, y, radius, 0, Math.PI * 2);
  }
  cameraContext.fill();
  overlayDrawn = true;
}

function sampleCalibration(points, width, height) {
  if (!calibration || !points) return;
  const enhanced = pipeline() === 'optimized';
  const metric = enhanced ? imagePoints(points, width, height) : points;
  const status = $('#calibration-status');
  if (calibration.phase === 'pinch' || calibration.phase === 'release') {
    const ratio = enhanced ? pinchMetrics(metric).ratio
      : Math.hypot(points[4].x - points[8].x, points[4].y - points[8].y)
        / Math.max(.001, Math.hypot(points[5].x - points[17].x, points[5].y - points[17].y));
    if (ratio === null) return;
    calibration.ratios.push(ratio);
    if (calibration.ratios.length < 20) return;
    const median = calibration.ratios.sort((a, b) => a - b)[10];
    if (calibration.phase === 'pinch') {
      calibration = { phase: 'release', closed: median, ratios: [] };
      status.textContent = '放開拇指與食指，維持放開姿勢。';
      return;
    }
    const closed = calibration.closed;
    calibration = null;
    $('#cancel-calibration').hidden = true;
    if (median - closed < .09) {
      status.textContent = '捏合與放開的量測太接近。請重新校正。';
      return;
    }
    const pinch = Math.max(.2, Math.min(.4, closed + (median - closed) * .35));
    const release = Math.max(pinch + .05, Math.min(.55, closed + (median - closed) * .7));
    $('#pinch-setting').value = $('#pinch-value').value = pinch.toFixed(2);
    $('#release-setting').value = $('#release-value').value = release.toFixed(2);
    status.textContent = '已更新捏合與放開門檻。';
    applyConfig();
    logResearchEvent('calibration-complete', { calibrationType: 'pinch' });
    return;
  }

  const pointing = enhanced ? indexPose(metric) : isIndexPointing(points);
  if (!pointing) {
    if (enhanced && swipeAnchor !== null && swipeRange >= .055) {
      calibration.ranges.push(swipeRange);
      $('#calibration-button').textContent = `校正中（${calibration.ranges.length}/3）`;
    }
    swipeRange = 0;
    swipeAnchor = null;
  } else {
    const x = enhanced ? palmCenter(metric).x : (points[0].x + points[9].x) / 2;
    swipeAnchor ??= x;
    swipeRange = Math.max(swipeRange, Math.abs(x - swipeAnchor));
    if (!enhanced && swipeRange > .22) {
      calibration.ranges.push(swipeRange);
      swipeRange = 0;
      swipeAnchor = null;
      $('#calibration-button').textContent = `校正中（${calibration.ranges.length}/3）`;
    }
  }
  if (calibration.ranges.length < 3) return;
  const median = calibration.ranges.sort((a, b) => a - b)[1];
  const suggested = Math.max(.08, Math.min(.25, median * .62));
  $('#distance-setting').value = $('#distance-value').value = suggested.toFixed(2);
  if (enhanced) document.querySelector('[data-optimized="distanceMode"]').value = 'fixed';
  calibration = null;
  $('#cancel-calibration').hidden = true;
  applyConfig();
  $('#calibration-button').textContent = '開始水平滑動校正';
  status.textContent = '已依這次校正更新滑動距離。';
  logResearchEvent('calibration-complete', { calibrationType: 'swipe' });
}

function cancelCalibration() {
  if (!calibration) return;
  calibration = null;
  swipeAnchor = null;
  swipeRange = 0;
  $('#cancel-calibration').hidden = true;
  $('#calibration-button').textContent = '開始水平滑動校正';
  $('#calibration-status').textContent = '校正已停止。';
  resetGesture(true);
}

function trackingLoop(generation, now, metadata) {
  if (generation !== loopGeneration || !stream || !landmarker) return;
  cameraFrame = null;
  const mediaTime = metadata?.mediaTime ?? video.currentTime;
  if (video.readyState < 2 || mediaTime === lastVideoTime) {
    scheduleFrame(generation);
    return;
  }
  lastVideoTime = mediaTime;
  const profiling = debug.active;
  const startedAt = performance.now();
  const timestamp = Math.max(startedAt, lastInferenceTimestamp + .001);
  lastInferenceTimestamp = timestamp;
  if (profiling && lastInferenceAt !== null) debug.observe('推論 FPS', 1000 / (startedAt - lastInferenceAt));
  lastInferenceAt = startedAt;
  if (profiling && presentedFrame && mediaTime > presentedFrame.mediaTime) {
    const count = metadata?.presentedFrames && presentedFrame.count ? metadata.presentedFrames - presentedFrame.count : 1;
    if (count > 0) debug.observe(metadata ? '攝影機 FPS' : '攝影機 FPS（取樣）', count / (mediaTime - presentedFrame.mediaTime));
  }
  presentedFrame = { mediaTime, count: metadata?.presentedFrames };

  try {
    const result = landmarker.detectForVideo(video, timestamp);
    inferenceFailures = 0;
    const inferredAt = performance.now();
    if (profiling) debug.observe('推論 ms', inferredAt - startedAt);
    const profile = pipeline();
    const handChoice = $('#hand-choice').value;
    const selected = profile === 'optimized'
      ? identity.select(result.landmarks, result.handedness, handChoice, timestamp)
      : { points: result.landmarks?.[0], name: physicalHand(result.handedness?.[0]?.[0]?.categoryName) };
    const landmarks = selected?.points ?? null;
    const hasHand = Boolean(result.landmarks?.length);
    const validHand = profile === 'optimized' ? Boolean(selected) || !hasHand
      : !landmarks || handChoice === 'any' || selected.name === handChoice;
    const tip = landmarks?.[8];
    const inRange = !tip || (tip.x > .035 && tip.x < .965 && tip.y > .04 && tip.y < .96);
    const usableLandmarks = validHand && inRange ? landmarks : null;
    if (selected?.changed) resetGesture(true, false);
    const width = video.videoWidth, height = video.videoHeight;
    const wasCalibrating = Boolean(calibration);
    sampleCalibration(usableLandmarks, width, height);
    const enabled = gestureEnabled && !gesturePaused && !wasCalibrating;
    const recognizer = activeRecognizer();
    const outcome = recognizer.update(usableLandmarks, timestamp, enabled, { width, height, debug: profiling });
    const reset = resetBeforeFrame;
    resetBeforeFrame = false;
    const processedAt = performance.now();
    if (profiling) debug.observe('手勢處理 ms', processedAt - inferredAt);

    drawLandmarks(usableLandmarks);
    const handStatus = $('#hand-status');
    const handText = !hasHand ? '未偵測到手部' : !validHand ? '等待原操作手'
      : !inRange ? '手部超出範圍' : '已偵測到手部';
    if (handStatus.textContent !== handText) {
      handStatus.innerHTML = `<i class="${usableLandmarks ? 'detected' : ''}"></i>${handText}`;
    }
    const currentMode = mode();
    if (wasCalibrating) showGestureFeedback('CALIBRATING', '請依設定中的提示操作。');
    else if (gesturePaused) showGestureFeedback('PAUSED', '按「恢復手勢」繼續。');
    else if (!gestureEnabled) showGestureFeedback('DISABLED', '啟用手勢後可用手部動作翻頁。');
    else if (!hasHand) showGestureFeedback('TRACKING_LOST', '請將手移入畫面。');
    else if (!validHand) showGestureFeedback('WRONG_HAND', '請使用目前的操作手。');
    else if (!inRange) showGestureFeedback('OUT_OF_RANGE', '請將手移回畫面中央。');
    else {
      const hint = outcome.gesture.split(' · ').filter(part => !/^\d*\.?\d+$/.test(part)).join(' · ');
      const state = outcome.command === 'next' || outcome.command === 'previous' ? 'EXECUTED'
        : outcome.gesture === '食指已就位' ? 'READY' : outcome.state;
      const nextSteps = { baseline: '收回食指後，可再次滑動。', 'flick-return': '請移回起點並停穩。', pinch: '請放開手指。' };
      showGestureFeedback(state, state === 'EXECUTED' ? nextSteps[currentMode] : hint);
    }
    if (profiling) debug.observe('介面更新 ms', performance.now() - processedAt);
    const debugStarted = profiling ? performance.now() : 0;
    const recordingFrame = profiling ? debug.capture({
      points: usableLandmarks, time: timestamp, width, height, hand: selected?.name ?? null,
      enabled, resetBefore: reset, identityChanged: selected?.changed ?? false,
    }, {
      mode: currentMode, pipeline: profile, delegate,
      configuration: currentConfig(), initialReleaseRequired: currentMode === 'pinch',
    }, outcome, recognizer.debug) : null;
    if (profiling) debug.observe('診斷介面 ms', performance.now() - debugStarted);

    if (outcome.state !== previousRecognizerState) {
      if (localStorage.getItem('slidewave.activeTask')) {
        const context = JSON.parse(localStorage.getItem('slidewave.activeTask'));
        const data = readResearchData();
        const eventType = ['SWIPING', 'ARMED', 'RECOGNIZING'].includes(outcome.state) ? 'raw-gesture-candidate' : 'gesture-state';
        data.events.push({ ...context, timestamp: new Date().toISOString(), eventType,
          gestureState: outcome.state, detectedGesture: outcome.gesture, configuration: currentConfig() });
        writeResearchData(data);
      }
      previousRecognizerState = outcome.state;
    }
    if (outcome.command === 'next' || outcome.command === 'previous') {
      if (localStorage.getItem('slidewave.activeTask')) {
        const context = JSON.parse(localStorage.getItem('slidewave.activeTask'));
        const data = readResearchData();
        data.events.push({ ...context, timestamp: new Date().toISOString(), eventType: 'gesture-validated',
          detectedGesture: outcome.gesture, gestureState: outcome.state, configuration: currentConfig() });
        writeResearchData(data);
      }
      const beforeNavigation = performance.now();
      const motionDuration = recognizer.debug?.features?.duration;
      navigate(outcome.command, `Gesture:${currentMode}`, outcome.state).then(success => {
        if (recordingFrame && success) recordingFrame.executedCommand = outcome.command;
        if (!success || !profiling) return;
        debug.observe('指令處理與繪製 ms', performance.now() - beforeNavigation);
        debug.observe('辨識至翻頁完成 ms', performance.now() - processedAt);
        if (motionDuration !== undefined) debug.observe('動作判斷 ms', motionDuration);
      }).catch(error => console.error('Gesture navigation failed', error));
    }
    if (outcome.command === 'toggle') {
      gestureEnabled = !gestureEnabled;
      $('#gesture-toggle').checked = gestureEnabled;
      if (recordingFrame) recordingFrame.executedCommand = 'toggle';
      showGestureFeedback(gesturePaused ? 'PAUSED' : gestureEnabled ? 'READY' : 'DISABLED', gestureEnabled ? '請依所選模式操作。' : '手勢控制已停用。');
      notify(gestureEnabled ? '手勢控制已啟用' : '手勢控制已停用');
    }
  } catch (error) {
    if (++inferenceFailures === 1) console.error('Hand tracking failed', error);
    activeRecognizer().update(null, timestamp, gestureEnabled);
    showGestureFeedback('TRACKING_LOST', '追蹤中斷，請將手移入畫面。');
  }
  scheduleFrame(generation);
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) { notify('此瀏覽器無法使用攝影機，請使用最新版 Chrome'); return; }
  $('#camera-button').disabled = true;
  $('#camera-button').textContent = '正在啟動…';
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: CAMERA_OPTIONS, audio: false });
    video.srcObject = stream;
    await video.play();
  } catch (error) {
    console.error('Camera access failed', error);
    stream?.getTracks().forEach((track) => track.stop()); stream = null;
    setCameraStatus('相機無法啟動', 'error');
    $('#hand-status').innerHTML = '<i></i>檢查相機權限或裝置';
    const message = error.name === 'NotAllowedError'
      ? '攝影機權限遭拒：請在 Chrome 網址列的網站設定中允許攝影機'
      : error.name === 'NotFoundError'
        ? '找不到攝影機：請連接或啟用 Webcam'
        : error.name === 'NotReadableError'
          ? '攝影機無法使用：可能正被其他應用程式占用'
          : !window.isSecureContext
            ? '攝影機需要安全連線：請使用 localhost 或 HTTPS 開啟'
            : '無法存取攝影機，請確認權限、裝置連線與瀏覽器設定';
    notify(message);
    $('#camera-button').textContent = '重新嘗試'; $('#camera-button').disabled = false;
    return;
  }

  // Camera capture and hand model loading are separate: a CDN/model failure
  // should not close a camera stream that is already working.
  $('#camera-placeholder').hidden = true;
  setCameraStatus('相機已連線', 'online');
  $('#hand-status').innerHTML = '<i></i>載入手部追蹤模型…';
  $('#camera-button').textContent = '關閉攝影機';
  $('#camera-button').disabled = false;
  $('#camera-button').classList.add('secondary-button');
  startTracking();
}

function stopCamera() {
  cancelTracking();
  cancelCalibration();
  debug.stopRecording();
  debug.clearFrame();
  stream?.getTracks().forEach((track) => track.stop());
  stream = null; video.srcObject = null;
  drawLandmarks(null);
  $('#camera-placeholder').hidden = false;
  $('#hand-status').innerHTML = '<i></i>等待攝影機';
  setCameraStatus('未啟動');
  showGestureFeedback(gesturePaused ? 'PAUSED' : 'CAMERA_OFF', '開啟攝影機即可繼續。');
  $('#camera-button').textContent = '開啟攝影機';
  $('#camera-button').classList.remove('secondary-button');
  resetGesture(true);
}

$('#camera-button').addEventListener('click', () => stream ? stopCamera() : startCamera());
$('#export-button').addEventListener('click', () => {
  const headers = ['timestamp','input_method','command','success','page','gesture_state'];
  const rows = events.map((item) => [item.timestamp,item.inputMethod,item.command,item.success,item.page,item.gestureState]);
  const csv = [headers, ...rows].map((row) => row.map((cell) => `"${String(cell ?? '').replaceAll('"','""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: 'slidewave-interactions.csv' });
  link.click(); URL.revokeObjectURL(url);
});

window.addEventListener('resize', () => { if (controller.pdf) controller.render().catch((error) => console.error(error)); });
window.addEventListener('pagehide', event => {
  stopCamera();
  if (event.persisted) return;
  for (const model of modelCache.values()) model.then(({ model }) => model.close()).catch(() => {});
  modelCache.clear();
});
