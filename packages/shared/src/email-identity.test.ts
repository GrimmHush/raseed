import { describe, expect, it } from 'vitest';
import { emailIdentityKey } from './email-identity';

describe('emailIdentityKey (D-095)', () => {
  it('keys plus-tags, dots and googlemail.com of one Gmail mailbox alike', () => {
    const key = emailIdentityKey('name@gmail.com');
    expect(key).toBe('name@gmail.com');
    expect(emailIdentityKey('Name+1@Gmail.com')).toBe(key);
    expect(emailIdentityKey('n.a.m.e@googlemail.com')).toBe(key);
    expect(emailIdentityKey('  N.ame+trial2@GoogleMail.com ')).toBe(key);
  });

  it('keeps dots outside Gmail', () => {
    expect(emailIdentityKey('first.last@outlook.com')).toBe('first.last@outlook.com');
  });

  it('drops a plus-tag on every domain', () => {
    expect(emailIdentityKey('a+b@example.com')).toBe('a@example.com');
    expect(emailIdentityKey('a+b+c@example.com')).toBe('a@example.com');
  });

  it('splits at the last @', () => {
    expect(emailIdentityKey('"a@b"+x@example.com')).toBe('"a@b"@example.com');
  });

  it('never produces an empty local part', () => {
    expect(emailIdentityKey('+x@example.com')).toBe('+x@example.com');
    expect(emailIdentityKey('.+x@gmail.com')).toBe('.+x@gmail.com');
    expect(emailIdentityKey('+x@googlemail.com')).toBe('+x@gmail.com');
  });

  it('keeps different mailboxes apart', () => {
    expect(emailIdentityKey('other@gmail.com')).not.toBe(emailIdentityKey('name@gmail.com'));
    expect(emailIdentityKey('name@example.com')).not.toBe(emailIdentityKey('name@gmail.com'));
  });
});
