import { motion, useReducedMotion } from 'motion/react';

export function TutorAvatar({ speaking, listening }: { speaking: boolean; listening: boolean }) {
  const reduced = useReducedMotion();
  const talking = speaking && !reduced;

  return (
    <svg viewBox="0 0 120 120" role="img" aria-label="Illustrated AI tutor"
      className="size-16 shrink-0 rounded-full bg-[#D3EBDE] sm:size-20">
      <circle cx="60" cy="58" r="49" fill="#ECF7EC" />
      <path fill="#302336" d="M23 91Q19 84 25 54C18 3 66-2 81 14Q101 18 97 58L103 97Z" />
      <path fill="#196553" d="M7 124Q12 94 46 89H74Q108 94 113 124Z" />
      <path fill="#FFF4D9" d="M42 90L60 118L78 90L71 85H49Z" />
      <path fill="#BF7150" d="M49 75V91Q60 106 71 91V75Z" />
      <motion.g animate={{ rotate: reduced ? 0 : listening ? -6 : talking ? [0, 2, 0, -1, 0] : 0 }}
        transition={talking ? { duration: 3.3, repeat: Infinity } : { duration: 0.25 }}>
        <g fill="#DB8C61">
          <ellipse cx="29" cy="57" rx="7" ry="10" />
          <ellipse cx="91" cy="57" rx="7" ry="10" />
        </g>
        <path fill="#EBA475" d="M29 45Q30 14 61 16Q92 17 91 46L89 61C85 79 69 89 60 89S35 79 31 61Z" />
        <path fill="#302336" d="M27 52Q20 9 56 8Q91 3 94 39L92 52Q85 28 71 23Q58 39 30 42Z" />
        <path d="M34 25Q45 12 64 14" stroke="#624054" strokeWidth="3" strokeLinecap="round" fill="none" />
        <g fill="none" strokeLinecap="round">
          <path d="M37 44Q44 40 51 43M69 43Q76 40 83 44" stroke="#462937" strokeWidth="2.7" />
          <path d="M60 55L57 63Q60 65 63 63" stroke="#BA694C" strokeWidth="1.7" />
          <path d="M37 63L43 64M77 64L83 63" stroke="#E68569" strokeWidth="4" />
        </g>
        <motion.g animate={{ scaleY: reduced ? 1 : [1, 1, 0.06, 1, 1] }}
          transition={{ duration: 4.2, times: [0, 0.45, 0.47, 0.49, 1], repeat: Infinity }}>
          {[45, 75].map(x => (
            <g key={x}>
              <ellipse cx={x} cy="54" rx="4" ry="5" fill="#342334" />
              <circle cx={x + 1} cy="52" r="1.4" fill="white" />
            </g>
          ))}
        </motion.g>
        <g stroke="#233D40" strokeWidth="2" fill="none">
          <rect x="32" y="47" width="24" height="15" rx="7" />
          <rect x="64" y="47" width="24" height="15" rx="7" />
          <path d="M56 52Q60 50 64 52M28 49L32 51M88 51L92 49" />
        </g>
        <g fill="#FFDB85">
          <circle cx="28" cy="67" r="3" /><circle cx="92" cy="67" r="3" />
        </g>
        <motion.g
          animate={talking ? { scaleY: [0.24, 1, 0.52, 0.89, 0.18, 0.65, 0.24], scaleX: [1, 0.8, 1, 0.68, 1] }
            : { scaleY: 0.25, scaleX: 1 }}
          transition={talking ? { duration: 0.74, repeat: Infinity } : { duration: 0.08 }}>
          <path d="M50 69Q60 71 70 69Q68 80 60 80T50 69" fill="#762C3B" />
          <path d="M52 70Q60 71 68 70L66 73H54Z" fill="#FFF6ED" />
          <path d="M55 78Q60 74 65 78Q60 81 55 78" fill="#F08884" />
        </motion.g>
      </motion.g>
    </svg>
  );
}
