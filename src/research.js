import { readResearchData, writeResearchData, recordResearchEvent, scoreSUS, scoreRawTLX, summarize, toCSV, CSV_FIELDS, TASKS } from './research-data.js';
import { OPTIMIZED_SETTINGS } from './optimized-gesture.js';
import './style.css';
const $ = s => document.querySelector(s);
const form = $('#session-form');
let activeTask = null;
let taskStartedAt = null;
let taskTimer = null;
const modeNames = { baseline:'Baseline', 'flick-return':'Flick & Return', pinch:'Pinch-to-Swipe' };
const taskSelect = $('#task-select');
TASKS.forEach(task => taskSelect.add(new Option(task.label, task.id)));
const taskInstructions = {
  sequential: '連續執行五次下一頁。',
  return: '向右翻頁後將手移回原位，重複五次。',
  reversal: '翻到下一頁後，立即嘗試回到上一頁。',
  natural: '依講稿自然講解 60 秒。研究人員記錄操作機會與誤觸。',
  target: '依序到達第 3、4、6、5、7 頁。',
};
function updateSetupGuidance() {
  $('#task-instruction').textContent = taskInstructions[taskSelect.value];
  const mode = activeTask?.mode ?? form.elements.mode.value;
  $('#presentation-link').href = '/?mode=' + encodeURIComponent(mode);
}
form.elements.mode.addEventListener('change', updateSetupGuidance);
taskSelect.addEventListener('change', updateSetupGuidance);
updateSetupGuidance();

