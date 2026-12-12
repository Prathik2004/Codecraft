export const MAX_WHITEBOARD_OPS = 2_000;
const MAX_POINTS = 500;

export type WhiteboardOp =
  | {
      type: 'stroke';
      id: string;
      color: string;
      width: number;
      /** Points as fractions of the board's width and height (0 to 1), so any screen size works. */
      points: [number, number][];
    }
  | { type: 'clear' };

const COLOR = /^#[0-9a-f]{6}$/i;

function isPoint(value: unknown): value is [number, number] {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    value.every(
      (coordinate) =>
        typeof coordinate === 'number' &&
        Number.isFinite(coordinate) &&
        coordinate >= 0 &&
        coordinate <= 1,
    )
  );
}

/** Whiteboard messages come from browsers, so the server only passes on well-formed ones. */
export function isWhiteboardOp(value: unknown): value is WhiteboardOp {
  if (typeof value !== 'object' || value === null) return false;
  const op = value as Record<string, unknown>;
  if (op.type === 'clear') return Object.keys(op).length === 1;
  return (
    op.type === 'stroke' &&
    typeof op.id === 'string' &&
    op.id.length > 0 &&
    op.id.length <= 64 &&
    typeof op.color === 'string' &&
    COLOR.test(op.color) &&
    typeof op.width === 'number' &&
    op.width >= 1 &&
    op.width <= 40 &&
    Array.isArray(op.points) &&
    op.points.length > 0 &&
    op.points.length <= MAX_POINTS &&
    op.points.every(isPoint)
  );
}
