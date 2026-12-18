export const STORAGE_KEY = 'slidewave.hci.v1';
export const TASKS = [
  { id: 'sequential', label: 'Sequential Navigation', expected: 5 },
  { id: 'return', label: 'Swipe and Return', expected: 5 },
  { id: 'reversal', label: 'Direction Reversal', expected: 2 },
  { id: 'natural', label: 'Natural Presentation', expected: null },
  { id: 'target', label: 'Target Navigation', expected: 4 },
];
export const readResearchData = () => {
  try { return JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? { sessions: [], events: [], questionnaires: [] }; }
  catch { return { sessions: [], events: [], questionnaires: [] }; }
};
export function writeResearchData(data) { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); }
export function recordResearchEvent(event) {
  const data = readResearchData(); data.events.push({ ...event, timestamp: event.timestamp ?? new Date().toISOString() }); writeResearchData(data);
}
export function scoreSUS(answers) {
  if (!Array.isArray(answers) || answers.length !== 10 || answers.some(v => !Number.isInteger(v) || v < 1 || v > 5)) return null;
  return answers.reduce((sum, value, i) => sum + (i % 2 === 0 ? value - 1 : 5 - value), 0) * 2.5;
}
export function scoreRawTLX(scores) {
  const keys = ['mental','physical','temporal','performance','effort','frustration'];
  if (!scores || keys.some(k => !Number.isFinite(scores[k]) || scores[k] < 0 || scores[k] > 100)) return null;
  return keys.reduce((sum,k) => sum + scores[k],0) / keys.length;
}
export function summarize(data) {
  const sessions = new Map(data.sessions.map(s => [s.sessionId, s]));
  const invalidTrials = new Set(data.events.filter(e=>e.annotation==='invalid-trial').map(e=>`${e.sessionId}|${e.mode}|${e.taskId}|${e.trialId}`));
  const rows = ['baseline','flick-return','pinch'].map(mode => {
    const events = data.events.filter(e => e.mode === mode && e.eventType === 'command-executed');
    const expected = data.events.filter(e => e.mode === mode && ['expected-action','missed-command'].includes(e.annotation));
    const expectedCommands = events.filter(e => e.expectedAction === true);
    const corrections = data.events.filter(e => e.mode === mode && e.annotation === 'correction').length;
    const accidental = data.events.filter(e => e.mode === mode && e.annotation === 'accidental-trigger').length;
    const opportunities = data.events.filter(e=>e.mode===mode&&e.annotation==='operation-opportunity').length + data.events.filter(e=>e.mode===mode&&e.eventType==='task-complete'&&Number.isFinite(e.expectedActions)&&!invalidTrials.has(`${e.sessionId}|${e.mode}|${e.taskId}|${e.trialId}`)).reduce((n,e)=>n+e.expectedActions,0);
    const completedTrials = data.events.filter(e => e.mode === mode && e.eventType === 'task-complete');
    const questionnaires = data.questionnaires.filter(q => q.mode === mode);
    const times = completedTrials.map(e => e.durationMs / 1000).filter(Number.isFinite);
    const values = arr => arr.length ? arr.reduce((a,b)=>a+b,0)/arr.length : null;
    const orderedTimes=[...times].sort((a,b)=>a-b);
    const median=orderedTimes.length?(orderedTimes.length%2?orderedTimes[(orderedTimes.length-1)/2]:(orderedTimes[orderedTimes.length/2-1]+orderedTimes[orderedTimes.length/2])/2):null;
    const meanTime=values(times), sdTime=times.length>1?Math.sqrt(times.reduce((sum,t)=>sum+(t-meanTime)**2,0)/(times.length-1)):null;
    return { mode, n: completedTrials.length, commands: events.length, accidental, opportunities, unintendedRate:opportunities?accidental/opportunities*100:null, corrections, successRate: expected.length ? expectedCommands.filter(e=>e.success).length/expected.length*100 : null,
      meanTime, medianTime:median, sdTime,
      sus: values(questionnaires.map(q=>q.sus).filter(Number.isFinite)), tlx: values(questionnaires.map(q=>q.rawTlx).filter(Number.isFinite)), participants: new Set([...completedTrials.map(e=>sessions.get(e.sessionId)?.participantId),...questionnaires.map(q=>q.participantId)].filter(Boolean)).size };
  });
  return rows;
}
export const CSV_FIELDS = Object.freeze({
  events:['participantId','sessionId','timestamp','mode','taskId','trialId','eventType','annotation','detectedGesture','gestureState','executedCommand','success','expectedAction','slideBefore','slideAfter','durationMs','expectedActions','configuration'],
  trials:['participantId','sessionId','mode','taskId','trialId','status','startedAt','endedAt','durationMs','expectedActions','expectedMarked','successfulExpectedCommands','operationOpportunities','accidentalTriggers','unintendedTransitionRate','missedCommands','corrections','invalidTrial'],
  sessions:['participantId','sessionId','createdAt','sequence','parameterPolicy','configuration'],
});
export function toCSV(rows, fields = null) {
  if (!rows.length) return fields ? fields.map(field=>`"${field}"`).join(',') : '';
  const headers = fields ?? [...new Set(rows.flatMap(row => Object.keys(row)))];
  return [headers, ...rows.map(row => headers.map(key => row[key] ?? ''))].map(row => row.map(cell => {const value=cell&&typeof cell==='object'?JSON.stringify(cell):String(cell);return `"${value.replaceAll('"','""')}"`;}).join(',')).join('\r\n');
}