const susItems = [
  'I think that I would like to use this system frequently.',
  'I found the system unnecessarily complex.',
  'I thought the system was easy to use.',
  'I think that I would need the support of a technical person to be able to use this system.',
  'I found the various functions in this system were well integrated.',
  'I thought there was too much inconsistency in this system.',
  'I would imagine that most people would learn to use this system very quickly.',
  'I found the system very cumbersome to use.',
  'I felt very confident using the system.',
  'I needed to learn a lot of things before I could get going with this system.'
];
$('#sus-questions').innerHTML = susItems.map((q,i)=>`<label class="scale-question"><span>${i+1}. ${q}</span><select required name="sus${i+1}"><option value="">選擇 1–5</option>${[1,2,3,4,5].map(v=>`<option>${v}</option>`).join('')}</select></label>`).join('');
const tlxItems = [['mental','Mental Demand'],['physical','Physical Demand'],['temporal','Temporal Demand'],['performance','Performance demand'],['effort','Effort'],['frustration','Frustration']];
$('#tlx-questions').innerHTML = tlxItems.map(([key,label])=>`<label class="scale-question"><span>${label} <output id="${key}-out">50</output></span><input name="${key}" type="range" min="0" max="100" value="50" required></label>`).join('');
tlXBind();
function tlXBind(){ tlxItems.forEach(([key])=>$('#questionnaire-form').elements[key].addEventListener('input',e=>$('#'+key+'-out').value=e.target.value)); }
const extra = [['intuitive','哪個模式最直覺？'],['avoid','哪個模式最容易避免誤觸？'],['fatigue','哪個模式造成的手部疲勞最少？'],['choice','實際簡報會選哪個模式？']];
$('#extra-questions').innerHTML = extra.map(([key,label])=>`<label class="scale-question"><span>${label}</span><select name="${key}" required><option value="">請選擇</option>${Object.entries(modeNames).map(([v,n])=>`<option value="${v}">${n}</option>`).join('')}</select></label>`).join('')+'<label class="scale-question"><span>改善建議（選填）</span><textarea name="suggestions" rows="3"></textarea></label>';
function context(){ const d=new FormData(form); return { participantId:d.get('participantId'), sessionId:d.get('sessionId'), mode:d.get('mode'), taskId:d.get('taskId'), trialId:String(d.get('trialId')) }; }
function render(){
 const data=readResearchData(); const sums=summarize(data);
 const hasResults = sums.some(s => s.n || s.accidental || s.corrections || s.successRate !== null || s.unintendedRate !== null || s.sus !== null || s.tlx !== null);
 $('#results-empty').hidden = hasResults;
 $('#results-data').hidden = !hasResults;
 if (!hasResults) return;

 $('#summary-table').innerHTML=sums.map(s=>`<tr><th>${modeNames[s.mode]}</th><td>${s.participants||'—'}</td><td>${s.n||'—'}</td><td>${s.n || s.opportunities || s.accidental ? s.accidental : '—'}</td><td>${s.unintendedRate===null?'—':s.unintendedRate.toFixed(1)+'%'}</td><td>${s.n || s.corrections ? s.corrections : '—'}</td><td>${s.successRate===null?'—':s.successRate.toFixed(1)+'%'}</td><td>${s.meanTime===null?'—':s.meanTime.toFixed(2)}</td><td>${s.medianTime===null?'—':s.medianTime.toFixed(2)}</td><td>${s.sdTime===null?'—':s.sdTime.toFixed(2)}</td><td>${s.sus===null?'—':s.sus.toFixed(1)}</td><td>${s.tlx===null?'—':s.tlx.toFixed(1)}</td></tr>`).join('');
 const metrics = [
   ['人工標註誤觸', 'accidental', '次'],
   ['非預期翻頁率', 'unintendedRate', '%', 100],
   ['平均任務完成時間', 'meanTime', '秒'],
   ['預期指令成功率', 'successRate', '%', 100],
   ['平均 SUS', 'sus', '分', 100],
   ['平均 Raw NASA-TLX', 'tlx', '分', 100],
 ];
 $('#chart-grid').innerHTML = metrics.map(([label, key, unit, scale]) => {
   const points = sums.map(row => ({
     mode: row.mode,
     value: key === 'accidental' && !(row.n || row.opportunities || row.accidental) ? null : row[key],
   }));
   if (points.every(point => point.value === null)) return '';
   const max = Math.max(scale ?? 1, ...points.map(point => point.value ?? 0));
   const bars = points.map(({ mode, value }) => {
     const display = value === null ? '—' : value.toFixed(key === 'accidental' ? 0 : 1);
     return `<div class="bar-row" data-mode="${mode}">
       <span class="chart-mode">${modeNames[mode]}</span>
       <div class="bar-track" aria-hidden="true"><i style="width:${(value ?? 0) / max * 100}%"></i></div>
       <span class="chart-value">${display}</span>
     </div>`;
   }).join('');
   return `<figure class="metric-chart">
     <figcaption>${label} <span>（${unit}）</span></figcaption>
     ${bars}<div class="chart-axis" aria-hidden="true"><span>0</span><span>${Math.round(max * 100) / 100}</span></div>
   </figure>`;
 }).join('');
 $('#chart-grid').closest('section').hidden = !$('#chart-grid').childElementCount;
 const ids=[...new Set([...data.sessions.map(s=>s.participantId),...data.questionnaires.map(q=>q.participantId)].filter(Boolean))];
 function personMode(id,mode){const completed=data.events.filter(e=>e.participantId===id&&e.mode===mode&&e.eventType==='task-complete');const accidental=data.events.filter(e=>e.participantId===id&&e.mode===mode&&e.annotation==='accidental-trigger').length;const expected=data.events.filter(e=>e.participantId===id&&e.mode===mode&&['expected-action','missed-command'].includes(e.annotation)).length;const successes=data.events.filter(e=>e.participantId===id&&e.mode===mode&&e.eventType==='command-executed'&&e.expectedAction&&e.success).length;const q=data.questionnaires.filter(item=>item.participantId===id&&item.mode===mode);const times=completed.map(e=>e.durationMs/1000).filter(Number.isFinite);return {completed:completed.length,accidental,rate:expected?`${(successes/expected*100).toFixed(1)}%`:'—',time:times.length?(times.reduce((a,b)=>a+b,0)/times.length).toFixed(2):'—',sus:q.length?q.at(-1).sus.toFixed(1):'—',tlx:q.length?q.at(-1).rawTlx.toFixed(1):'—'};}
 $('#participant-results').innerHTML=ids.length?ids.map(id=>`<details><summary>${id}</summary><div class="table-scroll"><table><thead><tr><th>模式</th><th>完成任務</th><th>誤觸</th><th>成功率</th><th>平均秒數</th><th>SUS</th><th>Raw TLX</th></tr></thead><tbody>${Object.keys(modeNames).map(mode=>{const x=personMode(id,mode);return `<tr><th>${modeNames[mode]}</th><td>${x.completed}</td><td>${x.accidental}</td><td>${x.rate}</td><td>${x.time}</td><td>${x.sus}</td><td>${x.tlx}</td></tr>`}).join('')}</tbody></table></div></details>`).join(''):'<p class="empty-research">尚無實驗資料。完成任務與問卷後，結果會顯示於此。</p>';
}
function addSession(ctx, sequence){const data=readResearchData();let session=data.sessions.find(s=>s.sessionId===ctx.sessionId&&s.participantId===ctx.participantId);if(!session){session={participantId:ctx.participantId,sessionId:ctx.sessionId,createdAt:new Date().toISOString(),sequence,parameterPolicy:'shared defaults; browser experiment settings',conditions:[]};data.sessions.push(session);}session.conditions??=[];if(!session.conditions.some(c=>c.mode===ctx.mode&&c.taskId===ctx.taskId&&c.trialId===ctx.trialId))session.conditions.push({mode:ctx.mode,taskId:ctx.taskId,trialId:ctx.trialId,configuration:recognitionConfig()});writeResearchData(data);return session;}
form.addEventListener('submit', event => {
  event.preventDefault();
  if (activeTask) {
    $('#task-status').textContent = '請先完成或中止目前任務。';
    return;
  }
  const ctx = context();
  const sequence = new FormData(form).get('sequence');
  addSession(ctx, sequence);
  activeTask = { ...ctx };
  updateSetupGuidance();
  localStorage.setItem('slidewave.activeTask', JSON.stringify(activeTask));
  taskStartedAt = performance.now();
  recordResearchEvent({
    ...ctx, eventType: 'task-start', pageBefore: null, pageAfter: null,
    configuration: { ...recognitionConfig(), sequence },
  });

  $('#task-status').textContent = '進行中';
  const taskLabel = TASKS.find(task => task.id === ctx.taskId).label;
  $('#active-trial').hidden = false;
  $('#active-trial').textContent = [
    ctx.participantId, ctx.sessionId, modeNames[ctx.mode], taskLabel, '試次 ' + ctx.trialId,
  ].join(' · ');
  const timer = $('#task-timer');
  timer.value = '0.0 秒';
  $('#annotation-status').textContent = '依現場觀察標註。';
  clearInterval(taskTimer);
  taskTimer = setInterval(() => {
    if (activeTask) timer.value = ((performance.now() - taskStartedAt) / 1000).toFixed(1) + ' 秒';
  }, 200);
  const fields = $('#questionnaire-form').elements;
  fields.participantId.value = ctx.participantId;
  fields.sessionId.value = ctx.sessionId;
  fields.mode.value = ctx.mode;
});
function recognitionConfig(mode = activeTask?.mode ?? form.elements.mode.value) {
  const defaults = {
    sensitivity: 'default', hand: 'any', swipeDistance: .13, swipeMinDuration: 180,
    pinchRatio: .30, pinchReleaseRatio: .42, pinchStableMs: 80, rearmCooldownMs: 0,
    stabilityRatio: .55, baselineCooldownMs: 500, mirrorDirection: 'visible mirror right maps to next',
    preferredPipeline: 'optimized', preferredDelegate: 'auto', optimized: OPTIMIZED_SETTINGS,
  };
  const config = { ...defaults, ...JSON.parse(localStorage.getItem('slidewave.config') || '{}') };
  return { ...config, pipeline: mode === 'baseline' ? 'legacy' : config.preferredPipeline };
}

