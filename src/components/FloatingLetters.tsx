import { useMemo, type CSSProperties } from 'react';

// Single Arabic letters only — scattered as a faint texture.
const CHARS = ['ا', 'ل', 'ح', 'م', 'د', 'ر', 'ب', 'س', 'ن', 'ع', 'و', 'ف', 'ق'];

// A grid that divides evenly by the responsive column counts (4 / 8 / 12), so
// every breakpoint tiles full rows with no partial cells.
const CELLS = 96;
const OCCUPANCY = 0.45; // ~40-50% of cells hold a letter

const MIN_SIZE_REM = 1.5; // text-2xl
const MAX_SIZE_REM = 4.5; // text-7xl

// Discrete tilts (matching rotate-12 / -rotate-12 / rotate-45).
const ROTATIONS = [-45, -12, 12, 45];

interface FloatingLetter {
  char: string;
  fontSize: string;
  rotation: string;
  animation: string;
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function buildCells(): (FloatingLetter | null)[] {
  return Array.from({ length: CELLS }, () => {
    // Leave most cells empty; the grid guarantees the letters never stack.
    if (Math.random() > OCCUPANCY) return null;

    const duration = rand(10, 30); // seconds
    // A negative delay drops each letter into the middle of its cycle, so they
    // drift out of sync instead of all rising together on first paint.
    const delay = -rand(0, duration);
    return {
      char: CHARS[Math.floor(Math.random() * CHARS.length)],
      fontSize: `${rand(MIN_SIZE_REM, MAX_SIZE_REM).toFixed(2)}rem`,
      rotation: `${ROTATIONS[Math.floor(Math.random() * ROTATIONS.length)]}deg`,
      animation: `float-random ${duration.toFixed(1)}s ease-in-out ${delay.toFixed(1)}s infinite`,
    };
  });
}

/**
 * Decorative, non-interactive field of floating Arabic letters.
 *
 * Laid out on a full-viewport CSS grid so each glyph owns its own cell and can
 * never overlap a neighbour. Each letter keeps its own resting tilt via the
 * `--rot` variable, which the `float-random` keyframes (in index.css) read while
 * drifting the letters up and down.
 */
export function FloatingLetters() {
  // Built once per mount: regenerating on every render would make the letters
  // jump each time App re-renders.
  const cells = useMemo(buildCells, []);

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 overflow-hidden pointer-events-none select-none grid grid-cols-4 md:grid-cols-8 lg:grid-cols-12 auto-rows-fr h-screen w-screen"
    >
      {cells.map((cell, index) => (
        <div key={index} className="flex items-center justify-center">
          {cell && (
            <span
              className="pointer-events-none select-none will-change-transform text-[#5E1914] opacity-[0.08]"
              style={
                {
                  fontSize: cell.fontSize,
                  '--rot': cell.rotation,
                  animation: cell.animation,
                } as CSSProperties
              }
            >
              {cell.char}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}
