import { Global, Module } from '@nestjs/common';
import { Clock } from './clock';

/** Global, so any service can inject `Clock` without importing a module (D-048). */
@Global()
@Module({ providers: [Clock], exports: [Clock] })
export class ClockModule {}
