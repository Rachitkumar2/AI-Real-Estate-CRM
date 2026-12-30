import { useId, useState, type ComponentPropsWithoutRef } from 'react';
import { Eye, EyeOff } from 'lucide-react';

export function PasswordInput({ label, ...inputProps }: { label: string } &
  Omit<ComponentPropsWithoutRef<'input'>, 'id' | 'type' | 'className'>) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;

  return <>
    <label htmlFor={id} className="block text-sm font-medium">{label}</label>
    <div className="relative mt-1">
      <input {...inputProps} id={id} type={visible ? 'text' : 'password'} spellCheck={false} autoCapitalize="none" className="field pr-12!" />
      <button type="button" className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-r-lg text-slate-600 hover:text-teal-700 focus-visible:outline-2 focus-visible:outline-teal-600 disabled:opacity-50"
        aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`} aria-controls={id} disabled={inputProps.disabled}
        onClick={() => setVisible((current) => !current)}>
        <Icon size={18} aria-hidden="true" />
      </button>
    </div>
  </>;
}
