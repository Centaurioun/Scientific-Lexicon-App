import type { ReviewInboxStoreErrorCode } from '@/domain/review-inbox-persistence';

export type ReviewInboxStoreResult<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly errorCode: ReviewInboxStoreErrorCode;
      readonly errorMessage: string;
    };
