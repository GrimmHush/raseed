import { isBusy } from './busy';

const prisma = (code: string, message: string, meta?: object) => Object.assign(new Error(message), { code, meta });

describe('isBusy: a request that ran out of time waiting its turn (D-243)', () => {
  it.each([
    ['a lock wait past lock_timeout', prisma('P2010', 'Raw query failed. Code: `55P03`. Message: `canceling statement due to lock timeout`', { code: '55P03' })],
    ['its transaction timed out under it', prisma('P2028', 'Transaction API error: Transaction already closed: A query cannot be executed on an expired transaction. The timeout for this transaction was 15000 ms, however 15003 ms passed since the start of the transaction.')],
    ['no free connection', prisma('P2028', 'Transaction API error: Unable to start a transaction in the given time.')],
    ['no free connection for a query outside a transaction', prisma('P2024', 'Timed out fetching a new connection from the connection pool.')],
  ])('%s', (_name, error) => expect(isBusy(error)).toBe(true));

  it.each([
    ['a fault of ours with the same code', prisma('P2028', "Transaction API error: Transaction not found. Transaction ID is invalid, refers to an old closed transaction Prisma doesn't have information about anymore, or was obtained before disconnecting.")],
    ['a deadlock', prisma('P2034', 'Transaction failed due to a write conflict or a deadlock. Please retry your transaction')],
    ['anything else', new TypeError('x is undefined')],
    ['nothing', null],
  ])('not %s', (_name, error) => expect(isBusy(error)).toBe(false));
});
