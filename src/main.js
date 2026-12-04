import * as pdfjsLib from 'pdfjs-dist';
import { HandLandmarker } from '@mediapipe/tasks-vision';
import visionWasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import visionWasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';
import { GestureRecognizer } from './gesture-recognizer.js';
import { PresentationController } from './presentation-controller.js';
import './style.css';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

const $ = (selector) => document.querySelector(selector);
const controller = new PresentationController();
const recognizer = new GestureRecognizer();
const video = $('#camera-video');
const cameraCanvas = $('#landmark-canvas');
const cameraContext = cameraCanvas.getContext('2d');
let stream = null;
let landmarker = null;
let cameraFrame = 0;
let gestureEnabled = false;
let lastVideoTime = -1;
let toastTimer;
const events = [];

function notify(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('visible'), 1500);
}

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
  const wasAtBoundary = command === 'next' ? controller.page >= controller.total : controller.page <= 1;
  const moved = command === 'next' ? await controller.next() : await controller.previous();
  const success = Boolean(moved) && !wasAtBoundary;
  const label = command === 'next' ? '下一頁' : '上一頁';
  events.push({ timestamp: new Date().toISOString(), inputMethod: method, command, success, page: controller.page, gestureState });
  $('#last-command').textContent = `${label} · ${method === 'Gesture' ? '手勢' : method === 'Keyboard' ? '鍵盤' : '按鈕'}${success ? '' : ' · 已到邊界'}`;
  $('#last-time').textContent = new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit' });
  $('#export-button').disabled = false;
  if (success) notify(command === 'next' ? 'Next Slide' : 'Previous Slide');
  else if (controller.total) notify(command === 'next' ? '已是最後一頁' : '已是第一頁');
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
  if (event.target instanceof HTMLInputElement) return;
  if (event.key === 'ArrowRight') { event.preventDefault(); navigate('next', 'Keyboard'); }
  if (event.key === 'ArrowLeft') { event.preventDefault(); navigate('previous', 'Keyboard'); }
  if (event.key.toLowerCase() === 'f') toggleFullscreen();
});

function toggleFullscreen() {
  if (!document.fullscreenElement) $('#slide-stage').requestFullscreen?.();
  else document.exitFullscreen?.();
}
$('#fullscreen-button').addEventListener('click', toggleFullscreen);

$('#gesture-toggle').addEventListener('change', (event) => {
  gestureEnabled = event.target.checked;
  $('#gesture-state').textContent = gestureEnabled ? '啟用中' : '停用';
  $('#gesture-state').classList.toggle('enabled', gestureEnabled);
  if (!gestureEnabled) recognizer.reset();
  $('#current-gesture').textContent = gestureEnabled ? '準備辨識手勢' : '手勢控制已停用';
});

async function initLandmarker() {
  if (landmarker) return landmarker;
  const vision = { wasmLoaderPath: visionWasmLoaderPath, wasmBinaryPath: visionWasmBinaryPath };
  const options = (delegate) => ({
    baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', delegate },
    runningMode: 'VIDEO', numHands: 1,
  });
  try { landmarker = await HandLandmarker.createFromOptions(vision, options('GPU')); }
  catch (gpuError) {
    console.warn('GPU delegate unavailable; retrying with CPU', gpuError);
    landmarker = await HandLandmarker.createFromOptions(vision, options('CPU'));
  }
  return landmarker;
}

function drawLandmarks(landmarks) {
  const rect = video.getBoundingClientRect();
  const ratio = window.devicePixelRatio || 1;
  const width = Math.max(1, Math.round(rect.width * ratio));
  const height = Math.max(1, Math.round(rect.height * ratio));
  if (cameraCanvas.width !== width || cameraCanvas.height !== height) { cameraCanvas.width = width; cameraCanvas.height = height; }
  cameraContext.clearRect(0, 0, width, height);
  if (!landmarks || !$('#landmark-toggle').checked) return;
  const sx = width / video.videoWidth;
  const sy = height / video.videoHeight;
  const xy = (point) => ({ x: width - point.x * video.videoWidth * sx, y: point.y * video.videoHeight * sy });
  const links = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
  cameraContext.strokeStyle = '#7df0c3'; cameraContext.lineWidth = 2.5 * ratio;
  for (const [a,b] of links) { const p = xy(landmarks[a]), q = xy(landmarks[b]); cameraContext.beginPath(); cameraContext.moveTo(p.x,p.y); cameraContext.lineTo(q.x,q.y); cameraContext.stroke(); }
  cameraContext.fillStyle = '#ffffff';
  for (const point of landmarks) { const p = xy(point); cameraContext.beginPath(); cameraContext.arc(p.x,p.y,3.2*ratio,0,Math.PI*2); cameraContext.fill(); }
}

