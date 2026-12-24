import type { StructuredProvenanceRef, VerificationAssertion } from '@/domain/schema';

/** Counts only active user-confirmed assertions, excluding revoked history records. */
export function countActiveAssertions(
  assertions: readonly Pick<VerificationAssertion, 'status'>[],
): number {
  let count = 0;
  for (const assertion of assertions) {
    if (assertion.status === 'active') {
      count += 1;
    }
  }
  return count;
}

/** Formats a structured externalRef provenance record for compact display in /library. */
export function formatExternalProvenanceRef(ref: StructuredProvenanceRef): string {
  const label = ref.sourceLabel.trim();
  if (ref.origin === 'staged-import') {
    return `${label} (${ref.importFormat.toUpperCase()}, row ${ref.rowIndex + 1})`;
  }
  return `${label} (packet ${ref.packetId.slice(0, 8)}, task ${ref.taskId.slice(0, 8)})`;
}
