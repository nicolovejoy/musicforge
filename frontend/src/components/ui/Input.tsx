// The kit's 44px input: one native label activates the value from the
// caption, padding, or decorative icon. The global focus token is painted
// around the drawn box, rather than around the inset, borderless value.
const BOX = 'flex h-11 w-full items-center gap-2.5 rounded-mcm border border-line-strong bg-ground px-3.5 '
  + 'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-focus '
  + 'has-[:disabled]:border-dotted has-[:disabled]:border-ink-faint has-[:disabled]:cursor-not-allowed';

const VALUE = 'h-full w-full border-0 bg-transparent p-0 text-[15px] leading-5 text-ink-strong placeholder-ink-faint focus:outline-none disabled:text-ink-faint disabled:cursor-not-allowed';

export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement>, React.RefAttributes<HTMLInputElement> {
  label?: string;
  leading?: React.ReactNode;
  /** Value styling; conflicting utilities follow Tailwind's CSS precedence. */
  inputClassName?: string;
}

export function Input({ label, leading, className = '', inputClassName = '', ...rest }: InputProps) {
  return (
    <label className={`flex flex-col gap-1 ${className}`}>
      {label && <span className="text-[13px] font-medium leading-4 text-ink-muted">{label}</span>}
      <span className={BOX}>
        {leading && <span aria-hidden="true" className="flex-none text-ink-faint">{leading}</span>}
        <input className={`${VALUE} ${inputClassName}`} {...rest} />
      </span>
    </label>
  );
}
