import { describe, expect, it } from 'vitest';
import { radioGroupKeys } from '../src/components/ui';

/** A keydown on a radio group of three, as React would hand it over (only what radioGroupKeys reads). */
function press(key: string, value: string) {
  const focused: number[] = [];
  const radios = [0, 1, 2].map((i) => ({ focus: () => focused.push(i) }));
  let prevented = false;
  let chosen: string | undefined;
  const e = { key, preventDefault: () => (prevented = true), stopPropagation: () => {}, currentTarget: { querySelectorAll: () => radios } };
  radioGroupKeys(e as unknown as Parameters<typeof radioGroupKeys>[0], ['code', 'split', 'diagram'], value, (v) => (chosen = v));
  return { chosen, focused, prevented };
}

describe('radioGroupKeys', () => {
  it('moves and chooses with the arrows (wrapping), Home and End, and focuses the new radio', () => {
    expect(press('ArrowRight', 'code')).toEqual({ chosen: 'split', focused: [1], prevented: true });
    expect(press('ArrowLeft', 'code')).toMatchObject({ chosen: 'diagram', focused: [2] });
    expect(press('ArrowDown', 'diagram')).toMatchObject({ chosen: 'code' });
    expect(press('End', 'code')).toMatchObject({ chosen: 'diagram' });
    expect(press('Home', 'diagram')).toMatchObject({ chosen: 'code' });
  });
  it('leaves other keys alone', () => {
    expect(press('Tab', 'code')).toEqual({ chosen: undefined, focused: [], prevented: false });
  });
});
