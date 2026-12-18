import { describe, expect, it } from 'vitest';
import { GestureRecognizer, FlickReturnRecognizer, PinchSwipeRecognizer } from './gesture-recognizer.js';

function pointing(x) {
  const points = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.5 }));
  points[0] = { x, y: 0.8 }; points[9] = { x, y: 0.4 };
  points[8] = { x, y: 0.1 }; points[6] = { x, y: 0.3 };
  for (const [tip, pip] of [[12,10],[16,14],[20,18]]) { points[tip] = { x, y: 0.6 }; points[pip] = { x, y: 0.4 }; }
  points[4] = { x: 0.4, y: 0.55 }; points[2] = { x: 0.5, y: 0.5 };
  return points;
}

function openPalm() {
  const points = pointing(0.5);
  for (const [tip, pip] of [[8,6],[12,10],[16,14],[20,18]]) {
    points[tip] = { x: 0.5, y: 0.1 };
    points[pip] = { x: 0.5, y: 0.3 };
  }
  points[4] = { x: 0.25, y: 0.35 };
  points[2] = { x: 0.45, y: 0.45 };
  return points;
}

function neutral(x) {
  const points = pointing(x);
  points[8] = { x, y: 0.6 };
  points[6] = { x, y: 0.4 };
  return points;
}

describe('GestureRecognizer', () => {
  it('recognizes a stable right swipe from mirrored camera coordinates as next', () => {
    const recognizer = new GestureRecognizer();
    const results = [];
    for (const [time, x] of [[0,0.8],[150,0.74],[300,0.66],[450,0.58],[600,0.5]]) results.push(recognizer.update(pointing(x), time, true));
    expect(results.some((result) => result.command === 'next')).toBe(true);
  });

  it('does not recognize swipes while disabled', () => {
    const recognizer = new GestureRecognizer();
    const result = recognizer.update(pointing(0.7), 100, false);
    expect(result.command).toBeNull();
    expect(result.state).toBe('DISABLED');
  });

  it('keeps the swipe trajectory through a brief missed detection frame', () => {
    const recognizer = new GestureRecognizer();
    const results = [];
    results.push(recognizer.update(pointing(0.8), 0, true));
    results.push(recognizer.update(pointing(0.74), 150, true));
    results.push(recognizer.update(null, 200, true));
    results.push(recognizer.update(pointing(0.66), 300, true));
    results.push(recognizer.update(pointing(0.58), 450, true));
    results.push(recognizer.update(pointing(0.5), 600, true));
    expect(results.some((result) => result.command === 'next')).toBe(true);
  });

  it('does not trigger a second command during the 0.5 second cooldown', () => {
    const recognizer = new GestureRecognizer();
    for (const [time, x] of [[0,0.8],[150,0.74],[300,0.66]]) recognizer.update(pointing(x), time, true);
    recognizer.update(neutral(0.5), 400, true);
    const result = recognizer.update(neutral(0.5), 700, true);
    expect(result.command).toBeNull();
    expect(result.state).toBe('COOLDOWN');
    expect(recognizer.update(null, 900, true).state).toBe('READY');
  });

  it('ignores the return movement after a swipe until the index finger is relaxed', () => {
    const recognizer = new GestureRecognizer();
    const firstSwipe = [];
    for (const [time, x] of [[0,0.8],[150,0.74],[300,0.66]]) firstSwipe.push(recognizer.update(pointing(x), time, true));
    expect(firstSwipe.some((result) => result.command === 'next')).toBe(true);

    const returnMotion = recognizer.update(pointing(0.85), 1900, true);
    expect(returnMotion.command).toBeNull();
    expect(returnMotion.gesture).toContain('收回食指');
    recognizer.update(neutral(0.85), 2000, true);
    expect(recognizer.update(neutral(0.85), 2300, true).state).toBe('READY');

    const nextSwipe = [];
    for (const [time, x] of [[2400,0.85],[2550,0.91],[2700,0.98]]) nextSwipe.push(recognizer.update(pointing(x), time, true));
    expect(nextSwipe.some((result) => result.command === 'previous')).toBe(true);
  });

  it('toggles on a palm hold once, then waits for a neutral pose to re-arm', () => {
    const recognizer = new GestureRecognizer();
    expect(recognizer.update(openPalm(), 0, false).command).toBeNull();
    expect(recognizer.update(openPalm(), 600, false).command).toBeNull();
    expect(recognizer.update(openPalm(), 1200, false).command).toBe('toggle');
    expect(recognizer.update(openPalm(), 1500, true).command).toBeNull();
    recognizer.update(pointing(0.5), 1700, true);
    recognizer.update(pointing(0.5), 1900, true);
    expect(recognizer.update(openPalm(), 2000, true).command).toBeNull();
    expect(recognizer.update(openPalm(), 2600, true).command).toBeNull();
    expect(recognizer.update(openPalm(), 3200, true).command).toBe('toggle');
  });
});

