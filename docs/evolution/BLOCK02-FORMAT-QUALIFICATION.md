# Block 02 format qualification

**Status:** Bounded local engineering qualification only. This record documents the implemented subsets visible in the current candidate; it does not claim general standards conformance.

## Qualified local formats

| Format | Qualified scope | Integrity and safety boundary | Disposition |
|---|---|---|---|
| Canonical library backup | Strict canonical backup v1 and preserved historical v2 representations accepted by the version-specific readers | Original envelope is validated and its original digest is checked before any transformation; bounded UTF-8 input; restore is separate from Phrasebank portable files | Supported for explicit backup, empty restore, guarded nonempty replacement and reset workflows |
| Phrasebank & Editorial portable JSON | `termforge-phrase-editorial-workspace` version 1 only | Strict schema, SHA-256 corruption check, fatal UTF-8 decoding, depth/prototype-key checks, 200,000 UTF-16-character and 2 MiB limits; different schema from canonical backups | Supported; stored historical portable v1 format and digest semantics are unchanged |
| CSV | Approved synthetic import fixture byte hashes only, with explicitly selected comma delimiter | File rejected before read when over 2 MiB; fatal UTF-8 decode; exact raw-byte fixture digest; explicit delimiter; bounded pure parser; staged row review and additive reviewed changes | Supported only for the checked-in approved synthetic fixtures; arbitrary user CSV is not qualified |
| TSV | Approved synthetic import fixture byte hashes only, with explicitly selected tab delimiter | Same checks as CSV; no delimiter sniffing; staged row review and additive reviewed changes | Supported only for the checked-in approved synthetic fixtures; arbitrary user TSV is not qualified |
| Dictionary Pack JSON | Approved, synthetic, digest-pinned JSON packs only | 2 MiB file bound before read and after read, fatal UTF-8, strict JSON/schema validation, exact approved pack digest; session-only suggestion source | Supported for the approved built-in synthetic pack only; no general dictionary interchange claim |

## Explicitly deferred or excluded

- **TBX and TMX:** no parser, importer, exporter or conformance suite is implemented. Existing phrasebank presentation files explicitly disclaim TBX/TMX interchange. Do not accept or label arbitrary XML as TBX/TMX. Qualification is deferred until a reviewed subset, parser dependency/rights review, loss model and hostile-input suite are approved.
- **Generic XML:** unsupported. No XML parser is activated, so this candidate does not interpret DTDs, entities, schemas or external references. XML input is not a qualified import path. This avoids an XML external-request surface; it is not evidence of general XML parser hardening.
- **DOCX and PDF:** excluded from Block 02. DOCX remains excluded by governance.
- **Aligned translation memory:** deferred to Block 03. Current CSV/TSV staging does not establish bilingual alignment or TMX semantics.
- **Arbitrary dictionary packages:** unsupported. Only approved synthetic digest-pinned JSON packs may be loaded; third-party corpus acquisition and provider lookups remain out of scope.

## Implemented safeguards and evidence scope

- CSV/TSV intake uses fatal UTF-8 decoding, exact byte hashing against approved synthetic fixtures, a strict explicit delimiter, bounded parsing and staged review before an additive canonical change. Provenance retains digest/row/action/target identifiers and excludes raw source cells and grouping keys.
- Dictionary Pack input is bounded and strict, and its fixture digest is checked before the pack is used. Suggestions remain session-only and require reviewed application through the ordinary canonical change path.
- Canonical backup and Phrasebank portable envelopes stay separate. Their formats, digests, versioning and recovery semantics are not merged.
- Local tests cover the supported paths and existing import privacy assertions. The R8 browser journey installs monitoring before navigation in both its primary and fresh restore/reopen contexts, compares HTTP(S) origins exactly, observes WebSocket connections with normalized origins, and checks request URLs/bodies for the synthetic source markers. Its focused rerun passed with zero unauthorized external requests or marker transmission observed. This is synthetic local browser evidence, not a production network audit.
- The deterministic recovery selection test uses distinguishable synthetic backup files and verifies the later selected backup's digest and actual restored record. The frozen v1 recovery E2E exercises empty restore and guarded non-empty replacement, then compares the full canonical snapshot after reopening. See [migration and recovery evidence](BLOCK02-MIGRATION-RECOVERY-EVIDENCE.md).
- Because no TBX/TMX or generic XML parser exists, there are no positive TBX/TMX conformance results and no XML parser-specific DTD/entity regression claim. The correct disposition is deferred, not “compatible.”

## Relevant implementation and tests

- `src/application/delimited-file.ts`
- `src/domain/delimited-intake.ts`
- `src/domain/dictionary-pack.ts`
- `src/application/dictionary-pack-file.ts`
- `src/domain/backup.ts`
- `src/domain/phrasebank-portable.ts`
- `tests/unit/dictionary-pack.test.ts`
- `tests/unit/import-planner.test.ts`
- `tests/unit/backup.test.ts`
- `tests/e2e/s3-data-operations.spec.ts`
- `tests/e2e/s5-phrasebank-editorial.spec.ts`