function trackingLoop() {
  if (!stream || video.readyState < 2) { cameraFrame = requestAnimationFrame(trackingLoop); return; }
  if (video.currentTime !== lastVideoTime && landmarker) {
    lastVideoTime = video.currentTime;
    try {
      const result = landmarker.detectForVideo(video, performance.now());
      const landmarks = result.landmarks?.[0] ?? null;
      drawLandmarks(landmarks);
      $('#hand-status').innerHTML = landmarks ? '<i class="detected"></i>已偵測到手部' : '<i></i>未偵測到手部';
      $('#current-gesture').textContent = landmarks ? '' : '請將手放入畫面中';
      const outcome = recognizer.update(landmarks, performance.now(), gestureEnabled);
      if (outcome.gesture && !outcome.gesture.includes(' · 0.')) {
        const isPartialSwipe = outcome.state === 'RECOGNIZING' && (outcome.gesture === '向右揮手' || outcome.gesture === '向左揮手');
        $('#current-gesture').textContent = isPartialSwipe ? `${outcome.gesture}偵測中，請繼續揮動` : outcome.gesture;
      }
      $('#gesture-state').classList.toggle('recognizing', outcome.state === 'RECOGNIZING');
      if (outcome.command === 'next' || outcome.command === 'previous') navigate(outcome.command, 'Gesture', outcome.state);
      if (outcome.command === 'toggle') {
        gestureEnabled = !gestureEnabled;
        $('#gesture-toggle').checked = gestureEnabled;
        $('#gesture-state').textContent = gestureEnabled ? '啟用中' : '停用';
        $('#gesture-state').classList.toggle('enabled', gestureEnabled);
        $('#current-gesture').textContent = gestureEnabled ? '手勢控制已啟用' : '手勢控制已停用';
        notify(gestureEnabled ? '手勢控制已啟用' : '手勢控制已停用');
      }
    } catch (error) { console.error('Hand tracking failed', error); }
  }
  cameraFrame = requestAnimationFrame(trackingLoop);
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) { notify('此瀏覽器無法使用攝影機，請使用最新版 Chrome'); return; }
  $('#camera-button').disabled = true;
  $('#camera-button').textContent = '正在啟動…';
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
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
  try {
    await initLandmarker();
    setCameraStatus('已連線', 'online');
    $('#hand-status').innerHTML = '<i></i>等待手部';
    cameraFrame = requestAnimationFrame(trackingLoop);
  } catch (error) {
    console.error('Hand tracking model failed to load', error);
    setCameraStatus('模型載入失敗', 'error');
    $('#hand-status').innerHTML = '<i></i>相機正常；追蹤模型載入失敗';
    $('#current-gesture').textContent = '請確認網路可連線至 MediaPipe 模型來源，再關閉並重新開啟攝影機';
    notify('相機已開啟，但手部模型載入失敗；請檢查網路後重試');
  }
}

function stopCamera() {
  cancelAnimationFrame(cameraFrame);
  stream?.getTracks().forEach((track) => track.stop());
  stream = null; video.srcObject = null;
  cameraContext.clearRect(0, 0, cameraCanvas.width, cameraCanvas.height);
  $('#camera-placeholder').hidden = false;
  $('#hand-status').innerHTML = '<i></i>等待攝影機';
  setCameraStatus('未啟動');
  $('#camera-button').textContent = '開啟攝影機';
  $('#camera-button').classList.remove('secondary-button');
  recognizer.reset();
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
window.addEventListener('beforeunload', () => { stream?.getTracks().forEach((track) => track.stop()); landmarker?.close(); });