function endTask(status) {
  if (!activeTask) return;
  const ctx = activeTask;
  const durationMs = performance.now() - taskStartedAt;
  const completed = status === 'complete';
  recordResearchEvent({
    ...ctx, eventType: completed ? 'task-complete' : 'task-abort', durationMs,
    expectedActions: TASKS.find(task => task.id === ctx.taskId)?.expected,
    configuration: recognitionConfig(),
  });
  clearInterval(taskTimer);
  activeTask = null;
  taskStartedAt = null;
  localStorage.removeItem('slidewave.activeTask');
  $('#task-status').textContent = completed ? '任務完成' : '任務已中止';
  $('#task-timer').value = (durationMs / 1000).toFixed(1) + ' 秒';
  updateSetupGuidance();
  render();
}
$('#complete-task').addEventListener('click',()=>endTask('complete'));$('#abort-task').addEventListener('click',()=>endTask('abort'));
$('#reset-task').addEventListener('click',()=>{if(activeTask)endTask('abort');form.elements.trialId.value=1;$('#task-timer').value='0.0 秒';$('#active-trial').hidden=true;$('#task-status').textContent='任務設定已重設。';});
$('#next-trial').addEventListener('click',()=>{if(activeTask){$('#task-status').textContent='請先完成或中止目前任務，再進入下一 Trial。';return;}form.elements.trialId.value=String(Number(form.elements.trialId.value||1)+1);$('#task-status').textContent=`已切換 Trial ${form.elements.trialId.value}；請開始新任務。`;});
$('#restart-session').addEventListener('click',()=>{if(activeTask)endTask('abort');const old=form.elements.sessionId.value.trim()||'S001';form.elements.sessionId.value=`${old}-R${Date.now().toString().slice(-4)}`;form.elements.trialId.value='1';$('#task-timer').value='0.0 秒';$('#active-trial').hidden=true;$('#task-status').textContent='已建立新的 Session ID；既有資料保留。';});
document.querySelectorAll('[data-mark]').forEach(button=>button.addEventListener('click',()=>{if(!activeTask){$('#annotation-status').textContent='請先開始任務再標註。';return;}recordResearchEvent({...activeTask,eventType:'research-annotation',annotation:button.dataset.mark,executedCommand:null,slideBefore:null,slideAfter:null,configuration:recognitionConfig()});if(button.dataset.mark==='expected-action')localStorage.setItem('slidewave.expectedPending','true');$('#annotation-status').textContent=`已標記 · ${button.textContent}`;}));
$('#questionnaire-form').addEventListener('submit',e=>{e.preventDefault();const f=new FormData(e.currentTarget);const answers=Array.from({length:10},(_,i)=>Number(f.get(`sus${i+1}`)));const scores=Object.fromEntries(tlxItems.map(([key])=>[key,Number(f.get(key))]));const record={participantId:f.get('participantId'),sessionId:f.get('sessionId'),mode:f.get('mode'),timestamp:new Date().toISOString(),susAnswers:answers,sus:scoreSUS(answers),tlx:scores,rawTlx:scoreRawTLX(scores),additional:Object.fromEntries(extra.map(([k])=>[k,f.get(k)])),suggestions:f.get('suggestions')};if(!record.participantId||!record.sessionId){$('#questionnaire-status').textContent='請先開始任務，再儲存問卷。';return;}const d=readResearchData();d.questionnaires.push(record);writeResearchData(d);recordResearchEvent({...record,eventType:'questionnaire-submitted',configuration:recognitionConfig()});render();$('#questionnaire-status').textContent = `已儲存 · SUS ${record.sus} / 100 · Raw NASA-TLX ${record.rawTlx.toFixed(1)} / 100`;});
function download(name,text,type='text/csv;charset=utf-8'){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['\ufeff',text],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),0);}
function trialRows(data) {
  return data.events.filter(e => ['task-complete','task-abort'].includes(e.eventType)).map(end => {
    const related = data.events.filter(e => e.sessionId===end.sessionId && e.trialId===end.trialId && e.taskId===end.taskId && e.mode===end.mode);
    const operationOpportunities = related.filter(e=>e.annotation==='operation-opportunity').length + (Number.isFinite(end.expectedActions)?end.expectedActions:0);
    const accidentalTriggers = related.filter(e=>e.annotation==='accidental-trigger').length;
    return {participantId:end.participantId,sessionId:end.sessionId,mode:end.mode,taskId:end.taskId,trialId:end.trialId,status:end.eventType==='task-complete'?'complete':'abort',startedAt:related.find(e=>e.eventType==='task-start')?.timestamp,endedAt:end.timestamp,durationMs:end.durationMs,expectedActions:end.expectedActions,expectedMarked:related.filter(e=>e.annotation==='expected-action').length,successfulExpectedCommands:related.filter(e=>e.eventType==='command-executed'&&e.expectedAction&&e.success).length,operationOpportunities,accidentalTriggers,unintendedTransitionRate:operationOpportunities?accidentalTriggers/operationOpportunities*100:null,missedCommands:related.filter(e=>e.annotation==='missed-command').length,corrections:related.filter(e=>e.annotation==='correction').length,invalidTrial:related.some(e=>e.annotation==='invalid-trial')};
  });
}
document.querySelectorAll('[data-export]').forEach(button => button.addEventListener('click', () => {
  const data=readResearchData(), type=button.dataset.export;
  if(type==='config') { download('slidewave-experiment-configuration.json',JSON.stringify({exportedAt:new Date().toISOString(),sessions:data.sessions.map(s=>({sessionId:s.sessionId,participantId:s.participantId,sequence:s.sequence,conditions:s.conditions})),configuration:recognitionConfig()},null,2),'application/json'); return; }
  const map={events:['slidewave-event-log.csv',data.events,CSV_FIELDS.events],trials:['slidewave-trial-summary.csv',trialRows(data),CSV_FIELDS.trials],sessions:['slidewave-session-summary.csv',data.sessions,CSV_FIELDS.sessions]};
  const [name,rows,fields]=map[type]; download(name,toCSV(rows,fields));
}));
$('#export-all').addEventListener('click',()=>{const data=readResearchData();download('slidewave-research-export.json',JSON.stringify(data,null,2),'application/json');});
$('#refresh-dashboard').addEventListener('click',render);
function showResearchView(moveFocus = false) {
  const viewingResults = location.hash === '#results';
  $('#experiment').hidden = viewingResults;
  $('#results').hidden = !viewingResults;
  $('#nav-experiment').removeAttribute('aria-current');
  $('#nav-results').removeAttribute('aria-current');
  $(viewingResults ? '#nav-results' : '#nav-experiment').setAttribute('aria-current', 'page');
  document.title = viewingResults ? 'Results · SlideWave' : 'Experiment · SlideWave';
  if (viewingResults) render();
  if (moveFocus) {
    $(viewingResults ? '#results h1' : '#experiment h1').focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}
window.addEventListener('hashchange', () => showResearchView(true));
window.addEventListener('storage', event => {
  if (event.key === 'slidewave.hci.v1' && location.hash === '#results') render();
});
showResearchView();
