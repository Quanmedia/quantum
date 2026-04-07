import clsx from "clsx";
import type { InputHTMLAttributes } from "react";

type Props = InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
};

export function Input({ label, className, ...rest }: Props) {
  return (
    <label className="block">
      {label && (
        <span className="block text-xs uppercase tracking-wider text-terminal-dim mb-1">
          {label}
        </span>
      )}
      <input className={clsx("input", className)} {...rest} />
    </label>
  );
}
