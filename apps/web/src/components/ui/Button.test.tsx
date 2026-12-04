import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SubscriptionContext } from '../../auth/useSubscription';
import { READ_ONLY } from '../../test/subscriptionFixtures';
import { Button } from './Button';

describe('Button', () => {
  it('renders danger and secondary with distinct classes', () => {
    render(<><Button variant="danger">Del</Button><Button variant="secondary">Sec</Button><Button>Pri</Button></>);
    const [d, s, p] = ['Del', 'Sec', 'Pri'].map((n) => screen.getByRole('button', { name: n }).className);
    expect(new Set([d, s, p]).size).toBe(3);
  });

  it('sm and md differ in size', () => {
    render(<><Button size="sm">Small</Button><Button>Medium</Button></>);
    expect(screen.getByRole('button', { name: 'Small' }).className)
      .not.toBe(screen.getByRole('button', { name: 'Medium' }).className);
  });

  it('writes disables it on a read-only subscription', () => {
    render(
      <SubscriptionContext.Provider value={{ subscription: READ_ONLY as never, timeZone: null, writable: false, refetch: async () => undefined }}>
        <Button writes>Save</Button>
      </SubscriptionContext.Provider>,
    );
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
  });

  it('loading sets aria-busy and disables', () => {
    render(<Button loading>Go</Button>);
    const b = screen.getByRole('button', { name: 'Go' });
    expect(b).toHaveAttribute('aria-busy', 'true');
    expect(b).toBeDisabled();
  });
});
