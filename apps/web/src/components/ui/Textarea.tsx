import type { TextareaHTMLAttributes } from 'react';
import { CONTROL } from './control';

interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** Set by `Field`. */
  invalid?: boolean;
}

/** Text of several lines inside a `Field`. A single-line input drops the line breaks of a stored text at the first key. */
export function Textarea({ invalid, rows = 3, className = '', ...props }: TextareaProps) {
  return <textarea dir="auto" rows={rows} aria-invalid={invalid || undefined} className={`min-h-12 w-full ${CONTROL} ${className}`} {...props} />;
}
