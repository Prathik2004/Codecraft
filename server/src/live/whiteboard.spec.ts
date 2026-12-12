import { isWhiteboardOp } from './whiteboard';

describe('isWhiteboardOp', () => {
  it('accepts a clear and a well-formed stroke', () => {
    expect(isWhiteboardOp({ type: 'clear' })).toBe(true);
    expect(
      isWhiteboardOp({
        type: 'stroke',
        id: 's1',
        color: '#112233',
        width: 3,
        points: [
          [0, 0],
          [0.5, 1],
        ],
      }),
    ).toBe(true);
  });

  it.each([
    null,
    { type: 'clear', extra: true },
    { type: 'stroke', id: 's1', color: 'red', width: 3, points: [[0, 0]] },
    { type: 'stroke', id: 's1', color: '#112233', width: 99, points: [[0, 0]] },
    { type: 'stroke', id: 's1', color: '#112233', width: 3, points: [[2, 0]] },
    { type: 'stroke', id: 's1', color: '#112233', width: 3, points: [] },
  ])('rejects %p', (value) => {
    expect(isWhiteboardOp(value)).toBe(false);
  });
});
