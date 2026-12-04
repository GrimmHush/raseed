import { Injectable } from '@nestjs/common';
import type { ImportKindValue } from '@raseed/shared';
import type { ImportPipeline } from './types';

/**
 * The pipelines by kind, each registered by its provider in `ImportsModule` (one per ImportKind). A
 * kind with no pipeline is refused at upload (422 VALIDATION_FAILED on `kind`), before the file is read.
 */
@Injectable()
export class ImportPipelineRegistry {
  private readonly pipelines = new Map<ImportKindValue, ImportPipeline>();

  register(pipeline: ImportPipeline): void {
    this.pipelines.set(pipeline.kind, pipeline);
  }

  get(kind: ImportKindValue): ImportPipeline | undefined {
    return this.pipelines.get(kind);
  }
}
