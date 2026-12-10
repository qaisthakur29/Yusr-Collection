import { useMemo, type CSSProperties } from 'react';

// Arabic-only texture: dhikr phrases plus single letters of "الحمد" / "راج" and
// a star accent, scattered faintly for an Islamic streetwear feel.
const CHARS = ['الحمد لله', 'سبحان الله', 'الله أكبر', 'رجال الفجر', 'ا', 'ل', 'ح', 'م', 'د', 'ر', 'ج', '✦'];

const COUNT = 45;
const MIN_SIZE_REM = 1.875; // text-3xl
const MAX_SIZE_REM = 6; // text-8xl
const MIN_OPACITY = 0.03;
const MAX_OPACITY = 0.08;

// Discrete tilts (matching rotate-12 / -rotate-12 / rotate-45) so the field
// reads as deliberately placed rather than uniformly jittered.
const ROTATIONS = [-45, -12, 12, 45];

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
    const duration = rand(10, 30); // seconds
    // A negative delay drops each letter into the middle of its cycle, so they
    // start out of sync instead of all rising together on first paint.
    const delay = -rand(0, duration);
    return {
      char: CHARS[Math.floor(Math.random() * CHARS.length)],
      top: `${rand(5, 95)}%`,
      left: `${rand(5, 95)}%`,
      fontSize: `${rand(MIN_SIZE_REM, MAX_SIZE_REM)}rem`,
      opacity: rand(MIN_OPACITY, MAX_OPACITY),
      rotation: `${ROTATIONS[Math.floor(Math.random() * ROTATIONS.length)]}deg`,
      animation: `float-random ${duration.toFixed(1)}s ease-in-out ${delay.toFixed(1)}s infinite`,
    };
  });
}

/**
 * Decorative, non-interactive field of floating Arabic text.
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
          className="absolute font-heading text-[#800020] will-change-transform"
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