describe('FlickReturnRecognizer', () => {
  it('ignores return travel, resets after returning and resting, then accepts another swipe', () => {
    const r = new FlickReturnRecognizer({ swipeDistance: 0.1, swipeMinDuration: 100 });
    const outputs = [];
    for (const [t,x] of [[0,.72],[100,.68],[200,.58],[300,.48]]) outputs.push(r.update(pointing(x),t));
    expect(outputs.some(o => o.command === 'next')).toBe(true);
    expect(r.update(pointing(.58),400).command).toBeNull();
    expect(r.update(pointing(.67),500).command).toBeNull();
    r.update(pointing(.72),600); r.update(pointing(.72),800); r.update(pointing(.72),1000);
    expect(r.state).toBe('RESET');
    for (const [t,x] of [[1100,.72],[1200,.76],[1300,.84],[1400,.94]]) outputs.push(r.update(pointing(x),t));
    expect(outputs.some(o => o.command === 'previous')).toBe(true);
  });
  it('does not turn an incomplete flick or a timeout return into the opposite command', () => {
    const r = new FlickReturnRecognizer({swipeDistance:.15,swipeMinDuration:80,swipeMaxDuration:250});
    for(const [t,x] of [[0,.5],[90,.55],[150,.58],[220,.54],[300,.5]]) expect(r.update(pointing(x),t).command).toBeNull();
    expect(r.state).toBe('READY');
    r.update(pointing(.5),400);r.update(pointing(.56),500);r.update(pointing(.66),600);
    expect(r.state).toBe('RETURNING');
    for(const [t,x] of [[700,.58],[800,.5],[1000,.5]]) expect(r.update(pointing(x),t).command).toBeNull();
  });
});

describe('PinchSwipeRecognizer', () => {
  function pinched(x) {
    const p = pointing(x);
    p[4] = { x, y: .5 }; p[8] = { x: x + .02, y: .5 };
    p[5] = { x: x - .1, y: .4 }; p[17] = { x: x + .1, y: .4 };
    return p;
  }
  function openPinch(x){const p=pinched(x);p[8]={x:x+.12,y:.5};return p;}
  it('executes once per pinch, ends on release, and supports both directions', () => {
    const r = new PinchSwipeRecognizer({ swipeDistance: .1 });
    expect(r.update(pinched(.3),0).command).toBeNull();
    expect(r.update(pinched(.3),100).state).toBe('ARMED');
    expect(r.update(pinched(.45),200).command).toBe('previous');
    expect(r.update(pinched(.6),300).command).toBeNull();
    r.update(openPinch(.6),400);
    expect(r.update(openPinch(.9),500).command).toBeNull();
    r.update(pinched(.7),600); r.update(pinched(.7),700);
    expect(r.update(pinched(.55),800).command).toBe('next');
  });
  it('ignores sub-threshold distance jitter and resets safely after tracking loss', () => {
    const r = new PinchSwipeRecognizer({ swipeDistance:.1 });
    r.update(pinched(.3),0); r.update(pinched(.3),100);
    expect(r.update(pinched(.34),130).command).toBeNull();
    expect(r.update(null,400).state).toBe('IDLE');
    expect(r.update(pinched(.8),500).command).toBeNull();
  });
  it('requires release after a prolonged tracking loss before a new pinch can arm', () => {
    const r=new PinchSwipeRecognizer({swipeDistance:.1});
    r.update(pinched(.3),0);r.update(pinched(.3),100);r.update(pinched(.34),130);
    expect(r.update(null,400).state).toBe('IDLE');
    expect(r.update(pinched(.8),500).state).toBe('WAIT_RELEASE');
    expect(r.update(openPinch(.8),600).state).toBe('IDLE');
    r.update(pinched(.8),700);
    expect(r.update(pinched(.8),800).state).toBe('ARMED');
    expect(r.update(pinched(.6),900).command).toBe('next');
  });
});
