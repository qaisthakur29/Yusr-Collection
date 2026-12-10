import { useMemo, type CSSProperties } from 'react';

// Riff on the brand: the YŪSR glyphs, the Arabic letters of "الحمد" (al-ḥamd)
// and a star accent — scattered as a faint streetwear texture.
const CHARS = ['Y', 'U', 'S', 'R', 'ا', 'ل', 'ح', 'م', 'د', '✦'];

const COUNT = 28;
const MIN_SIZE_REM = 2.25; // text-4xl
const MAX_SIZE_REM = 8; // text-9xl
const MIN_OPACITY = 0.05;
const MAX_OPACITY = 0.1;

interface FloatingLetter {
  char: string;
  top: string;
  left: string;
  fontSize: string;
  opacity: number;
  rotation: string;
  animation: string;
}

function rand(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function buildLetters(): FloatingLetter[] {
  return Array.from({ length: COUNT }, () => {
    const duration = rand(10, 25); // seconds
    // A negative delay drops each letter into the middle of its cycle, so they
    // start out of sync instead of all rising together on first paint.
    const delay = -rand(0, duration);
    return {
      char: CHARS[Math.floor(Math.random() * CHARS.length)],
      top: `${rand(5, 95)}%`,
      left: `${rand(5, 95)}%`,
      fontSize: `${rand(MIN_SIZE_REM, MAX_SIZE_REM)}rem`,
      opacity: rand(MIN_OPACITY, MAX_OPACITY),
      rotation: `${rand(-18, 18)}deg`,
      animation: `float-random ${duration.toFixed(1)}s ease-in-out ${delay.toFixed(1)}s infinite`,
    };
  });
}

/**
 * Decorative, non-interactive field of floating brand letters.
 *
 * Fixed across the whole viewport so it sits behind every route. Each glyph
 * keeps its own resting tilt via the `--rot` variable, which the `float-random`
 * keyframes (in index.css) read while drifting the letters up and down.
 */
export function FloatingLetters() {
  // Built once per mount: regenerating on every render would make the letters
  // jump each time App re-renders.
  const letters = useMemo(buildLetters, []);

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 overflow-hidden pointer-events-none select-none"
    >
      {letters.map((letter, index) => (
        <span
          key={index}
          className="absolute font-heading text-[#C62828] will-change-transform"
          style={
            {
              top: letter.top,
              left: letter.left,
              fontSize: letter.fontSize,
              opacity: letter.opacity,
              '--rot': letter.rotation,
              animation: letter.animation,
            } as CSSProperties
          }
        >
          {letter.char}
        </span>
      ))}
    </div>
  );
}
