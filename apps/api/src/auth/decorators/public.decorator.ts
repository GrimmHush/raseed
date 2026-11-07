import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'raseed:isPublic';
/** Opts a route out of JwtAuthGuard. Everything is authenticated by default. */
export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
