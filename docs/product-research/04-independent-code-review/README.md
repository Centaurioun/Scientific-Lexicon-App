# TermForge independent code review at `4fad756f`

**Status:** Independent source review and candidate architecture proposal. Product implementation, release, real-data readiness and scientific qualification are outside this package. The Principal Architect and Owner retain decision authority.

## Read this package

1. [Baseline and methodology](BASELINE-AND-METHODOLOGY.md) identifies the immutable source, historical CI evidence, actual agents and limits.
2. [Repository coverage matrix](REPOSITORY-COVERAGE-MATRIX.md) shows tracked-file inventory, module ownership and substantive inspection limits.
3. [Consolidated findings](CONSOLIDATED-FINDINGS.md) adjudicates the source findings, including FC-R01–FC-R03, with severity and confidence separated.
4. [AiReviewPanel decomposition proposal](AI-REVIEW-PANEL-DECOMPOSITION-PROPOSAL.md) compares alternatives and gives a candidate incremental design for Architect/Owner review.
5. [Behavior preservation and test strategy](BEHAVIOR-PRESERVATION-AND-TEST-STRATEGY.md) defines characterization, differential checks, stop conditions and rollback.
6. [Prioritized engineering roadmap](PRIORITIZED-ENGINEERING-ROADMAP.md) separates hardening closure, new correctness work, panel refactoring, other maintainability, and deferred product development.
7. [Verification evidence](VERIFICATION-EVIDENCE.md) records what was actually executed in this review and the historical native run separately.

## Independent specialist reports

- [A01 — canonical integrity](reviews/A01-CANONICAL-INTEGRITY.md)
- [A02 — AI security and privacy](reviews/A02-AI-SECURITY-PRIVACY.md)
- [A03 — scientific correctness](reviews/A03-SCIENTIFIC-CORRECTNESS.md)
- [A04 — architecture and maintainability](reviews/A04-ARCHITECTURE-MAINTAINABILITY.md)
- [B01 — panel state and lifecycle](reviews/B01-AI-PANEL-STATE-LIFECYCLE.md)
- [B02 — panel modularization](reviews/B02-AI-PANEL-MODULARIZATION.md)
- [B03 — behavior parity](reviews/B03-AI-PANEL-BEHAVIOR-PARITY.md)
- [C01 — adversarial challenge](reviews/C01-ADVERSARIAL-REVIEW.md)

The specialists inspected the pinned source and associated tests. Their reports distinguish source inference from runtime observation. Green CI at the pinned commit is historical and does not close the untested adversarial cases in this review. No findings quota or CodeScene score target was used.
