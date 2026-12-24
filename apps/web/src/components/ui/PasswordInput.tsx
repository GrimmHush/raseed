import { forwardRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input, type InputProps } from './Input';

/**
 * A password with a Show button, so a long one typed on a phone can be read back. The button's name is its own word,
 * not "Show password": a label search for the password must find one control.
 */
export const PasswordInput = forwardRef<HTMLInputElement, Omit<InputProps, 'type'>>(function PasswordInput(
  { className = '', ...props },
  ref,
) {
  const { t } = useTranslation('common');
  const [shown, setShown] = useState(false);
  return (
    <div dir="ltr" /* logical-css-ignore: a password is direction-fixed content, so its button is always after it */ className="relative">
      {/* pe-20 keeps the text clear of the button. */}
      <Input ref={ref} ltr {...props} type={shown ? 'text' : 'password'} autoCapitalize="none" spellCheck={false} className={`pe-20 ${className}`} />
      <button
        type="button"
        data-same-field
        aria-controls={props.id}
        disabled={props.disabled}
        onClick={() => setShown((now) => !now)}
        className="absolute inset-y-0 end-1 my-auto h-11 rounded-control px-3 text-sm font-semibold text-brand-700 hover:text-brand-800"
      >
        {t(shown ? 'form.hide' : 'form.show')}
      </button>
    </div>
  );
});
