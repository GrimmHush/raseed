import { Body, Controller, Get, HttpCode, HttpStatus, Param, Patch, Post, Query, Req } from '@nestjs/common';
import type { ArgumentMetadata } from '@nestjs/common';
import {
  createUserSchema,
  ERROR_CODES,
  Role,
  updateUserSchema,
  type CreateUserInput,
  type MfaResetResult,
  type UpdateUserInput,
} from '@raseed/shared';
import { z } from 'zod';
import type { Request } from 'express';
import { Roles } from '../auth/decorators/roles.decorator';
import { MfaService } from '../auth/mfa.service';
import { AllowWhenReadOnly } from '../billing/subscription-access.decorators';
import { SubscriptionService } from '../billing/subscription.service';
import { DomainException } from '../common/errors/domain.exception';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { TenantSessionCheck } from '../tenancy/tenant-session-check';
import { AfterCommitEffect } from '../reports/pdf/after-commit';
import { currentTenant } from '../tenancy/tenant-context';
import { ManualTenantTransaction, RetryOnDeadlock } from '../tenancy/transaction-timeout.decorator';
import { UsersService } from './users.service';

const idParam = new ZodValidationPipe(z.string().uuid());
const projectQuery = new ZodValidationPipe(z.string().uuid().optional());

/**
 * A missing homeProjectId gets its own code (Q1: every seat belongs to a project) rather
 * than the generic VALIDATION_FAILED the schema alone would give.
 */
class CreateUserPipe extends ZodValidationPipe<CreateUserInput> {
  constructor() {
    super(createUserSchema);
  }

  override transform(value: unknown, metadata?: ArgumentMetadata): CreateUserInput {
    const home = (value as { homeProjectId?: unknown } | null)?.homeProjectId;
    if (home === undefined || home === null || home === '') {
      throw new DomainException(ERROR_CODES.HOME_PROJECT_REQUIRED, HttpStatus.UNPROCESSABLE_ENTITY);
    }
    return super.transform(value, metadata);
  }
}

@Controller('users')
export class UsersController {
  constructor(
    private readonly users: UsersService,
    private readonly subscriptions: SubscriptionService,
    private readonly mfa: MfaService,
  ) {}

  /**
   * M27 (D-198): a user created with an email is mailed a set-password link once the transaction has committed
   * (`AfterCommitEffect`, so a deadlock retry or a rollback sends nothing twice or at all). The answer adds `invited`.
   */
  @Post()
  @Roles(Role.MANAGEMENT)
  @RetryOnDeadlock()
  async create(@Body(new CreateUserPipe()) body: CreateUserInput) {
    const { invite, ...created } = await this.users.create(body);
    if (!invite) return created;
    const { requestId, ip } = currentTenant();
    return new AfterCommitEffect(created, () => invite({ requestId, ip }));
  }

  /** STORES_MANAGER may read the list (section 4); only MANAGEMENT manages. */
  @Get()
  @Roles(Role.MANAGEMENT, Role.STORES_MANAGER)
  list(@Query('projectId', projectQuery) projectId?: string) {
    return this.users.list(projectId);
  }

  /**
   * M16 Task 5 (Ruling M16-h): also corrects another user's email or phone. @ManualTenantTransaction: the service
   * commits the change in its own transaction and only then sends the new address its verification link and the old
   * one its notice. The interceptor's pre-check still refuses a read-only company.
   */
  @Patch(':id')
  @Roles(Role.MANAGEMENT)
  @ManualTenantTransaction()
  update(@Param('id', idParam) id: string, @Body(new ZodValidationPipe(updateUserSchema)) body: UpdateUserInput, @Req() req: Request) {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    return this.users.update(id, body, {
      partial: TenantSessionCheck.contextFor(req, auth),
      auth,
      gate: { access: 'write', subscriptions: this.subscriptions },
    });
  }

  /** Allowed while read-only (D-233), as archiving a project is: it only frees a seat, to subscribe with fewer. */
  @Post(':id/deactivate')
  @AllowWhenReadOnly()
  @Roles(Role.MANAGEMENT)
  @HttpCode(201)
  @RetryOnDeadlock()
  deactivate(@Param('id', idParam) id: string) {
    return this.users.deactivate(id);
  }

  /**
   * M8 Task 9 (R8): a new temporary password, shown once; the user must change it at the next sign-in.
   * @ManualTenantTransaction (M10 final review I2): the service commits the reset in its own transaction and
   * then clears the user's failed-login count. The interceptor's pre-check still refuses a read-only company.
   * M17 (M17-i): 409 USER_DE_IDENTIFIED for a de-identified user.
   */
  @Post(':id/reset-password')
  @Roles(Role.MANAGEMENT)
  @HttpCode(201)
  @ManualTenantTransaction()
  resetPassword(@Param('id', idParam) id: string, @Req() req: Request) {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    return this.users.resetPassword(id, {
      partial: TenantSessionCheck.contextFor(req, auth),
      auth,
      gate: { access: 'write', subscriptions: this.subscriptions },
    });
  }

  /**
   * M14 (D-110): turns a colleague's two-step sign-in off (the lost-phone way back) and signs them out everywhere.
   * 201 `{}`; 404 for an unknown or foreign id; 409 CANNOT_RESET_OWN_MFA on oneself; 409 MFA_NOT_ENROLLED when off.
   */
  @Post(':id/mfa/reset')
  @Roles(Role.MANAGEMENT)
  @HttpCode(201)
  @ManualTenantTransaction()
  async resetMfa(@Param('id', idParam) id: string, @Req() req: Request): Promise<MfaResetResult> {
    const auth = req.auth;
    if (!auth) throw DomainException.unauthenticated();
    await this.mfa.resetForUser(id, {
      partial: TenantSessionCheck.contextFor(req, auth),
      auth,
      gate: { access: 'write', subscriptions: this.subscriptions },
    });
    return {};
  }

  /** Takes a seat again (409 SEAT_LIMIT when full). M17 (M17-i): 409 USER_DE_IDENTIFIED for a de-identified user. */
  @Post(':id/reactivate')
  @Roles(Role.MANAGEMENT)
  @HttpCode(201)
  @RetryOnDeadlock()
  reactivate(@Param('id', idParam) id: string) {
    return this.users.reactivate(id);
  }
}
