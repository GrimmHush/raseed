import { Link, type LinkProps } from 'react-router-dom';
import { useCanWrite } from '../auth/useSubscription';

/**
 * A link to a screen that only writes (new item, edit item). A read-only subscription (D-054) cannot be
 * given `disabled`, so it renders as a link that is marked disabled and goes nowhere; the screen shows
 * `ReadOnlyReason` beside it. The server refuses the write either way.
 */
export function WriteLink({ to, className = '', children, ...rest }: LinkProps) {
  const canWrite = useCanWrite();
  if (canWrite) return <Link to={to} className={className} {...rest}>{children}</Link>;
  const { 'aria-label': ariaLabel } = rest;
  return (
    <span role="link" aria-disabled="true" aria-label={ariaLabel} className={`${className} cursor-not-allowed opacity-50`}>
      {children}
    </span>
  );
}
