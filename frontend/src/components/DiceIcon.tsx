interface DiceIconProps {
  className?: string;
  spinning?: boolean;
}

export function DiceIcon({ className = '', spinning = false }: DiceIconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={`${className} ${spinning ? 'animate-dice-roll' : ''}`}
    >
      <rect
        x="3" y="3" width="18" height="18" rx="3"
        stroke="currentColor" strokeWidth="2"
      />
      <circle cx="8" cy="8" r="1.5" fill="currentColor" />
      <circle cx="16" cy="8" r="1.5" fill="currentColor" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" />
      <circle cx="8" cy="16" r="1.5" fill="currentColor" />
      <circle cx="16" cy="16" r="1.5" fill="currentColor" />
    </svg>
  );
}
