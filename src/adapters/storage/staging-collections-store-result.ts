import type { StagingStoreErrorCode } from '@/domain/staging-collections';

export type StagingStoreResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly errorCode: StagingStoreErrorCode;
      readonly errorMessage: string;
    };
