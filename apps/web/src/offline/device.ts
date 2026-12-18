import { db } from './db';

/** The `session` row that holds this install's device id (B5). The id logic itself is in auth/deviceId.ts. */
const ROW = 'deviceId';

/** The device id kept in IndexedDB, or undefined when there is none. Throws when IndexedDB is unavailable. */
export async function readStoredDeviceId(): Promise<string | undefined> {
  const stored = (await db.session.get(ROW))?.value;
  return typeof stored === 'string' && stored ? stored : undefined;
}

/** Keeps the device id in IndexedDB. Throws when IndexedDB is unavailable. */
export async function storeDeviceId(id: string): Promise<void> {
  await db.session.put({ key: ROW, value: id });
}
