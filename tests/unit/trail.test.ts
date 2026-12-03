import { describe, expect, it } from 'vitest';
import { EMPTY_TRAIL, forget, jump, record, stepBack, stepForward, TRAIL_CAP, trailMarks } from '../../src/renderer/trail';

const visit = (...paths: string[]) => paths.reduce(record, EMPTY_TRAIL);

describe('the trail', () => {
  it('remembers where you came from, three deep', () => {
    const trail = visit('a', 'b', 'c', 'd', 'e');
    expect(trail.current).toBe('e');
    expect(trail.back).toEqual(['b', 'c', 'd']);
    expect(trail.back).toHaveLength(TRAIL_CAP);
    expect(trail.forward).toEqual([]);
  });

  it('steps back and forward without recording, like a browser', () => {
    const back = stepBack(visit('a', 'b', 'c'))!;
    expect(back.target).toBe('b');
    expect(back.trail).toEqual({ back: ['a'], forward: ['c'], current: 'b' });

    const again = stepBack(back.trail)!;
    expect(again.target).toBe('a');
    expect(again.trail).toEqual({ back: [], forward: ['b', 'c'], current: 'a' });
    expect(stepBack(again.trail)).toBeNull();

    const forward = stepForward(again.trail)!;
    expect(forward.target).toBe('b');
    expect(forward.trail).toEqual({ back: ['a'], forward: ['c'], current: 'b' });
  });

  it('clears the way forward when you open something new from the middle', () => {
    const back = stepBack(visit('a', 'b', 'c'))!.trail;
    const fresh = record(back, 'x');
    expect(fresh).toEqual({ back: ['a', 'b'], forward: [], current: 'x' });
  });

  it('does not record the note that is already in front', () => {
    const trail = visit('a', 'b');
    expect(record(trail, 'b')).toBe(trail);
    // A note is on the trail once, where it was last read: the strip draws the
    // trail as marks, and one note drawn twice would be two places that are one.
    expect(visit('a', 'b', 'a', 'b').back).toEqual(['a']);
    expect(visit('a', 'b', 'c', 'a')).toEqual({ back: ['b', 'c'], forward: [], current: 'a' });
  });

  it('forgets a note that is gone', () => {
    const trail = forget(visit('a', 'b', 'c'), 'b');
    expect(trail).toEqual({ back: ['a'], forward: [], current: 'c' });
    expect(stepBack(trail)!.target).toBe('a');
  });

  it('jumps several steps, moving the notes passed over to the other side', () => {
    const trail = visit('a', 'b', 'c', 'd');
    const back = jump(trail, -2)!;
    expect(back).toEqual({ target: 'b', trail: { back: ['a'], forward: ['c', 'd'], current: 'b' } });
    expect(jump(back.trail, 2)).toEqual({ target: 'd', trail: { back: ['a', 'b', 'c'], forward: [], current: 'd' } });
    expect(jump(trail, 1)).toBeNull();
    expect(jump(trail, 0)).toBeNull();
  });

  it('treats opening the note just ahead as a step forward', () => {
    const back = stepBack(visit('a', 'b', 'c'))!.trail;
    expect(record(back, 'c')).toEqual({ back: ['a', 'b'], forward: [], current: 'c' });
  });

  it('marks each note by how far it is from the one in front', () => {
    const trail = stepBack(visit('a', 'b', 'c'))!.trail;
    expect(trailMarks(trail)).toEqual([
      { path: 'a', offset: -1 }, { path: 'b', offset: 0 }, { path: 'c', offset: 1 },
    ]);
    expect(trailMarks(EMPTY_TRAIL)).toEqual([]);
  });
});
