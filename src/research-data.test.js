import { describe, expect, it } from 'vitest';
import { scoreSUS, scoreRawTLX, summarize, toCSV, CSV_FIELDS } from './research-data.js';

describe('research scoring and summaries', () => {
  it('scores SUS using alternating item polarity', () => {
    expect(scoreSUS([3,3,3,3,3,3,3,3,3,3])).toBe(50);
    expect(scoreSUS([5,1,5,1,5,1,5,1,5,1])).toBe(100);
    expect(scoreSUS([1,2])).toBeNull();
  });
  it('labels and averages the six Raw NASA-TLX dimensions', () => {
    expect(scoreRawTLX({mental:10,physical:20,temporal:30,performance:40,effort:50,frustration:60})).toBe(35);
    expect(scoreRawTLX({mental:101})).toBeNull();
  });
  it('uses only manually marked accidental and expected actions in summaries', () => {
    const summary = summarize({sessions:[{sessionId:'s',participantId:'p'}],events:[
      {mode:'baseline',eventType:'research-annotation',annotation:'expected-action'},
      {mode:'baseline',eventType:'command-executed',expectedAction:true,success:true},
      {mode:'baseline',eventType:'research-annotation',annotation:'accidental-trigger'},
      {mode:'baseline',sessionId:'s',eventType:'task-complete',durationMs:2000}
    ],questionnaires:[]})[0];
    expect(summary.accidental).toBe(1);
    expect(summary.successRate).toBe(100);
    expect(summary.meanTime).toBe(2);
    expect(summary.participants).toBe(1);
  });
  it('quotes CSV delimiters and quotes', () => { expect(toCSV([{a:'x,y',b:'a"b'}])).toContain('"x,y","a""b"'); });
  it('calculates unintended transition rate using defined opportunities and exports fixed empty headers', () => {
    const row=summarize({sessions:[],events:[{mode:'pinch',eventType:'task-complete',expectedActions:5},{mode:'pinch',annotation:'accidental-trigger'}],questionnaires:[]}).find(s=>s.mode==='pinch');
    expect(row.unintendedRate).toBe(20);
    expect(toCSV([],CSV_FIELDS.events).split(',')).toHaveLength(CSV_FIELDS.events.length);
  });
  it('uses the midpoint as the median for an even number of task durations',()=>{
    const row=summarize({sessions:[],events:[{mode:'baseline',eventType:'task-complete',durationMs:1000},{mode:'baseline',eventType:'task-complete',durationMs:3000}],questionnaires:[]})[0];
    expect(row.medianTime).toBe(2);
    expect(row.sdTime).toBeCloseTo(1.4142,3);
  });
});
