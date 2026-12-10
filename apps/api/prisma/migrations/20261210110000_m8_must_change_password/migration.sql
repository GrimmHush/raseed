-- M8 Task 9 (R8): a temporary password (a user created by MANAGEMENT, or a MANAGEMENT reset) must be
-- changed at first sign-in. While true, every authenticated route except change-password, logout,
-- GET /me and PATCH /me/locale answers 403 PASSWORD_CHANGE_REQUIRED. Existing users are not flagged.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
