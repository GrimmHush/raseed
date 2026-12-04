import type { PrismaService } from '../prisma/prisma.service';
import { PlatformDirectoryService } from './platform-directory.service';

describe('PlatformDirectoryService.findAdminSession (M7)', () => {
  it('selects only what the guard needs: never passwordHash', async () => {
    const findUnique = jest.fn().mockResolvedValue({ id: 'a', email: 'e', name: 'n', active: true, sessionVersion: 1 });
    const prisma = { unsafeCrossTenantPlatform: { platformAdmin: { findUnique } } } as unknown as PrismaService;
    await new PlatformDirectoryService(prisma).findAdminSession('a');
    const { select, where } = findUnique.mock.calls[0]![0] as { select: Record<string, boolean>; where: object };
    expect(where).toEqual({ id: 'a' });
    expect(Object.keys(select).sort()).toEqual(['active', 'email', 'id', 'name', 'sessionVersion']);
    expect(select).not.toHaveProperty('passwordHash');
  });
});
