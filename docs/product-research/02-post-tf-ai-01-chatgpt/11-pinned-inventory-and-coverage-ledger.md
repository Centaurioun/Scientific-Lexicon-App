# 11 — Pinned repository inventory and conservative inspection ledger

**Baseline commit:** a679e7d9d2fe3840757f53520d4765db0b36d85c  
**Baseline Git tree:** 20754a442948bc9dc6e83c3180282eec3eedc28a  
**Inventory evidence:** GitHub recursive tree response, not truncated; 720 blob entries.  
**Status:** PARTIAL / source excerpt-level inspection. This is a ledger of evidence, not a test report or code-review certification.

Start with [01 — product map](01-current-product-codebase-and-coverage.md), [09 — additional findings](09-adversarial-source-traces-and-integrity.md), [10 — requirements and test oracles](10-owner-traceability-and-test-oracles.md). The product baseline is fixed. The earlier nine documents were published at research commit 68aebc05e153ccaab45416097e60ff585526207e; this continuation adds annexes only. GitHub tree hashes identify committed blobs, not a hash of unpublished Studio files. No current competing-agent research report was read. No local runtime or tests were run.

## How to interpret the ledger

- S = specific source/configuration/document/test portions recorded in this stream's notes and reports; some files may have been fetched in full by the connector but only selected passages are claimed inspected. A listed test is not a test execution. A line number may refer to a representative statement rather than a complete reviewed range.
- U = inventory only / no sufficiently specific content-inspection record in this conservative ledger. Earlier report 01 describes additional broad slices, but if the exact path cannot be reconstructed it is not counted as S here.
- H = metadata only for the assignment/current peer-research directory, if any; do not open other current research results. The supplied research assignment is S.
- This is an exact denominator and a **lower bound** of identifiable inspected paths, not a percentage of code audited. No file is claimed fully audited merely because it is listed S.
- Files in the earlier historical research directory are legitimate traceability evidence, not the current independent peer research. Historical claims still require current source verification.

| Root | Baseline blobs | S: identified inspected slices |
|---|---:|---:|
| (root) | 15 | 2 |
| .github | 1 | 1 |
| docs | 245 | 10 |
| scripts | 3 | 0 |
| src | 251 | 66 |
| tests | 205 | 9 |
| Total | 720 | 88 |

## Remaining work, ranked by risk

1. Complete staging/Inbox persistence, all mode-transition and restore callers, source receipt verification and canonical transaction/audit/receipt invariants. Inspect all relevant tests, including negative and cross-store/crash cases. Focus F-001/005/006/007/010/012 before any real-data decision.
2. Complete provider registration/forget/disconnect, local loopback, all API status/transport/consent/cancellation handlers and local-model filesystem/manifest/installer/index lifecycle; verify no external transmission or credentials retention beyond policy. Do not perform live account access or model downloads.
3. Complete all first-party domain/application and feature components, style/accessibility and input/format handling; reconcile all older requirements and test oracles. Inspect tests marked U and verify concrete source relationships instead of inferring from names.
4. If separately authorized safe isolated preview becomes available, run synthetic journeys across all nine routes, 1440/1280/390 viewports, keyboard/focus/screen-reader, 2,310 groups/100–200 selected, 600 bilingual concepts, 2,000 staged rows within per-file limits, cross-tab and interruption. Record reproducible results, not user/private data. No such environment was established in this stream.
5. Re-evaluate proposed fixes and UX alternatives with independent reviewer and Owner; establish scientific holdout/rights/real-data criteria separately. No release gate promotion.

## Complete blob inventory

Each row is path, Git blob SHA, byte size (where supplied), status and inspected scope. This is derived from the exact pinned tree, not from the current default branch. It includes file metadata for all baseline blobs; none of the U/H entries implies content access.

| Path | Blob SHA | Bytes | Status | Scope |
|---|---|---:|:---:|---|
| .env.example | 5f4f177de44f2c26ece00e909ab5c9e37f0a83fb | 1321 | U |  |
| .github/workflows/termforge-native-qualification.yml | fbf23e3144a9cd4782c9879d514fb2b96ae703e4 | 4308 | S | 3–9,38–90: CI trigger, build/test steps |
| .gitignore | 226dbc1cb5b90bf0415c15aae1393509f6e9cc28 | 217 | U |  |
| .ignore | 615e581e9799f0b9c7d8047439211fc5f19d3329 | 180 | U |  |
| .npmrc | 4b02ff8e5e864392f397dd55a82aca53ee72b3df | 45 | U |  |
| AGENTS.md | da055b5611863b8aa9fe3bc7299216bd6e2dab19 | 39808 | U |  |
| README.md | 8f14b9ea4ac6b60a73b2174ec966f65bd5aa5325 | 3062 | S | product/gates/route count |
| docs/FINAL_INTEGRATED_REVIEW_HARDENING.md | 85a0a66d89af72447a696fe43b31e7a09c4f70ba | 14015 | U |  |
| docs/README.md | 1753ae8e897ace0217caff05659aef5cf4d012d4 | 12005 | U |  |
| docs/WP01_COMPLETE_CORE_APPLICATION.md | f15cd6b3dda9242cf7a4f2ce0ccc49542b81e7ac | 43076 | U |  |
| docs/WP02_SCIENTIFIC_INTELLIGENCE.md | 812189deba2c159cfcf91745f53faf3422d069ef | 29553 | U |  |
| docs/WP03_DATA_OPERATIONS.md | f1fc129a78a7947d543720b2260c3f92848512e0 | 11892 | U |  |
| docs/WP04_SOURCE_ENRICHMENT_AI.md | 63ed1c2217843f8e6f5ef164ed75a8aeec52e04b | 14167 | U |  |
| docs/WP05_PHRASEBANK_EDITORIAL.md | ea147af79fde4128671814425a8dea01212ea003 | 11173 | U |  |
| docs/WP06_SCIENTIFIC_WRITING_QA.md | f28bd9475a2c94243a0178fb5fa5e03bc713a643 | 6845 | U |  |
| docs/WP07_TURKISH_ADVANCED_FEATURES.md | af80ff90bc176e997ef1f905bdb0f9aa207c6a0a | 7999 | U |  |
| docs/approved/AGENTS.md | 0880d375005e4b995d3636a4bfa99f1ad849a2a9 | 3681 | U |  |
| docs/approved/README.md | 6ac82649c7bc3f55f635ddbdf1fed4f178cc85aa | 1319 | U |  |
| docs/approved/SOURCE-DOCUMENTATION-INDEX-438.md | 69060f6b348e17d2e3578e331869db445fb384a5 | 3775 | U |  |
| docs/architecture/MASTER-DESIGN-BASELINE-v1.0.md | 9446734fdd5f4291e3800fd6495d08e50ae43562 | 30307 | U |  |
| docs/decisions/ENGINEERING-DECISION-WORKFLOW.md | 64b7d16c2c72c71340016195b1c1bacb0e8a6b5a | 3724 | U |  |
| docs/decisions/MASTER-DESIGN-APPROVAL.md | 124621866a058777501076119f2e9c793f6058d1 | 3156 | U |  |
| docs/engineering/AUTOMATED-QUALIFICATION-PROTOCOL.md | 50720a1b1495aa05e73658da04a064a6afa41f96 | 6375 | U |  |
| docs/evaluation/BLOCK01-ACCEPTANCE.md | d2bda34e9c7b6e2290dba44ac713683de17c676c | 25948 | U |  |
| docs/evaluation/BLOCK01-SYNTHETIC-EVALUATION.md | 0615a3cee56bc26b388877b1a20dfa995f741563 | 17172 | U |  |
| docs/evaluation/FINAL-INTEGRATED-REVIEW-REGISTER.md | e749c8171b57cc0f7b0cbe91873aa0a1d8814406 | 12456 | U |  |
| docs/evaluation/FINAL-INTEGRATED-REVIEW-REPORT.md | 13e9b819e86530c2646af71e7d3c537d67b8ea9a | 20712 | U |  |
| docs/evaluation/FINAL-NATIVE-ENGINEERING-QUALIFICATION.md | bd13ef2ae1ddaeecdc0e3b9ff52ecdede5e131d1 | 5664 | U |  |
| docs/evaluation/G4-REAL-DATA-READINESS.md | 656f5a23238a4b69c837e3e1c0534618934999a7 | 17248 | U |  |
| docs/evaluation/G5-SCIENTIFIC-HOLDOUT-PROTOCOL.md | 1f61434c96ee4e3bdf9b91a13adca19ae597e981 | 4176 | U |  |
| docs/evaluation/P0-CODEX-QUALIFICATION-REPORT.md | ca9d16ce026834ba701a43358efcc0f968935975 | 18464 | U |  |
| docs/evaluation/P0-INDEPENDENT-REVIEW.md | c4f3e13289f1bf60300f6761e1e025f01fedba72 | 4102 | U |  |
| docs/evaluation/S1-ACCEPTANCE.md | c6eea851e5c9d90f5d02143a33f2ff927c714184 | 12683 | U |  |
| docs/evaluation/S1-WRITING-PLANS-REVIEW.md | 072c382183930521394e5d3f1d7e692fe7133f13 | 3363 | U |  |
| docs/evaluation/WP01-INDEPENDENT-QUALIFICATION.md | 7385f44f546ec1d978300ed069cc4f6f9c3e37f7 | 22352 | U |  |
| docs/evaluation/WP02-ACCEPTANCE.md | 6e760c2832b181c1bcea22e838650662c5592146 | 9219 | U |  |
| docs/evaluation/WP02-AI-STUDIO-CLOSURE.md | 9957dcc5a82aa676035cc43d6547cdf1784ef14b | 34199 | U |  |
| docs/evaluation/WP02-BENCHMARK-PROTOCOL.md | 0163fccea8786659bdd21f46a028b8af93b62278 | 4624 | U |  |
| docs/evaluation/WP02-FINAL-HARDENING.md | 7db49c76286acc91ddfdff883e105183e38e02b4 | 20103 | U |  |
| docs/evaluation/WP02-FINAL-QUALIFICATION.md | 280229799dd32d63b93c75182588c52a01b64a12 | 4045 | U |  |
| docs/evaluation/WP02-INDEPENDENT-QUALIFICATION.md | a3c76b8da84979094c8aa5cb4fe6a962d2980185 | 14835 | U |  |
| docs/evaluation/WP02-NATIVE-CI.md | ec46e27a56ed473481803c29e4c8fcd9cc78bbfe | 2312 | U |  |
| docs/evaluation/WP02-SYNTHETIC-COMPARISON.md | f7511e4c55915a842e0f82c7250854c14afe8813 | 7330 | U |  |
| docs/evaluation/WP03-ACCEPTANCE.md | 14fd746e0122868d87eaf884bd807b229d64091e | 21060 | U |  |
| docs/evaluation/WP03-FINAL-QUALIFICATION.md | a30dc55ace0b1bdf47f137d8147beafb11d9c80e | 5857 | U |  |
| docs/evaluation/WP03-TRANSITION-HARDENING.md | b7478133a2b330f533c3d1e6f151bd45a7d87b29 | 8015 | U |  |
| docs/evaluation/WP04-ACCEPTANCE.md | 7534b8fd84c205f8a861f7332670a893e072566e | 31572 | U |  |
| docs/evaluation/WP04-FINAL-QUALIFICATION.md | 19fe710b83208ac853e7b2421e22dc3ba69b4074 | 3922 | U |  |
| docs/evaluation/WP04-TRANSITION-HARDENING.md | 72251b6480694a81736f076b305efe6bd4ec2616 | 9606 | U |  |
| docs/evaluation/WP05-ACCEPTANCE.md | 4532e856c01a8e80017e3ebb7549c4e2fab60865 | 26217 | U |  |
| docs/evaluation/WP05-FINAL-QUALIFICATION.md | a10871ba01762cba2f434834ffb2e7656f14284e | 3250 | U |  |
| docs/evaluation/WP06-ACCEPTANCE.md | 13968e189c21b07fd6621a97bded75ea338b7740 | 9442 | U |  |
| docs/evaluation/WP06-FINAL-QUALIFICATION.md | 91684b3dfe43ed795a6fc2bc04d91cda7cada1a8 | 2855 | U |  |
| docs/evaluation/WP07-ACCEPTANCE.md | a0f2ac2253e634f58098c344ceca3ed1c17d3baa | 12570 | U |  |
| docs/evaluation/WP07-FINAL-QUALIFICATION.md | d098e57878dda732b9d5fc6a402cc4206da372ca | 2537 | U |  |
| docs/evolution/BLOCK02-ACCEPTANCE.md | 55336a76d898a277b6f4eb6437319cc53d484b1c | 6778 | U |  |
| docs/evolution/BLOCK02-FORMAT-QUALIFICATION.md | 4770babe4020b48154c79d01c6f109c8fd6aa13c | 5477 | U |  |
| docs/evolution/BLOCK02-MIGRATION-RECOVERY-EVIDENCE.md | 9e685e551151e1396a101284dad4abaad040c179 | 6313 | U |  |
| docs/evolution/BLOCK03-ARCHITECTURE-AND-IMPLEMENTATION-PLAN.md | ca5e81c50dd54ab2731a9de869eea82d298462b9 | 9631 | U |  |
| docs/evolution/BLOCK03-FINAL-DELIVERY.md | 36448e8bb36a8c231f9ef840b94b71bca73dbb4a | 11035 | U |  |
| docs/evolution/CANONICAL-V2-CONTRACT.md | 98aa8f06c34344a522bdb0c9eab89cc933ded030 | 22142 | U |  |
| docs/evolution/FINAL-REVIEW-QUEUE.md | bd235536267779464a66040d61fb1dbdab3c82b5 | 6634 | U |  |
| docs/evolution/ROADMAP.md | 268c789939a9176b316b7b1342dcce523ba253bb | 3718 | U |  |
| docs/handoffs/BLOCK01-IMPLEMENTATION-LEDGER.md | b819ed5499d144c3db5ca3092087df0369f92bb0 | 17145 | U |  |
| docs/handoffs/BLOCK02-A-CODEX-CONTINUATION.md | cad04d0437b67d6f70db929078ffb1d9a46994eb | 4825 | U |  |
| docs/handoffs/BLOCK02-IMPLEMENTATION-LEDGER.md | fc0166c694c05b9d2c2d8164627e71f16fb95e73 | 21828 | U |  |
| docs/handoffs/BLOCK03-FINAL-CONTINUATION-2026-12-02.md | aab642ead852bae70f122c17a0ac54a61f31276d | 4636 | U |  |
| docs/handoffs/CHATGPT-CONTINUATION-2026-11-27.md | e7e56a088a81a8d0babeea068771154143dfc7e5 | 15094 | U |  |
| docs/handoffs/CHATGPT-CONTINUATION-2026-12-01-BLOCK02.md | 654f63afb95802b38d80ee4a886d9dafd84516e3 | 42414 | U |  |
| docs/handoffs/CHATGPT-CONTINUATION-2026-12-03-STABILIZATION.md | 634009bc672bb82ae7ee476a65a77b9fe54c6a1a | 73577 | U |  |
| docs/handoffs/CHATGPT-CONTINUATION-2026-12-04-FC07.md | 027f398198245e6b23e84330b55948a57e105718 | 55014 | U |  |
| docs/handoffs/CHATGPT-CONTINUATION-2026-12-05-TF-OU-01-B06B.md | 0e1ad1e575e01d59b646865aa8ef059c0683a453 | 94386 | U |  |
| docs/handoffs/CHATGPT-CONTINUATION-2026-12-05-TF-OU-01.md | 2644c2b200029f2735bd922de233a37c3c7eb42b | 68394 | U |  |
| docs/handoffs/CHATGPT-CONTINUATION-2026-12-06-TF-OU-01-B06B-SLICE21.md | 7ae2090685f0f4c1f4d2ab95d6ceb1c0186a2f17 | 117595 | U |  |
| docs/handoffs/CHATGPT-CONTINUATION-2026-12-06-TF-OU-01-B06B-SLICE28.md | 0b7f3c8ed11d27be6996c89291d8a2625364f8d8 | 143893 | U |  |
| docs/handoffs/CHATGPT-CONTINUATION-2026-12-07-TF-AI-01-BRAINSTORMING.md | 197ef7853c0c858dcdae57ea456c97693a04888c | 143393 | U |  |
| docs/handoffs/CURRENT-STATE.md | be5f81f637f173b4b84b448c95df0187d7550a85 | 57145 | U |  |
| docs/handoffs/EVOLUTION-BLOCK01-START.md | cc050f92e2fb1940b93e10553f47dfb913d89f80 | 1353 | U |  |
| docs/handoffs/EVOLUTION-BLOCK02-START.md | 3e64446c67ede457d2abc51d60aeb18098ea99d2 | 1542 | U |  |
| docs/handoffs/FINAL-INTEGRATED-REVIEW-LEDGER.md | a801ab29f30b573d4d629b49fa2910f7f61f90eb | 6834 | U |  |
| docs/handoffs/WP01-IMPLEMENTATION-LEDGER.md | 2ca8ec448b5afaee1169942d5958a19e5fa448c6 | 18457 | U |  |
| docs/handoffs/WP02-AI-STUDIO-CLOSURE.md | 245865e5585052864b09915427c4522e28e75bf0 | 16271 | U |  |
| docs/handoffs/WP02-CLOSE-WP03-START.md | b501f6c41a9aa66e519cbfe31e0a55ba99689797 | 2379 | U |  |
| docs/handoffs/WP02-CODEX-HANDOFF.md | 4e26805da2c03cbc138c64996d2bb0b9b76d65fd | 4445 | U |  |
| docs/handoffs/WP02-FINAL-HARDENING.md | ca309f6302ead94d668ad23cecf6c099cfbb455d | 11513 | U |  |
| docs/handoffs/WP02-IMPLEMENTATION-LEDGER.md | b2813793c5e8344e9245c152a37f9f6ca7f7da70 | 18945 | U |  |
| docs/handoffs/WP03-CLOSE-WP04-START.md | 2f8a128f90199cd0086e98f6e9e0360fb45d9b1d | 2677 | U |  |
| docs/handoffs/WP03-IMPLEMENTATION-LEDGER.md | 7bfac3854cdfc879a6c5b5d5b860c0ea7002dcf9 | 17498 | U |  |
| docs/handoffs/WP04-CLOSE-WP05-START.md | bea8282c0c0081be81562401ee3a52bc5226d625 | 1551 | U |  |
| docs/handoffs/WP04-IMPLEMENTATION-LEDGER.md | 8f710be67b09062c62d3a824bc04bd81a69ec083 | 8637 | U |  |
| docs/handoffs/WP05-CLOSE-WP06-START.md | 83df4b54b24d67365f6311efa61df79c54320187 | 1223 | U |  |
| docs/handoffs/WP05-IMPLEMENTATION-LEDGER.md | 66e7d037db5715e0ce74b929c3b6f3455ad9b823 | 4776 | U |  |
| docs/handoffs/WP06-CLOSE-WP07-START.md | 6eb9b8d5dcf06925134f515093d7da1183b522fc | 1413 | U |  |
| docs/handoffs/WP06-IMPLEMENTATION-LEDGER.md | eff8e6a80963d32fffccb7d6f21f445d71bea47b | 5616 | U |  |
| docs/handoffs/WP07-CLOSE-FINAL-REVIEW-START.md | 0029a6ed9e0311c833ace77ba7c6a45c60122520 | 1480 | U |  |
| docs/handoffs/WP07-IMPLEMENTATION-LEDGER.md | 699b5f422f78cf6cf1d84941c82cbc41f777838b | 7866 | U |  |
| docs/handoffs/wp02-codex-transfer/docs/evaluation/WP02-ACCEPTANCE.md.txt | 256ca05469e9e11a9c2e1ee3f4c22964200092db | 4686 | U |  |
| docs/handoffs/wp02-codex-transfer/docs/evaluation/WP02-INDEPENDENT-QUALIFICATION.md.txt | a3c76b8da84979094c8aa5cb4fe6a962d2980185 | 14835 | U |  |
| docs/handoffs/wp02-codex-transfer/docs/evaluation/WP02-SYNTHETIC-COMPARISON.md.txt | f7511e4c55915a842e0f82c7250854c14afe8813 | 7330 | U |  |
| docs/handoffs/wp02-codex-transfer/docs/handoffs/WP02-IMPLEMENTATION-LEDGER.md.txt | 838c85a2fd3ce6d60cdbf8602839008691db1983 | 13572 | U |  |
| docs/handoffs/wp02-codex-transfer/manifest.json | 9bd36b1a3a6d251b452c110bf736310f6093b60f | 6871 | U |  |
| docs/handoffs/wp02-codex-transfer/next-env.d.ts.txt | a419cbe4e3a5e8d4b481b851dbf4ac767de069e6 | 296 | U |  |
| docs/handoffs/wp02-codex-transfer/src/adapters/documents/markdown.ts.txt | 9c45eab04bfa38976caa1c3fca8cecea5422d716 | 10385 | U |  |
| docs/handoffs/wp02-codex-transfer/src/application/dictionary-lookup.ts.txt | 7eaa7577ed10e95c83300ff705977e096e320eb3 | 5002 | U |  |
| docs/handoffs/wp02-codex-transfer/src/application/dictionary-pack-file.ts.txt | 10e7a2e112f9dd6e79dcd8916e60f0454bcb7fb2 | 1119 | U |  |
| docs/handoffs/wp02-codex-transfer/src/application/evaluation.ts.txt | 70d792f0f7e3eff4d1a2089008db7cb3984e50e0 | 12111 | U |  |
| docs/handoffs/wp02-codex-transfer/src/application/extraction.ts.txt | aa22de1ecce8a56a1dc87bd83204fc9469382b1a | 14059 | U |  |
| docs/handoffs/wp02-codex-transfer/src/application/ranking.ts.txt | 42d04c439b8e22199bd10e33745f7b72262ece73 | 11263 | U |  |
| docs/handoffs/wp02-codex-transfer/src/domain/dictionary-pack.ts.txt | d626b492ea861cdbf962820effce61e3374d414b | 3218 | U |  |
| docs/handoffs/wp02-codex-transfer/src/domain/document-input.ts.txt | e667d2df794d5ae36ce8477ea78f8c0af10dc945 | 4428 | U |  |
| docs/handoffs/wp02-codex-transfer/src/domain/extraction.ts.txt | ea96ffa245dadcac873122b229e89e310cfa5dee | 5345 | U |  |
| docs/handoffs/wp02-codex-transfer/src/features/extraction/ExtractionWorkspace.tsx.txt | 1c40043b5fbca502b462d5eb547c3200b7e2b081 | 38494 | U |  |
| docs/handoffs/wp02-codex-transfer/tests/e2e/s2-async-races.spec.ts.txt | 384a8036cef4b4fe0e00e27a08db0d26a5da807f | 2884 | U |  |
| docs/handoffs/wp02-codex-transfer/tests/e2e/s2-integrated.spec.ts.txt | 52295e4a8dfb347f7941bf13519d90aedc1c4c4b | 2946 | U |  |
| docs/handoffs/wp02-codex-transfer/tests/unit/dictionary-pack.test.ts.txt | 2e076d1701feed5fcc07ec17093d6347dae5d166 | 8482 | U |  |
| docs/handoffs/wp02-codex-transfer/tests/unit/document-input.test.ts.txt | 6021943fb3794c9eac4fc583c0454a16adc4f3d1 | 8400 | U |  |
| docs/handoffs/wp02-codex-transfer/tests/unit/evaluation.test.ts.txt | f2c4f6feb75efeab42ec3678bca10db35f471546 | 6958 | U |  |
| docs/handoffs/wp02-codex-transfer/tests/unit/ranking.test.ts.txt | 30900f5fcbfeb82614290610e1257ac2a0c6d02c | 10706 | U |  |
| docs/handoffs/wp02-codex-transfer/tests/unit/s2-comparison.test.ts.txt | 504e517a82b5503faf9562187fda78510b2d9056 | 8822 | U |  |
| docs/overhaul/CONSOLIDATED-IMPLEMENTATION.md | 661dd54e8ef6863188b0b88425d37d6433e56404 | 13415 | U |  |
| docs/overhaul/DESIGN-TOKENS.json | ca021ec1e045dc69c4becb18829321e63d1d8f35 | 1637 | U |  |
| docs/overhaul/FIGMA-FRAME-INDEX.md | 5b4d035070a9752e7ee2606f32dc48c82ce7ea1b | 5843 | U |  |
| docs/overhaul/FIGMA-PREVIEW-MANIFEST.json | 1c1fa89ec51dba8525b3f83adfee4e42665d0941 | 4504 | U |  |
| docs/overhaul/FINAL-FUNCTIONAL-BLOCKS.md | 10b374ce9d5d4aa64ca6fa732f045404e074a3ce | 4878 | U |  |
| docs/overhaul/FINAL-FUNCTIONAL-COMPLETION.md | 0f37c258dbe665ed38267e6ac302a70f9a13f286 | 17570 | U |  |
| docs/overhaul/FINAL-FUNCTIONAL-LEDGER.md | 79351293e007a1695243ddd9c04a57b9150ff6f4 | 110392 | U |  |
| docs/overhaul/FINAL-FUNCTIONAL-REPORT.md | 99cb82a8134813d119fa809f0134f4fb98e03111 | 90623 | U |  |
| docs/overhaul/FUNCTIONAL-SPECIFICATION.md | ac98d412620a9b8332c72f0266c9dd67d16ab624 | 12376 | U |  |
| docs/overhaul/IMPLEMENTATION-LEDGER.md | 8ff81f0bed8f08c6a56b804653ce7483dfe28cc0 | 14570 | U |  |
| docs/overhaul/IMPLEMENTATION-REPORT.md | 373a057effb47f277b437b2232f339c144c28257 | 22975 | U |  |
| docs/overhaul/IMPLEMENTATION-ROADMAP.md | 2b03400a75ac2adf891ff2cabe23fd3fba85f8f8 | 6037 | U |  |
| docs/overhaul/LOCAL-EMBEDDING-MODEL.md | d4d7d7e7431df3f7ca1986c1aa058ac9e0f97239 | 9382 | U |  |
| docs/overhaul/LOCAL-MODEL-USAGE.md | 2d98e12e0e206079ed7b17323f7c0c2955d8bb5f | 2748 | U |  |
| docs/overhaul/POST-OVERHAUL-REVIEW.md | 07ed33ff464d59df81cd133b6cce171fec363afd | 19586 | U |  |
| docs/overhaul/README.md | 0823b1aa97848b4624ce14c15c21d6085b50b6f4 | 1483 | U |  |
| docs/overhaul/STABILIZATION-IMPLEMENTATION.md | ef515eecae45b994730d3ed32b8abd5dd30caeb5 | 24244 | U |  |
| docs/overhaul/STABILIZATION-LEDGER.md | 616d0b49a308ff5f7601040376fb3ca01d2db4de | 6968 | U |  |
| docs/overhaul/STABILIZATION-REPORT.md | 9162aed7549a3044c7cc6335fe2f38d8a84e2785 | 36993 | U |  |
| docs/overhaul/UI-UX-SPECIFICATION.md | 7e33b8de158b21d69b61070494bb7f818279123f | 3660 | U |  |
| docs/overhaul/figma-previews/01-home.png | fe6b0fc465899785323abbafa6a6c0d86ac9d841 | 92852 | U |  |
| docs/overhaul/figma-previews/02-discover-setup.png | b5924f4cf809c6c90d8494e490e9c42b9002cba2 | 90919 | U |  |
| docs/overhaul/figma-previews/03-research.png | 34747ef78284909d5efdc04504b3cb842fb47823 | 142611 | U |  |
| docs/overhaul/figma-previews/04-reading.png | a98351d707e3269f342baedc4144f2bb905eed38 | 134176 | U |  |
| docs/overhaul/figma-previews/05-ai-assistance.png | e0edcf705eafd0917c524607e4dc8a9fa1259a20 | 136238 | U |  |
| docs/overhaul/figma-previews/06-approval.png | fd86b43a41ddf0fb5f8bd4bc470c9a718b864b90 | 124295 | U |  |
| docs/overhaul/figma-previews/07-lexicon.png | be6e068a60fa56affeac183dee12c8ab0a56883a | 103287 | U |  |
| docs/overhaul/figma-previews/08-meaning-review.png | 5da1a9f07ca9cd2cc10c8ceb53ccecc9a9b74c96 | 88611 | U |  |
| docs/overhaul/figma-previews/09-enrichment-relations.png | 33d19ee224df4e8b838ec47030dabfa06b882891 | 92514 | U |  |
| docs/overhaul/figma-previews/10-studio.png | d886ec41dbd646aeff90ebbb32d81ec32b3c9c10 | 98112 | U |  |
| docs/overhaul/figma-previews/11-manuscript-qa.png | f151d0f6d93d2d0f28a112e44999eb08a9dfb8e4 | 119145 | U |  |
| docs/overhaul/figma-previews/12-translation.png | e4d673059e396bc7290469f415818ae957755724 | 95303 | U |  |
| docs/overhaul/figma-previews/13-phrasebank.png | cbc57bbb3e8142e4660efc15db4a891c06502ad0 | 102981 | U |  |
| docs/overhaul/figma-previews/14-data-management.png | faca59ddbc298edb997f4b0dce13afe771628bba | 92829 | U |  |
| docs/overhaul/figma-previews/15-import.png | 78c3d91fa23cb0900399c4c071f8d9970cf3e1cf | 106860 | U |  |
| docs/overhaul/figma-previews/16-backup-recovery.png | fca6bf2ade55d89a3d996b7dcfe25466ebc82148 | 100140 | U |  |
| docs/overhaul/figma-previews/17-ai-settings.png | 9a5dd958813c66da07642073ecb943aa14efca1a | 102031 | U |  |
| docs/overhaul/figma-previews/18-document-ready.png | ab9f582f6491d19befc255e8771f37053b31be12 | 105823 | U |  |
| docs/overhaul/figma-previews/19-transmission-preview.png | 4a3eb9be8a29069e4738243a42a9508401859c91 | 118441 | U |  |
| docs/overhaul/figma-previews/20-paused-review.png | ca65c15e8f91fae6985fa5cd2640d46f1f78b7b5 | 117278 | U |  |
| docs/overhaul/figma-previews/21-concept-graph.png | a2918449013ed721775477c0c8ee8a968c935df3 | 91725 | U |  |
| docs/overhaul/figma-previews/22-narrow-review.png | d2e931aeb9171de875aed6c1aae7a090b7817a51 | 50162 | U |  |
| docs/overhaul/work-packages/FC-B01-RESUME-FC02.md | b23bfe76fc7c912720f8b90ba106744569ba7090 | 10207 | U |  |
| docs/overhaul/work-packages/FC-B02-GUARDED-GENERATIVE-AI.md | f3a4dd6d2d82440e009b93e543116997d248bf1b | 10584 | U |  |
| docs/overhaul/work-packages/FC-B03-BROWSER-MODEL-INSTALLATION.md | 001faecac46747120c909375604a04e1ba8a3abd | 11009 | U |  |
| docs/overhaul/work-packages/FC-B04-LOCAL-MODEL-DIRECTORY.md | 204641dfa7b34c8ec4d1ddc014ff2f52b8d66e7c | 13762 | U |  |
| docs/overhaul/work-packages/FC-B05-LOCAL-EMBEDDING-INFERENCE.md | 7b5853b3ac29f6a24d27c57348ab5f3ed6410a6f | 14889 | U |  |
| docs/overhaul/work-packages/FC-B05R-NATIVE-RUNTIME-QUALIFICATION.md | aedbf7f377f3d644e4a78a7bb31326aee86fa90a | 11514 | U |  |
| docs/overhaul/work-packages/FC-B06A-SEMANTIC-CONTRACT-AND-RETRIEVAL.md | 273153e2e8b976a18f5986e103579c548410829a | 13092 | U |  |
| docs/overhaul/work-packages/FC-B06B-INCREMENTAL-SEMANTIC-INDEX.md | 076fd68cc42ec40d8ca42b739cd25e8d47ee1e73 | 16262 | U |  |
| docs/overhaul/work-packages/FC-B07-GLOBAL-SEARCH.md | 07e5afac7907e75a89ecb5c6326bab74cc9de7d2 | 13073 | U |  |
| docs/overhaul/work-packages/FC-B08A-TERMINOLOGY-WORKFLOW-INTEGRATION.md | 4f987ca104540f5015a4fed80734e6acb040aa98 | 18620 | U |  |
| docs/overhaul/work-packages/FC-B08B-PHRASEBANK-AND-ACADEMIC-STUDIO-INTEGRATION.md | c137b9f29af33b9bdfe97f598ab04023b6a1f8ad | 20230 | U |  |
| docs/overhaul/work-packages/FC-B09-REMAINING-DATA-OPERATIONS.md | 23bc8a783bd36dedb062abd89732f80f574bf37e | 18600 | U |  |
| docs/overhaul/work-packages/FC-B10-INTEGRATED-VERIFICATION-AND-CLOSURE.md | 88c918232a640b6115ed7f07db8457c7e5c560c5 | 21776 | U |  |
| docs/overhaul/work-packages/OP01a-SHELL-FOUNDATION.md | 6c2df52de49fba06bd2b15577684e41cd6717db0 | 4073 | U |  |
| docs/product-design/tf-ai-01/AI-STUDIO-GEMINI-CALLER-AUTH-EN-TR.md | fc3a19c03c2e350a851833d1d3c2a2a71b63fe4f | 3222 | U |  |
| docs/product-design/tf-ai-01/DELIVERY-REGISTER.md | 6a6a46f40c54ccbadd804e7390c804334ad85fde | 10176 | U |  |
| docs/product-design/tf-ai-01/G01-SHARED-REVIEW-DISCOVER.md | a3507e2e8abef9995184945e3dfc7cb6b56d9610 | 5538 | U |  |
| docs/product-design/tf-ai-01/G02-PERSISTENCE-CONTRACT-DESIGN.md | ed7b8f245f377f7b1d1fab7805d3f61f073462ef | 5748 | S | 14–37: persistence and decision memory |
| docs/product-design/tf-ai-01/G02-SAVED-LEXICON-INBOX.md | 9c4770bb595493705c448e7e4785dd31648a54ee | 5324 | U |  |
| docs/product-design/tf-ai-01/G03-INTEGRATED-REVIEW-QUALIFICATION.md | 857443ec511a972eaac4440bfdc24421f242db73 | 3036 | U |  |
| docs/product-design/tf-ai-01/G04-STAGING-COLLECTIONS-RECONCILIATION.md | 646ed02dd771ada605b1fe0f5aadd178300311b7 | 4131 | U |  |
| docs/product-design/tf-ai-01/G04-STAGING-STORAGE-CONTRACT.md | 6db714599d564b0d091684d40cc7603b74930f94 | 5434 | S | 8–52: isolation, quotas, mode, CAS |
| docs/product-design/tf-ai-01/G05-STAGING-REVIEW-PROMOTION.md | 3272fc21618c2ec344c4790b563359bc9c0c1e55 | 3537 | S | 2–6: selective exact promotion contract |
| docs/product-design/tf-ai-01/GOOGLE-AI-STUDIO-G01-EXECUTION.md | 7cc6f64f4b6a4feeabcb2101d72b105e90b0a3e1 | 13196 | U |  |
| docs/product-design/tf-ai-01/GOOGLE-AI-STUDIO-ROADMAP.md | d2e92564bb2b896713dcf565266cde1a10befa3d | 4766 | U |  |
| docs/product-design/tf-ai-01/OWNER-REQUIREMENTS.md | 59a9ece2d2b290ee12be39faef0cf277b7843ee2 | 26328 | S | 9–39,45–52: all AI/ST requirements and semantics |
| docs/product-design/tf-ai-01/P0-CODEX-PROVIDER-CONNECTIVITY.md | d7c35da53a0a72c950412385c6327035c9a1991f | 26529 | U |  |
| docs/product-design/tf-ai-01/P0-PARTIAL-HANDOFF-2026-12-08.md | 555e29b2fb1f91db888da5a7c7823f3eeeb93a5d | 6652 | S | historical cap, timeout and evidence |
| docs/product-design/tf-ai-01/PROVIDER-INTEGRATION-CONTRACT.md | b83185851413a7ddb695f517bc23c36900933e0d | 6046 | S | 1–42: provider and session boundary |
| docs/product-design/ux-rethink-2026-12-04/unified/OWNER-USABILITY-01.md | 6ccf82da0051a84ec6349122f63320fd38a1001c | 17610 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-CH-01-CODESCENE-REVIEW.md | a18dc18d90a760d79b046314b8783ab18fc84860 | 6824 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-CH-02-LIBRARY-DISCOVER.md | e8b5d9fb9c09e9bfe62f69e0cd768b0c1604d9b1 | 3452 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B01-RECEIPT.md | e8ac39c4393b96222b13ab3a6bbcfc519a6cf10b | 6821 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B02-RECEIPT.md | 249cea027f3f9b5f737e4c274a8bb8644594564f | 8903 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B03-RECEIPT.md | ab0edacd21273281e5df530e08592970eef5bd6c | 8388 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B04-RECEIPT.md | 4bf309b5947c63162ab69a8f8ac44a1b980fac7a | 8786 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B05-RECEIPT.md | d8f1bc075681b4de080f0f81f1994990f1048911 | 8163 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B06A-RECEIPT.md | 5ef5ddf4b0d160c765c2157b3573e98f4632f8cb | 9790 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B06B-INTEGRATED-LOCALIZATION-AUDIT.md | f9fe38cd783668fec0af9e9e08b0dfdc339b409e | 12012 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B06B-PROGRESS.md | dbef668eb9b7a9c35a7b44d25a0b44ca81d13cdb | 56990 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B06B-RESIDUAL-INVENTORY.md | e85b28664db722923dc8cbf058d9cf057aa03a03 | 16549 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B06B-SOURCE-CLOSURE-RECEIPT.md | 222dc620bfcb5590ef912a55fd544cbd63f26225 | 15223 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B06B-SOURCE-CLOSURE-REVIEW.md | 35e0c43df22d8957ad81d77d35f6367fd8585fd1 | 11308 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B07-CLOSURE-AND-OWNER-ACCEPTANCE.md | 80cfd221bcc7f0d9d5987145501ad79a5b1d6750 | 11565 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B07-INTEGRATED-EVIDENCE.md | 82ef85bf0b930fc67dae25c69ffc9e5fc9733aa0 | 17285 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-B07-NATIVE-QUALIFICATION.md | c95964e101fe7a4a64b2ef6cb2e8bcf8543eb278 | 18039 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-IMPLEMENTATION-PLAN.md | 6e22cc8323a90e5d3c6cb46ed0989ca68a7ddd89 | 29861 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/TF-OU-01-UX-ANALYSIS.md | 666b6947ac4a01c264d04783b292c14d0d00d669 | 21027 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/UXP-00-EXECUTION-LEDGER.md | 9e1ad84cd55b5e19625945b72db3635972e8048a | 5540 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/UXP-00-RECEIPT.md | d756075218c2ad5e6a51635157eddf0cd7541292 | 1338 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/UXP-01-SHELL-PLAN.md | b73c64ea5657fd1039f903fb48517fc0e52f5798 | 8284 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/UXP-02-SETTINGS-PLAN.md | 67f9b633aa4205ad95535cb8df09dc008b533adc | 2781 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/UXP-03-07-INTEGRATED-DELIVERY.md | 202e53e7c7c858bacd17c5276204358ca189b23f | 6512 | U |  |
| docs/product-design/ux-rethink-2026-12-04/unified/UXP-03-SEARCH-LEXICON-PLAN.md | 63dcdbf69b38646e74b08e7b4707aadc2c9e8b67 | 3050 | U |  |
| docs/product-refinement/PR01-DISCOVER-REVIEW-GROUPS.md | af8d164e3a9d3878069bc170b8f06c84756067bd | 5411 | U |  |
| docs/product-refinement/PR02-STABLE-REVIEW-POSITION.md | 2ae7ce59616ecab97372b111fe0e3376819a2c46 | 5538 | U |  |
| docs/product-refinement/PR03-PR13-IMPLEMENTATION-ONLY.md | 4c11bddd189c9d345432e9f7f9056fb541b6136a | 13090 | U |  |
| docs/product-refinement/ROADMAP.md | 7320347036221f792b605e022df97d3a1c5d12b7 | 8468 | U |  |
| docs/product-research/01-independent-discovery/01-current-product-and-codebase-map.md | c11c9aeb9ba4f2d56c0615aa9431391d030e5b08 | 38287 | U |  |
| docs/product-research/01-independent-discovery/02-functional-engineering-and-integrity-findings.md | cbba1542b28d25e1519b5577fc69448016d67f67 | 52489 | S | historical F-01–15 crosswalk |
| docs/product-research/01-independent-discovery/03-user-journeys-and-ux-research.md | e9c26fe6dfd1fbfbf1e0bcf109735b5565920496 | 20561 | U |  |
| docs/product-research/01-independent-discovery/04-scientific-language-and-intelligence-research.md | 098549449570e0ecceea9f78d84a9698e91c05a7 | 24240 | U |  |
| docs/product-research/01-independent-discovery/05-independent-product-ideas-and-alternatives.md | 653825207c01a53360329ff0af26a3fcc526c460 | 17140 | S | historical IDEA/REJ overlap; bounded review |
| docs/product-research/01-independent-discovery/06-prioritized-recommendation-catalogue-and-roadmap.md | 79fc4ec78dafd21df2fb0488faffe58c14e94a3c | 27351 | S | historical REC-01–16 crosswalk |
| docs/product-research/01-independent-discovery/07-six-cycle-refinement-and-final-critical-review.md | beea11e2030915d87ab2005574697ce8295bc1b3 | 17565 | U |  |
| docs/product-research/01-independent-discovery/README.md | 8e185a6b56c9f05766fca84715f2d6563734fede | 12231 | U |  |
| docs/product-research/01-independent-discovery/RESEARCH-ASSIGNMENT.md | 08384058cd7424157a2a37b3d5cfad74e004b3b0 | 25918 | U |  |
| docs/product-research/02-post-tf-ai-01-deep-review/ARCHITECT-RESEARCH-DESIGN.md | 38004999429530c6d58b0326f6a81983e44bff5a | 9000 | H |  |
| docs/product-research/02-post-tf-ai-01-deep-review/RESEARCH-ASSIGNMENT.md | 6a5d5771013be4c55a84620da76c8b30b952bd30 | 37866 | S | research scope and constraints |
| docs/qualification/APP-STARTER-QUALIFICATION.md | 69161179ba8b33720de2cc7d507781706b69309c | 7180 | U |  |
| docs/qualification/G2-ACCEPTANCE.md | a440fd69ea43423241baf762e72d688518675d95 | 6619 | U |  |
| docs/qualification/G2-qualification-historical-blocked.md | 2f809f49fc841f20b79a14fae21a430db2786e1e | 13054 | U |  |
| docs/qualification/S0-VERIFICATION.md | 023b3422e56370558d4549f89adb757fc0db1641 | 12581 | U |  |
| docs/qualification/S0-package-lock.json | b272ff97ad16d1e3bc929c4f146bbcc70083d0e1 | 49833 | U |  |
| docs/qualification/WP02-DOCX-CANDIDATE.md | e9123ab3122cd02cf02ee50a23f126384a0d7794 | 7574 | U |  |
| docs/specifications/S1-IMPLEMENTATION-CONTRACTS-v0.1.md | a9d3a44df8f8bf0363385b57d3305b58c0712544 | 12504 | U |  |
| docs/superpowers/plans/2026-11-26-s1a-foundation-library.md | 171c730dcf3f77ee6467e0bd39d9dab7927daaf0 | 11894 | U |  |
| docs/superpowers/plans/2026-11-26-s1b-extraction-review.md | da7105a2b0b628a683ca1112b80107089e8bb5ca | 11988 | U |  |
| docs/superpowers/plans/2026-11-26-s1c-export-recovery.md | d5a0db6f536f2097bc51bedf0965ae6e66d237f8 | 11781 | U |  |
| docs/superpowers/plans/2026-12-01-termforge-evolution-block01.md | 7c29e08d3ae2c4fd923468892b1e2b64c90e56f7 | 19586 | U |  |
| docs/superpowers/plans/2026-12-01-termforge-evolution-block02.md | 658da3884ad5b4d8f3f54ecc9af5b2fc6cde6451 | 18156 | U |  |
| docs/superpowers/plans/README.md | 8c189ce8c3459576ec8a36bb0819d55c34403866 | 1518 | U |  |
| docs/superpowers/specs/2026-11-27-wp02-scientific-intelligence-design.md | b56785d7b70fbe3f6da32c8a4b01757293e1a022 | 4521 | U |  |
| docs/superpowers/specs/2026-11-27-wp03-data-operations-design.md | 811c1f3a365c7614b6b9bdf6b7fdb025282ae826 | 10765 | U |  |
| docs/superpowers/specs/2026-11-27-wp04-source-enrichment-ai-design.md | 92c5d3cd3f6acf5c82b719dc468304b8f531ff6e | 10978 | U |  |
| docs/superpowers/specs/2026-12-01-final-integrated-review-design.md | f50b6de674a647e12f851ba8831c29004e53ae90 | 3816 | U |  |
| docs/superpowers/specs/2026-12-01-termforge-evolution-block01-design.md | 9bf94ef4b6e760b9d4e56c00069b21007d10b539 | 11607 | U |  |
| docs/superpowers/specs/2026-12-01-termforge-evolution-block02-design.md | 08152f5bf75e951e3945b0bfd42a6e0aecd46efa | 16685 | U |  |
| docs/superpowers/specs/2026-12-01-wp05-phrasebank-editorial-design.md | 61f5afd2efa3f491fb38b84d7552faad4e8e1e21 | 7374 | U |  |
| docs/superpowers/specs/2026-12-01-wp06-scientific-writing-qa-design.md | 9ab85707560b08f8d9db47c8a892c213091ed936 | 7369 | U |  |
| docs/superpowers/specs/2026-12-01-wp07-turkish-advanced-features-design.md | 0e7f812cdb7ff4e918db5fc88975d0b61b9f6e19 | 8139 | U |  |
| metadata.json | b5686aba45853caf102233f9f76e4f50f1b48f7c | 233 | U |  |
| next-env.d.ts | a419cbe4e3a5e8d4b481b851dbf4ac767de069e6 | 296 | U |  |
| next.config.ts | 2a8e484e965b30ce2f7f0060f17df0f87fc912f8 | 386 | U |  |
| package-lock.json | dde2b42d097a58d7ba50492ed96fbb8cce35b4b2 | 98629 | U |  |
| package.json | a7f58271bd170dfe83d45d2e059a938cd9064cfc | 1073 | S | dependency and scripts overview |
| playwright.config.ts | be850beceadc5b80242b394f6632e7f708f2a77c | 455 | U |  |
| playwright.qualification.config.ts | ce7c4f091d57b431cc6b146a558194216888c8a5 | 514 | U |  |
| scripts/dependency-gate.test.mjs | a62671c18950d86d9896721c408464b8612e740d | 2384 | U |  |
| scripts/dev.mjs | 0a30c16675f9df8029366fb3e9cb80e7583d35ea | 2232 | U |  |
| scripts/local-model-dev.mjs | 56a9d533df633908542b42b00c25114ff34f58b8 | 5909 | U |  |
| src/adapters/documents/markdown.ts | 12ec51de5622a24d542d729a32d377c1f5d7b013 | 18739 | S | 10–12,47–51,125–185: academic markup |
| src/adapters/matching/registered-matcher.ts | 6c183184acf4bdea875d4522e6bc3b21eaa360be | 11749 | U |  |
| src/adapters/nlp/extraction.worker.ts | 6bea2563a638cc54f48618b7f1ad8a1bb0188c23 | 723 | U |  |
| src/adapters/nlp/wink-core.ts | ee0d37255c88ded9a4ff38377ddb9e36326350ee | 7000 | U |  |
| src/adapters/nlp/wink-engine.ts | e0d791675e99855600a3127ac38062671ba9ccba | 10289 | U |  |
| src/adapters/sources/synthetic-source-adapter.ts | cc9d4b6604084efad733df13c0a6ed81deee28f2 | 14232 | U |  |
| src/adapters/storage/derived-semantic-index.ts | 776bb739156b29465ab4dd9f9150694397d7cf12 | 34932 | U |  |
| src/adapters/storage/dexie-library.ts | acbc0f9d15bed8984668d25c8705d03bb6bbb2bf | 45340 | S | 245–318,919–927,1099–1128: Phrasebank table CAS, restore/reset; ordinary commit not fully traced |
| src/adapters/storage/review-inbox-store.ts | f86ad2130fadf1dfd10eee28c5885ed6757c107f | 60914 | S | 237–288,595–704,1119–1122,1341–1349: sanitization/schema/transaction |
| src/adapters/storage/staging-collections-store.ts | a38b2cd5bd6bae70da4b6da46ef4c8c63da5d5dc | 97622 | S | 606,993,1261,1292,1334,1376,1542–1554,1631–1833,1850–1979,2184–2229: validators/schema, read, transitions/CAS |
| src/adapters/storage/v1-migration-storage.ts | 14f3f9a150ec8adc56576e76e3971629c1151a9a | 10529 | U |  |
| src/app/api/ai-auth/chatgpt/disconnect/route.ts | 9b20c3a85fa853a4497d16198df733e788dff07e | 1284 | U |  |
| src/app/api/ai-auth/chatgpt/models/route.ts | a1df3e122998aca33617ab584fe3b378e9ae45aa | 1354 | U |  |
| src/app/api/ai-auth/chatgpt/registrations/route.ts | 44a73c83570f9482e9b12dadc4bcc0afd0bc1b3d | 3191 | U |  |
| src/app/api/ai-auth/chatgpt/start/route.ts | 02ad9555b9f2780309fe31132281062915e1862e | 4345 | S | 25–35,53–77: local eligibility and pending authorization |
| src/app/api/ai-auth/chatgpt/status/route.ts | 80b60b9c1ac7c8215f73b2c773640483b818a269 | 4545 | U |  |
| src/app/api/ai-auth/chatgpt/test/route.ts | 5586f0804faf2489e695d5e21cae70bcdb50bfa3 | 3412 | U |  |
| src/app/api/ai-review/chatgpt/route.ts | f3ff4f049f1624034b23eaf7f855805e9ade3a07 | 13942 | S | 24–70,227–229,295–302: mode, identity, dispatch |
| src/app/api/ai-review/claude/route.ts | c9cd03a6044e692e6b8ee61fa90a648739631acf | 6427 | U |  |
| src/app/api/ai-review/gemini/route.ts | dc0bb380ea7be445ed071c5f459257410aeaebdf | 7130 | S | 135–140: timeout/abort |
| src/app/api/ai-review/status/route.ts | 27d33923f548d03c4ff2d5ae2d46b16bc122daa8 | 7915 | U |  |
| src/app/api/embeddings/gemini/route.ts | 8fc99d214f3f56298bd8a870943d0c6b99ae8647 | 2325 | U |  |
| src/app/api/local-model/asset/route.ts | 98ac02b6354d91c6ca0bddb657a368508b5af6e8 | 1972 | U |  |
| src/app/api/local-model/manage/route.ts | 2fc791565720d56c0449c01c7a6bcb7478d6f858 | 4441 | U |  |
| src/app/api/local-model/ort-runtime/[file]/route.ts | 694cca3cab4ad2750d83ee5b0e6c5d96c05445fb | 4248 | U |  |
| src/app/api/local-model/status/route.ts | b4d100c57a7bf053e97ca8a77bb5e163be9b38c3 | 1990 | U |  |
| src/app/api/writing-qa/advisory/route.ts | 1c17bb9940bb6cabd731c0fc650b52d9cb082c20 | 11438 | U |  |
| src/app/auth/callback/route.ts | 61a6b5d3d64e56b99b39f0fb7481246fc97f4672 | 1910 | U |  |
| src/app/enrichment/page.tsx | 9563271796a5263ec1b94d78d917cbb82504b31c | 161 | S | route entry |
| src/app/error.tsx | 395618665332ffbf523d2f5c584ec6874e0712d0 | 968 | U |  |
| src/app/exchange/page.tsx | 3957c903c3fb452bb116db8f6b1db9a0a44d7622 | 145 | S | route entry |
| src/app/extraction/page.tsx | 7040cd8ad3953d33cf8f9c9c705b134bcc1e1946 | 161 | S | route entry |
| src/app/globals.css | 82d16c0c030dd886debbed501592662929de6dd3 | 42084 | U |  |
| src/app/layout.tsx | 8ff71753e4e252b066bb75fca0adca288bf396a4 | 1665 | S | 17–36: provider composition |
| src/app/library/page.tsx | 1be5da880f43b60cf3b9316e166d81c828419968 | 146 | S | route entry |
| src/app/page.tsx | 59fb24ec54a593336a8e4adf6c36e1896242d675 | 4875 | S | 36–107: task hubs and navigation |
| src/app/phrasebank/page.tsx | 8578c7574dec47cf67b168e8afba5f4b1a6f93f8 | 161 | U |  |
| src/app/settings/page.tsx | f4de4a40d918bfa4be64015e2c139c17bd142d27 | 342 | U |  |
| src/app/turkish/page.tsx | 515ec7f9cb9c9d87037fc6221ec696c8c3739379 | 146 | U |  |
| src/app/writing-qa/page.tsx | 4362626dccda978caafc77e6c9823f416aba6b6f | 454 | S | route entry |
| src/application/ai-providers.ts | 3cdefb15535cb07e4fe88b5adc7e2bb2ab6d5475 | 7113 | U |  |
| src/application/ai-review-consent.ts | 13aad0f1a2b8710a5e01f2dab5b5e2045bea3ecb | 6222 | S | 89–102,137–149: bound key/digest |
| src/application/bilingual-alignment.ts | f61d826b490454668615e5b9bb79f7f59b3902a8 | 21610 | S | 95–116,141–184,320,406,591: segments, review and suggestions |
| src/application/candidate-quality.ts | 2513093f207269157e96064963cd0af972d817c1 | 33113 | U |  |
| src/application/concept-graph.ts | ae73cc0de915874d176b04a6a76875fceaed7d3b | 10257 | U |  |
| src/application/curation-cart.ts | bb2d41b21639d3a903c68a7a517b8d5a12a4a0c2 | 36748 | U |  |
| src/application/delimited-file.ts | f14de34e09290a96ba2b11d0612d7ceba3a3e321 | 3549 | U |  |
| src/application/dictionary-lookup.ts | 7eaa7577ed10e95c83300ff705977e096e320eb3 | 5002 | U |  |
| src/application/dictionary-pack-file.ts | 1a8de80731181ce0cdc714afbf7d9093b7d7ff00 | 1461 | U |  |
| src/application/discover-ai-review.ts | e741a1d5d3c3484380c52b3d892a2318ef5a5b36 | 73568 | S | 62–86,676–693,976–1024,1590–1624: cap, protected grounding, planner |
| src/application/document-input.ts | aa01cf78c14a537f87072fbf1cc9beae0a0ddce8 | 6769 | U |  |
| src/application/document-session-context.ts | 6685dc1b769a76bfb4c2da4a6b1109c81b812c73 | 4262 | U |  |
| src/application/editorial-profiles.ts | 76bf877f727d3fee8214b3133c7b1a083fae1a17 | 11832 | U |  |
| src/application/english-advisory-morphology.ts | 62e3b1cc88d064f8fcf744ecd13af54ce0e2aeb3 | 16926 | U |  |
| src/application/enrichment-planner.ts | 8a310fcc5d48065622f73fa2acff55556b724c2a | 13045 | U |  |
| src/application/enrichment-tasks.ts | 6c0e95d4fcb3f61c4a248da02cd22b212f025b1b | 10349 | S | 140–158: pure shared symbols |
| src/application/evaluation.ts | 70d792f0f7e3eff4d1a2089008db7cb3984e50e0 | 12111 | U |  |
| src/application/exchange.ts | b9bd617cdc6d605926072583467df5d1480b99f0 | 8602 | U |  |
| src/application/extraction-chunked.ts | a35abffa505f3186c005dc7f0e71ecbc4f7984a7 | 25998 | S | 223–235,310–350,424–472,554–585: block overlap and spans |
| src/application/extraction.ts | 3cc6206f2aae797917d85b09a8120bac7b0d11c9 | 15687 | U |  |
| src/application/hybrid-retrieval.ts | dd22a9e7c60582b97335580998f105a235937efe | 52371 | S | 407–418,439–493,840–865: projection and match tiers |
| src/application/import-planner.ts | 1321c26f05ed3957e70f6922142d84dabbd419b1 | 17769 | U |  |
| src/application/library-lookup.ts | 8afd5f198fbb48dea4335b741d07aebd02ffd22d | 4592 | U |  |
| src/application/library.ts | a4ecd518e4e2e2d229b36fa362e53200e33406bb | 9314 | U |  |
| src/application/phrasebank-discovery.ts | 7e8ab53261af73e2c8a8a6c9a5c1ac632a74cb1e | 41151 | S | 77–145,1050–1100: advisory fold, token candidates |
| src/application/phrasebank-export.ts | c58c93b2c2db34c20ba5c7998f40bffa8f322828 | 6916 | U |  |
| src/application/phrasebank-session.ts | ad34c6c7aa5333dbe70cd52a11c61efda5034951 | 24108 | S | 53–183,608–676: operations and digest approval |
| src/application/quality-inspector.ts | 5c10434b1189f0e111e62446bb729b0ceabe371d | 10689 | S | 242–260,266–295: comparator and pure shared symbols |
| src/application/ranking.ts | 3affaa66233e5c212b814a4acd72923e97cc1e7b | 23676 | U |  |
| src/application/review-groups.ts | d3d426bbbda1b5e079e50bb229f5e5ee0fe6cd36 | 17411 | U |  |
| src/application/review-inbox.ts | 8b679e890133a08ac611471068fabf2de4a01a1d | 43039 | U |  |
| src/application/review-response.ts | b6e9e3f1ce2182dceb586e1000daea73a6b8b9f8 | 16417 | U |  |
| src/application/saved-lexicon-review.ts | 100778e04353f169076a2cc7f29d55726bf7b001 | 45919 | S | 336–344,419–448,969–1045: coverage and grounding |
| src/application/scientific-candidates.ts | 5333a194b4b9024bc67742cc651b18fce3298cb3 | 19983 | S | 87–89,201–239,384–450: heuristic candidates/evidence |
| src/application/semantic-similarity.ts | f7f4e944ed1bb43bd30326c7d77a6247a85eac4a | 31513 | U |  |
| src/application/shared-terminology-review.ts | 11869f40738145f18c9d3066e743b918e6bc02b6 | 88073 | S | 76–207,859–930,2259–2407: notation, coverage, rebase |
| src/application/staging-ai-review.ts | bdd4b6bd308caa8b5215de31060cb58028dc4e68 | 51500 | S | 159–190,339–356,887–930,1000–1035: coverage, grounding, suitability |
| src/application/staging-promotion.ts | fa2fd9117e378bb454917a116bd3a670f350ffa1 | 57672 | S | 456–475,589–660,790–850,970–1062,1130–1290,1310–1446,1487–1596: provenance, field operations, plan, recovery, execute |
| src/application/staging-reconciliation.ts | 1402432d2babecf5d3ad291ceb871a6039d22875 | 63312 | S | 199–301,598–752,754–1089,1279,1453: index, classification, projection |
| src/application/turkish-discovery.ts | 471611dbd4403d0e2cfea7280e412c86aba302be | 13297 | U |  |
| src/application/turkish-engine.ts | d0de0204d293524df252b676ae3a6abac53c2808 | 14355 | U |  |
| src/application/turkish-export.ts | 321d74579e9c29ee1ab3d7ea1140bd1f1b9dea5c | 8777 | U |  |
| src/application/turkish-morphology.ts | 90c2e2d3ae040c04217647fd8fc7ceadb5bb1fac | 44084 | S | 815,869–873,1003,1075–1102,1330–1334: selection and read-only morphology |
| src/application/turkish-tokenizer.ts | 93ddbf8b9a0b3279cff69f0db528f012392cadaf | 13984 | S | 46–55,84,105,238: casing and tokenization |
| src/application/workspace-bundle.ts | 8931509204b59a6244b14ca828acfd84c249b858 | 18795 | U |  |
| src/application/writing-qa-bilingual.ts | 75122f576f1a0748480791bfbc1b4d12832597ec | 46479 | S | 266–268,484–542,709–713,760–764: opt-in morphology and cannot assess |
| src/application/writing-qa-context-retrieval.ts | bdb2442bcb600fc371d7fa0e255b8a55f4b434b1 | 18783 | S | 77,109,259: freshness and focused retrieval |
| src/application/writing-qa-editorial.ts | 9494c0cd532b9fabb11c3221973f5489b2d59da0 | 26037 | S | 60–71,348–351,485–493: folding and section handling |
| src/application/writing-qa-engine.ts | 3a831efa8784964393383ce103324faf12d07a1a | 21110 | S | 36–54,148–163,256–258,336–380,403–414: checks and advisory |
| src/application/writing-qa-export.ts | 13b2d9e2f18fe33bb18288e8fd10b78abc8faf4d | 10541 | U |  |
| src/application/writing-qa-grouping.ts | f5d3e3f235ad7ff5785be0e8a38096aa9a85034b | 2832 | U |  |
| src/application/writing-qa-terminology.ts | e1721992fca913ce1ee5fd3159fdfb23eada1649 | 35457 | S | 84–152,228–235,736–738: bounded scope, guard, abbreviation |
| src/components/AiConnectionSettingsPanel.tsx | 1e2f8f7b4b7f58c36421cff1d88ec667a4126a3a | 7686 | U |  |
| src/components/AppHeader.tsx | 1478ab23218bf5125e4950a2ce913ea90cfd6414 | 7131 | S | 17–19,43–59,88–110,125–150: navigation, keyboard, locale |
| src/components/ChangeApprovalDialog.tsx | 5cc9a3027b893de0f77a8734ab7a65ce18fb9ea6 | 8789 | U |  |
| src/components/ContextualHelp.tsx | 693d0d5715467340009d04c00df8ebecfcdbe6be | 2627 | U |  |
| src/components/LocalChatgptConnectionCard.tsx | a14a997d446213896839ffda00fe5407816e47a9 | 13900 | U |  |
| src/components/LocalModelInstallCard.tsx | a00f48c5bd39d97ac92d20bc796fa0e74aeb6cdc | 20093 | U |  |
| src/domain/backup.ts | a99e06446d4c3ae14edc0f987b72996ba4ac92ff | 8963 | U |  |
| src/domain/block01-synthetic-challenge-fixtures.ts | 577cc830d84a2be7d8ba7f2d86148025348149f3 | 28410 | U |  |
| src/domain/block02-legacy-v1-fixtures.ts | 674df1f3142af807a80c1b2cb6b1d085ceb090c9 | 9486 | U |  |
| src/domain/candidate-evidence.ts | 18cb8462009d8a1a5c3b3de7118bf63ce7ab2545 | 1440 | U |  |
| src/domain/changes-core-handlers.ts | cefe18a3f6cb23c0f3fd5db73b2b1bfbea093674 | 15308 | U |  |
| src/domain/changes-evaluation-context.ts | 4672bfda02fc9c7aae7a949568e4ab3600ec536b | 11994 | U |  |
| src/domain/changes-knowledge-handlers.ts | d3f6d8b21eeb5fc96a19261f09929e0c5477ad62 | 13435 | U |  |
| src/domain/changes-lifecycle-handlers.ts | b11b183c4f4d3f23cf4038ef72bbb1a5e3434bcf | 19070 | U |  |
| src/domain/changes-preview.ts | 7e5967110a191cc82c17db53cf2d4fd9bd32f165 | 6015 | U |  |
| src/domain/changes.ts | 3e260bb937789bd0c5b08f38b19e61a51a58abfc | 21581 | U |  |
| src/domain/delimited-intake.ts | 5fb4497d0f2fb931bf03e20e268eae105bf6f735 | 20791 | U |  |
| src/domain/dictionary-pack.ts | d626b492ea861cdbf962820effce61e3374d414b | 3218 | U |  |
| src/domain/discover-ai-review.ts | 9580bfb48a62a34b44dd2be7293dd53b0ec96a88 | 4827 | U |  |
| src/domain/document-input.ts | c89b7469082a5002441cc3a3b75017ce2e314b16 | 13819 | U |  |
| src/domain/duplicate-policy.ts | bc06be8eacb94081c999fe88725e435f8a517d9c | 37829 | U |  |
| src/domain/evaluation.ts | 52c69e846ab4039368562cc782f67a5d879c274d | 2314 | U |  |
| src/domain/extraction.ts | ba84a52a8d40817d98e5e535584e4c207c489035 | 5479 | U |  |
| src/domain/general-delimited-intake.ts | 49f437ef90ae11cebe18671877a289ea4a3e8c65 | 22638 | U |  |
| src/domain/local-model-manifest.ts | 511f032e545c9b538b0d712439e3100ca7a1f5b1 | 20689 | U |  |
| src/domain/migration.ts | 67bf790ede2bcd6c22e8d4aed64b78b0b9c9dd2c | 6333 | U |  |
| src/domain/phrasebank-persistence.ts | 6eb73d908d4c1fbfedf7bd964c05fa34741cd71d | 2287 | U |  |
| src/domain/phrasebank-portable.ts | 5b484644ab6ab8ef44ed8459c1bf7634d4f93a67 | 10901 | U |  |
| src/domain/phrasebank.ts | 55135a7d9100be3854cd268f16fe80c150eb051c | 12586 | U |  |
| src/domain/processing-limits.ts | ab633fa73d5b0165f33b4b5a6d71250f9fd2dc6e | 5856 | U |  |
| src/domain/ranking.ts | 82a978e211bf74cc6c9479531a4a6df873f981a9 | 908 | U |  |
| src/domain/repository.ts | 7d97f034a4a505a3eb95ee6413cb267163d696e0 | 1748 | U |  |
| src/domain/review-comparison.ts | dff8e6230eb294dcce8fab33c133a0228ddcd853 | 12392 | U |  |
| src/domain/review-exchange.ts | bc1213bdb1c958c4f5bd6f71cff7d83f94f9d57d | 13735 | U |  |
| src/domain/review-guard.ts | b6814ce6e4cdfde6efe154a8fb1641f061cb2712 | 12987 | U |  |
| src/domain/review-inbox-persistence.ts | be0f8300b3678fc89c28fdbd19afa418425eeb03 | 7303 | U |  |
| src/domain/schema-v1.ts | 0d8508896d51c68d654ea430c12088815459e415 | 18783 | U |  |
| src/domain/schema.ts | 3fde5b7a33354a7eeacc9d535f15e8606eb5dc40 | 36346 | S | 463–469,500–510,813–829: canonical batch and audit schema |
| src/domain/semantic-embeddings.ts | a392e65c7b2aedb7b40ad46bf6fd4759842edbae | 45362 | U |  |
| src/domain/shared-terminology-review.ts | 4572a8b813116a3a816a32d8956ce5022e7e171a | 6229 | U |  |
| src/domain/source-registry.ts | f9a4914f1cf46db16aeb373bbb0b026a5578de60 | 6942 | U |  |
| src/domain/staging-collections.ts | b79a93d0cc44983b9c93ca0deaa73db8be3a586d | 45941 | S | 39–57,511–539,958–962,1250–1289: bounds, digest, row identity, receipt |
| src/domain/staging-mapping.ts | 893d0e42867c8d57cf1aee4f2a5313e84ce22151 | 15914 | U |  |
| src/domain/staging-review.ts | 05c05142ccdfc1523a0275b931f406e3c80a1677 | 19017 | U |  |
| src/domain/synthetic-dictionary-manifest.ts | 71b0cef61a326f78a30bb6163a393b53aa89c496 | 7028 | U |  |
| src/domain/synthetic-phrasebank-sample.ts | ba17c6e037928288cad2d2eacff52dbf472bce6b | 17243 | U |  |
| src/domain/synthetic-turkish-fixtures.ts | 84b04bb2cc9d38c696692e67a85dd858df798f59 | 8046 | U |  |
| src/domain/synthetic-writing-qa-fixtures.ts | 5a8ae5c38bb0a2520b30e2c5bad9e57cd3b7ec37 | 11117 | U |  |
| src/domain/turkish-analysis.ts | 0b208e892d81c8cf052dadefb9de5f2dea7cc8eb | 16527 | U |  |
| src/domain/writing-qa-advisory.ts | 915e479cd627213f70715873ba80acba87c71731 | 26649 | U |  |
| src/domain/writing-qa.ts | 9dd879a263a0e1a6a0701af8e0aca2e91e1b67ae | 17468 | U |  |
| src/features/ai-session/AiSessionProvider.tsx | 251354d76df2944b47cd4e9155715673a39c3aa0 | 4708 | S | 59–104: separate status requests and stale guard |
| src/features/ai-session/ai-session-store.ts | cb4b633c3f031eb40195fb153ceee333583c4f43 | 7245 | U |  |
| src/features/document-context/DocumentContextProvider.tsx | fe174d8bc044ac92e1253cf4a72947363a7d835f | 6208 | S | 48–153: RAM session, selection, profile/run identity |
| src/features/enrichment/EnrichmentWorkspace.tsx | 985813ddec7102b0cd57ba680ee91f0f7f9d9ffe | 66423 | S | 61–78: workspace snapshot/synthetic mode |
| src/features/enrichment/enrichment-controller.ts | 72916e22706031de9cc9f7d3de741133cd01e42d | 37730 | U |  |
| src/features/exchange/BackupPanel.tsx | 811fbf6f3c054e974b0d2018b3a8f10be6830c0a | 34842 | S | 108–109,270–288,336–374: guarded replace and proof |
| src/features/exchange/BackupRecoverySubPanels.tsx | 57c63b0bc737af2469be1895c2e8ca9b2cb64c69 | 6859 | U |  |
| src/features/exchange/DataOperationsPanel.tsx | 624f0a6503ee37643e2f0218eb46352dfb8f2c8a | 44075 | S | 103–119,408–409: fixture controls/approval |
| src/features/exchange/DataOperationsSubPanels.tsx | e879dacb4da38c1fb5329ad0bb1194f630f04cb5 | 25545 | U |  |
| src/features/exchange/ExportWorkspace.tsx | b07e35b3316985d71fedbd785c953b3e2cabe423 | 16091 | S | 49–51,196–205,213–277,390–393: task and import modes |
| src/features/exchange/QualityInspectorPanel.tsx | 3cd519e089adc37635c06bb780dc2c6d12954003 | 20429 | U |  |
| src/features/exchange/StagingCollectionsWorkspace.tsx | 6e2c0e7c6e1911d4074a96a7b4b0306c7531d231 | 169332 | S | 137–215,255–560,1630–1652,1810–1825,3609–3613: modes, CRUD, sync, promotion |
| src/features/exchange/StagingPromotionAndAiPanel.tsx | 0685609902bcb17649e2f84d96413059ae69ebc5 | 84747 | S | 200–211,973–1062,1763–1793,1975–2044: plan/approval/backup/receipt |
| src/features/exchange/data-intake-copy.ts | 39285d5f7ca496ff84768ab2537967f9d5d9ad00 | 14588 | U |  |
| src/features/exchange/data-operations-controller.ts | c3a6856cc68fe254f9b0c6497d8ada88d39718ad | 58287 | U |  |
| src/features/exchange/quality-inspector-copy.ts | 20c3b856a95fc8bb350488f0ed46e3c796a3285b | 725 | U |  |
| src/features/exchange/recovery-copy.ts | 6699f08b4db6fd6d084e2853c19f6309562e24de | 4183 | U |  |
| src/features/exchange/staging-collections-i18n.ts | bb08907daf12b5cc4b6b370ebace65be0e272393 | 7799 | U |  |
| src/features/extraction/AiReviewPanel.tsx | be622e80175a4a7ab11c86f85b7d0e8e67835eb3 | 162314 | S | 219–225,345–358,560–570,1272–1288: scope, caps, controller timeout |
| src/features/extraction/CandidateTable.tsx | 0203bf5f758a78decbd288ff51003271be555112 | 35171 | U |  |
| src/features/extraction/DiscoverInspector.tsx | 97a75aaa5db5d76798243070bb9ce6b0de0a9343 | 34698 | U |  |
| src/features/extraction/DiscoverWorkspacePanels.tsx | bea6d9c3b9ebaf9eef747dcf8a670cf63885ab45 | 18383 | U |  |
| src/features/extraction/ExtractionWorkspace.tsx | b7c05a9d6f822fe837a90cb2ee9e9329c364dbe4 | 104719 | S | 158–277,615–658,805,913–917: run state, extraction, navigation guard |
| src/features/extraction/ProcessingLimitsPanel.tsx | 738d7002264a454338422e1116faa52e66f26469 | 5056 | U |  |
| src/features/extraction/RankingControls.tsx | 54de0c0a57875723f5ee6fffcfa2fa3f7fb70bca | 8604 | U |  |
| src/features/extraction/ReviewGroupCard.tsx | 86cc7e06588b2f013969bbc36d7bfb1238c91c6b | 21386 | U |  |
| src/features/extraction/SourceContext.tsx | 6e566fa0c4da63c8a56c12fc31351c48ccca512e | 12719 | U |  |
| src/features/extraction/SourceRetentionPanels.tsx | 7799b2f9fa6f5098de0241e4af493bd79e601e20 | 5831 | U |  |
| src/features/extraction/StagedCurationCartPanel.tsx | bbb4f026b921e3c7cbac6a112e68a7a0414c3c7a | 8267 | U |  |
| src/features/extraction/ai-review-controller.ts | b55158b327291658d4de7cb1a52f9cd113c8a712 | 30900 | S | 424–430,523–530,632–640,703–712,734–746: abort, timeout, unknown/stale |
| src/features/extraction/ai-review-copy.ts | bbb351c927f077c0b1a5f03bc528cd247e370080 | 3494 | U |  |
| src/features/extraction/ai-scope-copy.ts | bb6945f6220d3f4d14bf6645933104c2984275c8 | 3944 | U |  |
| src/features/extraction/bulk-approval-coordinator.ts | 0db5f3a5e9df627e5808b6702c2b43bae3626363 | 11382 | U |  |
| src/features/extraction/candidate-quality-copy.ts | a7f8b93c703f3226ee78a52b203a2565d6bad90c | 1698 | U |  |
| src/features/extraction/concurrency-controller.ts | ab9060521592f476cd0e9ece7d571df1cb50a0c7 | 19376 | U |  |
| src/features/extraction/dictionary-pack-store.ts | d8a7efeb3cb0115dd9b696d500dffb029ae0d01e | 617 | U |  |
| src/features/extraction/pagination.ts | 25faf8ca15a7419244997d247b839deef5f4d14f | 13902 | U |  |
| src/features/extraction/processing-limits-store.ts | 74dd82cb1a9567076ec5f697cdb9265265d9d8ff | 1697 | U |  |
| src/features/extraction/read-text.ts | 6b4ba9a1846d1f77938fe816e3777ae941458489 | 2242 | U |  |
| src/features/extraction/session-run-store.ts | 493f323e5ba8d7895d1a5c9a475417dd3e5e8e07 | 4171 | U |  |
| src/features/extraction/source-segments.ts | 7b7dc1864a3d45411e4d66b0b082c71aa18e430b | 3030 | U |  |
| src/features/global-search/DirectNavigationConfirmation.tsx | 303723ce7018bb37c168f8bf9bd4eebd3bc6a7df | 1579 | U |  |
| src/features/global-search/GlobalSearchDialog.tsx | d9a5d5ab9126b87d3474658ad543ced1748b10bb | 19170 | U |  |
| src/features/global-search/GlobalSearchProvider.tsx | e697b5baa3b9896a26f9ee264282685577e68d8b | 34115 | S | 179–184,458–462,579–581,645–647: guards, abort/navigation |
| src/features/global-search/global-search-engine.ts | 9f76e81ed4773203bacb844d3dc487f968ba6d6f | 17399 | S | 82–115,150–205: canonical scope, projection, ranking/paging |
| src/features/global-search/global-search-types.ts | 728d9fb8c7402f13d8d13d7382bec59e3d9f0cd5 | 7134 | S | 14–24: route union |
| src/features/global-search/terminology-search-copy.ts | f25a34af34fa0e28af4fe6ecf3ba2f0623d3c39f | 8522 | U |  |
| src/features/global-search/terminology-search-readiness.ts | 39927d1bf7e251b2b22f5d53eac77eb3796c4f71 | 10876 | U |  |
| src/features/library/ConceptEditor.tsx | cf867f435aa5e71fb623851ce58f1eb2ea89bf87 | 22792 | U |  |
| src/features/library/ConceptGraphPanel.tsx | 4b3ec988c73d5b8518550e34cad4bd4b7646d8de | 26904 | U |  |
| src/features/library/ConceptRegister.tsx | adb2701b79142e5e77a0794f80f33d63599b7901 | 10804 | U |  |
| src/features/library/CurationPanel.tsx | 99d282ce2fc83240aebda15b1bc753eea176b089 | 21458 | U |  |
| src/features/library/DuplicateReviewPanel.tsx | f6a4fa39b274d7d651cb3c321acfe443833601ed | 45022 | U |  |
| src/features/library/ExpressionList.tsx | 9487db457d08003ce4940c95b7640e902ff96a92 | 18089 | U |  |
| src/features/library/FocusedConceptInspectionBanner.tsx | 128d5cfd6ff00bf93806846ac64606b4681da773 | 7942 | U |  |
| src/features/library/LibraryWorkspace.tsx | 3ba8252da7fea23af08a8d559070a50e8d70b372 | 50793 | S | 66–102,139–140,216–228,651: state, load, proposal |
| src/features/library/LibraryWorkspacePanels.tsx | 8b8a0076838b39d9866ec0b1eae1f66ca5f81b62 | 16326 | U |  |
| src/features/library/SavedLexiconAiReviewPanel.tsx | 1c69f9cd4337141d18832b4613ea928fc3095098 | 105841 | U |  |
| src/features/library/library-guards.ts | a61fc823226de62703644a3f2a8ae3ac6530ed78 | 1326 | U |  |
| src/features/local-model/LocalModelProvider.tsx | 4abda7f2e58f874bd44adff31e32abf0524e8a69 | 11562 | S | 155–196: controller composition only |
| src/features/local-model/browser-model-cache.ts | c8357bb16b8fc391a41a3fc57bb21c7eca1be20e | 19536 | U |  |
| src/features/local-model/local-host-bridge.ts | 88ee93f227be161308ae9e17c7ddc7ef6d837aaa | 8607 | U |  |
| src/features/local-model/local-model-installer.ts | 8fedb6e4f9e9b0576f737d6eccd093fb37f1e669 | 48295 | U |  |
| src/features/local-model/local-model-types.ts | f70817acbb8d7571f559417d066e389864f421ac | 8901 | U |  |
| src/features/local-model/transformers-embeddinggemma2.ts | c34da12c51938fa23fdad85c0b01082c2ff5dfb2 | 57713 | U |  |
| src/features/phrasebank/PhrasebankSecondaryTabPanels.tsx | 67f198316caf6d6eddbfc54458c22936338b6baa | 31949 | U |  |
| src/features/phrasebank/PhrasebankWorkspace.tsx | af66742673d849ea8e159291a31c6f81112a6f0e | 80118 | S | 89–112,129–138,151–175,193–195,234–250: tabs, opt-in, guard |
| src/features/phrasebank/PhrasebankWorkspacePanels.tsx | 9018bea2065a92cef649fda8a6365b8a5e307bd9 | 12661 | U |  |
| src/features/phrasebank/phrasebank-controller.ts | 61419ea8257f0b00baa4dbd87fad26991929634d | 32657 | U |  |
| src/features/phrasebank/phrasebank-copy.ts | d695810f08992068a4bc7d7e93929c3c355f6880 | 12876 | U |  |
| src/features/review-inbox/ReviewInboxProvider.tsx | 3b957183eb6c54d7be69fe0f82213467179fcb50 | 36044 | S | 121–124,142–156,225–243,608–676: RAM mode, epoch and receipts |
| src/features/semantic-index/SemanticIndexProvider.tsx | 8643c1a012ccb56f0c481bf246c36d4ee9ae383c | 9028 | U |  |
| src/features/semantic-index/semantic-index-coordinator.ts | 95a1549fbb1926aa84aa602a7256dbb86ab3db34 | 73604 | S | 65–70,241,458–462,872–875,1063–1066: cancellation, generation |
| src/features/semantic-index/semantic-index-types.ts | df4f518044f200eddefe73f28ba8178350c13e07 | 5058 | U |  |
| src/features/settings/SemanticIndexSettingsPanel.tsx | d5fe0e3dcd2f81a895638d9975ce7ae50ae4a682 | 11369 | U |  |
| src/features/settings/SettingsInformationPanel.tsx | 249512aec6555717ac31fd7839f9545b2cb8b238 | 5296 | S | 20–74: readiness, storage and diagnostics |
| src/features/settings/SettingsWorkspace.tsx | 755c8620a0b79b6466f1afdca41863c00b59e09e | 5222 | S | 19,31–41,53–96: section composition |
| src/features/settings/settings-index-presentation.ts | 1df2ed360ae30b360a4028c812b2f585d9cc5cf7 | 1769 | U |  |
| src/features/turkish/TurkishResultsPanels.tsx | a5a1c12f5d430a427eb9ef4f634cdc7992293861 | 24742 | U |  |
| src/features/turkish/TurkishWorkspace.tsx | 7befb200d1bc647adf22be6191f305f9cd910469 | 20723 | S | 67–72,110–129,202–217: scope/context/export |
| src/features/turkish/turkish-controller.ts | 624f107e5b08a5a9ad6b4e3742ffbc692a361c99 | 9224 | U |  |
| src/features/turkish/turkish-result-copy.ts | 7753bdbcb7a6ebca9687864d00158d6c5c6e209b | 5775 | U |  |
| src/features/ui-locale/UiLocaleProvider.tsx | 63ad183194478bbf9e0a86a29aac2dc20826fa62 | 1980 | S | 15–45: preference and HTML lang |
| src/features/ui-locale/ai-connection-copy.ts | a69794ea9cc44897f57d4e8bf15b41c84c89e8b9 | 2979 | U |  |
| src/features/ui-locale/controller-notice-copy.ts | 64e19c0656baf67e59874ff224da4cd3d794ca3b | 7680 | U |  |
| src/features/ui-locale/locale-catalog.ts | a700d88831ebe43a822ce6219a90d0258fc6d326 | 477056 | U |  |
| src/features/ui-locale/retrieval-copy.ts | f10d09ef92d7587a089995c7890681bbc5f69ed3 | 3773 | U |  |
| src/features/ui-locale/scientific-workflow-copy.ts | c4636f3d6f53033c343b7ce5746ce9df2de147ba | 19277 | U |  |
| src/features/writing-qa/BilingualAlignmentPanel.tsx | bf216a980250d4df22204ce4287c87474a4d3926 | 34252 | U |  |
| src/features/writing-qa/ContextualLlmAdvisoryPanel.tsx | c1f6e4853906d30101011b0708abb0429f180125 | 51226 | U |  |
| src/features/writing-qa/QaTestFileInput.tsx | be36c8255326900e84aa687ef76a37bddd48d052 | 2731 | U |  |
| src/features/writing-qa/WritingQaFindingsPanel.tsx | 01ff88fe6aedeb3f988015000583b0d4ef11eaa4 | 14418 | U |  |
| src/features/writing-qa/WritingQaResultsPanels.tsx | f93281d9e0d636b6b49207dae3ef932dd4ee6f42 | 9423 | U |  |
| src/features/writing-qa/WritingQaWorkspace.tsx | 55a8b39e3aa7f0c4320ac77a5763f219fd7a43d2 | 50601 | S | 45–57,123–156,588–651,733–744,1070: scope, locale, workflow |
| src/features/writing-qa/qa-finding-copy.ts | 45c0d8fc70d61103dc2d886559f4e65ccdc41a35 | 11567 | U |  |
| src/features/writing-qa/qa-result-copy.ts | 72e29de5ca00b913428694a3a21bea198d8e204c | 6354 | U |  |
| src/features/writing-qa/read-qa-document.ts | 0615ab753b7b84b060427f92e46e238bb443d689 | 2275 | U |  |
| src/features/writing-qa/studio-advisory-controller.ts | f4ac38c01492f6ef4e9ee4b364ce9b4c4a051b96 | 16953 | U |  |
| src/features/writing-qa/writing-qa-controller.ts | 924c760c7adc9e1b88258e0cc568231a2c10978d | 18108 | U |  |
| src/server/ai-provider-transport.ts | c2de76a6db2f6cb0a82e4efabf1519e39105209b | 43339 | S | 44–49,270–317,350,514–531,719–729,995–1047: bounds, caller auth, consent, transport |
| src/server/local-model/local-model-filesystem.ts | ac91b254a7ced296aaf625274ef37801fdf2da1e | 24034 | U |  |
| src/server/local-model/loopback-guard.ts | 7fc5b955326a17355163e03fcaa3ae5fc18a4ab4 | 5026 | U |  |
| src/server/local-model/managed-local-installer.ts | 4074609fa8b5727569d7c3edd3216e438d618551 | 23690 | U |  |
| src/server/siwc/siwc-core.ts | a584831ce1b791182213476f39996d811761b51f | 10536 | U |  |
| src/server/siwc/siwc-metadata.ts | bd68c2d0622cc95c6019a9162db3f013a0479399 | 9811 | U |  |
| src/server/siwc/siwc-runtime.ts | 31449f4328dd36df42b2413db0d7a352406ccf78 | 45844 | S | 22–25,340–415,438–507,773–775,833–837,884–886,942–946: identity, refresh, terminal response |
| src/server/siwc/siwc-session-store.ts | 26ee6082dc11ac9621ef7f5a9706578aab135245 | 12178 | S | 10–38,157–192: gate, RAM credentials, epoch/abort |
| src/types/ahocorasick.d.ts | e44014fb77f2f85cdac1159f08d8a6581bd66b83 | 211 | U |  |
| tests/browser/block02-active-storage-harness.ts | 7b63e5482a61d6048ecc8b39b8ee6d62349895da | 9923 | U |  |
| tests/browser/block02-physical-migration-harness.ts | 1c01ac95c4bf6cd1ce6ea3f88d2e4c5aa300ea32 | 6547 | U |  |
| tests/browser/multibatch-persistence-harness.ts | f1ee222a7d3bedb584c1682269fc3862b07c3cb1 | 6871 | U |  |
| tests/browser/phrasebank-persistence-harness.ts | e932663f091483247c87e314b140448ebeac2f37 | 5278 | U |  |
| tests/browser/restore-harness.ts | 212fceace36bbe848e6aa9fedafcf2dd822dbfe1 | 19426 | U |  |
| tests/browser/storage-harness.ts | 5a54cdeecfcd866174ead996c4a2d8d264f7944a | 13506 | U |  |
| tests/browser/tf-ou01-semantic-interaction-harness.tsx | 9ec58a317247e5bea00e5e27048427ac723fb4cb | 16365 | U |  |
| tests/browser/tf-ou01-semantic-navigation.ts | 3b7f83fff6c9741a94a5b95cd1bd8ef1003629a5 | 722 | U |  |
| tests/e2e/backup-selection-race.spec.ts | 41f7aa031a74e95e2f12a0047635dadedd559221 | 6699 | U |  |
| tests/e2e/block02-active-storage.spec.ts | 1a43e71247cfa8f33262969a597a08054d09d68e | 2157 | U |  |
| tests/e2e/block02-b2-03-05-curation-ui.spec.ts | 539d359b375c300ca00f890e97393c3fe2a6db1b | 8958 | U |  |
| tests/e2e/block02-physical-migration.spec.ts | f228b4018dc3dac2076f9e96c6ab9228c16f0e95 | 2015 | U |  |
| tests/e2e/document-context-alignment.spec.ts | 9a0ee23406d832610f81f45964d3ec2462482752 | 2722 | U |  |
| tests/e2e/export-recovery-ui.spec.ts | 965c14eca6f0a7e1c77bf5c9b7c58df8df0e5985 | 10871 | U |  |
| tests/e2e/extraction-review.spec.ts | 25267e8e587c8cb2bdeca821d25b23e028811fa8 | 13367 | U |  |
| tests/e2e/fc07-global-search.spec.ts | b44a5c77e7e48658ac8f91611d87e3ed3d76b8fb | 5832 | U |  |
| tests/e2e/fc08a-terminology-workflows.spec.ts | 66e1da11c7ee2cbaf39dcebcdcaa728899e51a6f | 2811 | U |  |
| tests/e2e/fc08b-phrasebank-studio-workflows.spec.ts | ae3c4087535b87192376ee8e32c54d6dcd4c2423 | 2968 | U |  |
| tests/e2e/fc09-data-operations.spec.ts | 6d3ff0bb40ec9f081bde23e849115a819d17ef62 | 5499 | U |  |
| tests/e2e/first-slice.spec.ts | 0a3d6a4051780e01184bd981be15de7b53c441cb | 6648 | U |  |
| tests/e2e/hub-navigation.spec.ts | c80b449b9c308befc9bffccbf9e86eb4ba093c1a | 868 | U |  |
| tests/e2e/legacy-v1-recovery.spec.ts | 4a88e4b6427f58807997106a0e14155d7eb0318e | 8319 | U |  |
| tests/e2e/library-storage.spec.ts | 0d0b5e6131db1c41348bc096ac74b734062224b4 | 2132 | U |  |
| tests/e2e/library-ui.spec.ts | f534e7604e842b829ab8521e3673d052c722bd09 | 6415 | U |  |
| tests/e2e/matcher-browser.spec.ts | 0752e9683f808a78b0ba6d4216483e7a35de6ec0 | 2876 | U |  |
| tests/e2e/multibatch-persistence.spec.ts | 127cfa1d0576dd868ac5e9de2eb8c7f7d0533b52 | 1689 | U |  |
| tests/e2e/nlp-browser.spec.ts | 4a1f2deb047c6d6221a659cdda93cfe2e778e522 | 2125 | U |  |
| tests/e2e/phrasebank-persistence.spec.ts | 488fdbf5b467a04333c5ca2ae5e2f11ccf3ca1ac | 1739 | U |  |
| tests/e2e/processing-limits-ui.spec.ts | 6d2834036c76d16642868d142748109f5dbf3ebb | 5930 | U |  |
| tests/e2e/r8-integrated-journey.spec.ts | d2e26c505a460ca3109e7481be503261cc33ded5 | 14415 | U |  |
| tests/e2e/readiness.spec.ts | e7b8c3dd022d4409b6bdd0c7bc428640ea842264 | 3756 | U |  |
| tests/e2e/restore-assertions.ts | 212f4a9f779a34ee554c751d55e0b6da24c43373 | 1106 | U |  |
| tests/e2e/restore.spec.ts | 1a858749aec30a39421d467376ab231d6ec6d453 | 2222 | U |  |
| tests/e2e/retention.spec.ts | c42ae1549845579c81409e959650995943b49b08 | 4288 | U |  |
| tests/e2e/s2-async-races.spec.ts | 0e22a72c5bf92fa30789ef2b9fd19fd10ae8f01f | 10761 | U |  |
| tests/e2e/s2-integrated.spec.ts | fb45ea3d4e59e6fb7b11cce3e7bf2a5b002f5af4 | 3540 | U |  |
| tests/e2e/s2-lookup.spec.ts | d4f0dd50bfcec4775de08d2c1f857df4c19a9c58 | 1633 | U |  |
| tests/e2e/s2-performance.spec.ts | 0b32c518b045bb570619a725961276d6d7ec8479 | 1240 | U |  |
| tests/e2e/s2-review.spec.ts | 0c0206d84a9290609025abc6d0c861bcc6a55afc | 2083 | U |  |
| tests/e2e/s3-data-operations.spec.ts | 5d4caa88795c9b6ffeeef5b6affe77c36bb253cb | 10612 | U |  |
| tests/e2e/s4-enrichment-review.spec.ts | f679ae89abc0a8c4b845dc6e90be60c99f863019 | 10475 | U |  |
| tests/e2e/s5-phrasebank-editorial.spec.ts | 99f4b4dff3e8e24e6f130d2c91d7772335a5bb74 | 11583 | U |  |
| tests/e2e/s6-writing-qa.spec.ts | 4824b53a174dbf629547a6d72ce9ed4b1d212a72 | 8461 | U |  |
| tests/e2e/s7-turkish-advanced.spec.ts | 893cfaa154928f051a77abf9ce8d713a338eca35 | 5262 | U |  |
| tests/e2e/shell.spec.ts | b65244a6ea5e33cdac99ed63b94231ed233dd712 | 1663 | U |  |
| tests/e2e/tf-ai-01-g01-discover-journey.spec.ts | 76cfedb7bf62937b7f98e96882a76b4683f9567a | 3868 | U |  |
| tests/e2e/tf-ai-01-g03-integrated-review-and-idb.spec.ts | 2d4e0117355e411f5d24ab6d72a907ba469c71bf | 11527 | U |  |
| tests/e2e/tf-ai-01-g04-staging-collections-idb.spec.ts | d05136d496adc14b760c9cea4b14edff0c7eb58d | 10776 | S | 77,115,132,162 selected assertions |
| tests/e2e/tf-ai-01-g05-staging-review-promotion-idb.spec.ts | 1ad8db769f8963bcc9d629c6b77a34684ff3dfe0 | 14543 | S | 230–257 actual UI test assertions, not executed |
| tests/e2e/tf-ai-01-provider-connectivity.spec.ts | c772e02d316619f8c722dc84e2a522b938f16f90 | 1672 | U |  |
| tests/e2e/tf-ai-01-settings-stability.spec.ts | c73724230d2f4688e4cbc883df2db8f910fa4160 | 770 | U |  |
| tests/e2e/tf-ou01-b07-visual-evidence.spec.ts | 781e2c05f5c6ddca4ce18e664602e1461474d43e | 18679 | U |  |
| tests/e2e/tf-ou01-data-tasks.spec.ts | 28e0fa2f9b8f64b93fd8d0314274ee325b125ffc | 6703 | U |  |
| tests/e2e/tf-ou01-locale-shell.spec.ts | f0fb83a5a4dcdb2afe5f43e0954703d451b39253 | 7501 | U |  |
| tests/e2e/tf-ou01-localization-coverage.spec.ts | 7ac3e785094e4538248d5c53e14569ee5d77a09a | 22963 | U |  |
| tests/e2e/tf-ou01-semantic-interaction.spec.ts | 55b25cf456b639328b7c7c7974755c7b96b008ab | 20979 | U |  |
| tests/e2e/tf-ou01-settings-readiness.spec.ts | dd0c8a098e9addcbfbca48231679813cf67a125a | 2963 | U |  |
| tests/e2e/tf-ou01-terminology-workflows.spec.ts | 8c7f59a5f29240e8dda5d40e3f7c3e3a8dbbd46a | 3453 | U |  |
| tests/e2e/uxp00-settings.spec.ts | 406596e00c48b25b026906c0a2700352b5bf17be | 5113 | U |  |
| tests/e2e/uxp01-shell.spec.ts | 38581b747e10f71fd8c95be7ac9de727302a0b21 | 5596 | U |  |
| tests/e2e/uxp02-settings.spec.ts | c0dc67097c736c891ea5697c09cab30e526eab1e | 4565 | U |  |
| tests/e2e/uxp03-search-lexicon.spec.ts | 2b91e34792f68e30540c4b5b2c47be366272ec30 | 4232 | U |  |
| tests/e2e/uxp04-discover.spec.ts | fc94ed3248ae6452688f0ae956c33b24163d4dc8 | 2127 | U |  |
| tests/e2e/uxp05-academic-tools.spec.ts | 715c95afed2d6426020755657b88a081e1cef105 | 4511 | U |  |
| tests/e2e/uxp06-review-data.spec.ts | 7b231b6162d5008a190fe68c273411b1b88a9b2d | 2281 | U |  |
| tests/e2e/uxp07-integrated-layout.spec.ts | ae3a8b6bc96f82b4b4e8026bae066cca27ab07d4 | 1679 | U |  |
| tests/fixtures/block02-b2-03-metadata-overlay.ts | 96f75a6dfe43286444b797b8a4f7ecc378638421 | 1408 | U |  |
| tests/fixtures/canonical-v2.ts | da49a57adf677e737185f145f9d975ddcd88cf00 | 2280 | U |  |
| tests/fixtures/s2/synthetic-documents.ts | e706a351542ceb26f22f89a91702257db9396eed | 3475 | U |  |
| tests/qualification/production-performance.spec.ts | 933ba578e86de2a83f14061ff0a7c8dbdd3f4da4 | 4285 | U |  |
| tests/unit/ai-session-status.test.ts | a5aa4024190a3ee8fe3f3cd35356fead2ea818db | 3430 | U |  |
| tests/unit/backup.test.ts | 35729fe47168a630feec2b1d4d58e19c0121858f | 8151 | U |  |
| tests/unit/bilingual-alignment.test.ts | 723c56207a2bfed84011cc7eaad3785676334543 | 2019 | U |  |
| tests/unit/block01-b1-02-protected-guard.test.ts | 87e5d47efb7bf5e44deebb8128f0bfd5e37c9c56 | 6676 | U |  |
| tests/unit/block01-b1-03-curation-cart.test.ts | 7086584dcfc2ea3341b6d52e4a2536240e05e109 | 17275 | U |  |
| tests/unit/block01-b1-04-scope-shared-diagnostics.test.ts | 3791f8d0ea2f4f687979631cfa8c9afdd8002c37 | 6721 | U |  |
| tests/unit/block01-b1-05-turkish-morphology-v2.test.ts | 85b43d7e242ff7ee6287c7c5005afe4e0c2eaa5e | 9892 | U |  |
| tests/unit/block01-b1-06-english-inflection-case.test.ts | b8ffc332d2a1d8f5123be9958c7ac0ecb5251364 | 5681 | U |  |
| tests/unit/block01-b1-07-bilingual-and-abbreviations.test.ts | 471bd5f0bec82b2f399c75006309bb48a5a5ab5a | 8605 | U |  |
| tests/unit/block01-b1-08-locale-phrasebank-sections.test.ts | eaca6e28e66331e74965a16deeadbb73ce2ee23c | 10953 | S | 20,131,155,210: targeted historical corrections |
| tests/unit/block01-b1-09-academic-markdown.test.ts | c90e9dc4c0d17116079f249aeffeef70283c621e | 9702 | U |  |
| tests/unit/block01-synthetic-evaluation.test.ts | 67477dd157bd46382aad4578ebb8686124b2e8dc | 27229 | U |  |
| tests/unit/block02-b2-02-canonical-v2-migration.test.ts | 7fc12e653c88d7878718902b61585aa579a1e453 | 7823 | U |  |
| tests/unit/block02-b2-03-morphology-policy-v3.test.ts | 8ea15302c7c254b449e85a99ea11c523efc9bafd | 5725 | U |  |
| tests/unit/block02-b2-04-lifecycle.test.ts | 3b2e52595b6829851b59f18327b10b33fd13c2d9 | 4486 | U |  |
| tests/unit/block02-b2-05-record-cas.test.ts | 5163c724de0f9931640a64caa2e6fd2fc5c824fe | 7735 | U |  |
| tests/unit/changes-characterization.test.ts | 23ed5723c5153e008d5c35005bc7dd614a9968fb | 17662 | U |  |
| tests/unit/changes.test.ts | c4976fe0ad16deba2b7912dc9825e2afad4fa3ba | 6949 | U |  |
| tests/unit/delimited-intake.test.ts | 2933186e776a10c6cda45b6d57f97316bc10d603 | 10830 | U |  |
| tests/unit/dev-launcher.test.ts | 060c12a890356b0696ca086f85251e3f4d503972 | 2175 | U |  |
| tests/unit/dictionary-pack.test.ts | dcb104bc8c037b6e19e5cc4c02bd8c13b0fdaf09 | 13047 | U |  |
| tests/unit/document-input.test.ts | 6021943fb3794c9eac4fc583c0454a16adc4f3d1 | 8400 | U |  |
| tests/unit/document-session-context.test.ts | 45237307f22ddee10fa51cf56fea9f8839b2c0e2 | 1552 | U |  |
| tests/unit/editorial-profiles.test.ts | ba1a774b647b7ae4cd4f0c5afbb3f0f5cc94e119 | 7201 | U |  |
| tests/unit/enrichment-planner.test.ts | c86b5f005d7298044f1e4695aaa2a2c62f8928c8 | 16131 | U |  |
| tests/unit/enrichment-tasks.test.ts | c392adc3d2bd2b161ca760c34d76dcc1df08e6b0 | 7786 | U |  |
| tests/unit/evaluation.test.ts | f2c4f6feb75efeab42ec3678bca10db35f471546 | 6958 | U |  |
| tests/unit/export.test.ts | bd90ab10eb9388559c636225aebed8f10a119db3 | 5408 | U |  |
| tests/unit/extraction.test.ts | 9b646ca63efc82ff2f0ee6c2f81690ab7021d9f9 | 15073 | U |  |
| tests/unit/fc01-residual-closure.test.ts | 23538dc60804c824db86dc30ddff191cb186662a | 15523 | U |  |
| tests/unit/fc02-discovery-capacity-and-quality.test.ts | d18f03c7d5f6003eea7493cb026af041bf8e3189 | 25299 | U |  |
| tests/unit/fc03-guarded-generative-ai.test.ts | b7760532259a0f9bd391192c8a2077052f98f13e | 40011 | U |  |
| tests/unit/fc04-browser-model-installation.test.ts | 324d8f5edec98079fde4503246e7645e106b3a37 | 27876 | U |  |
| tests/unit/fc04-local-model-directory.test.ts | e2795e5550ff0dd1b897ceacc89f22651a354656 | 32477 | U |  |
| tests/unit/fc05-local-embedding-inference.test.ts | 3fab866857faecdd5d6942e2cfc9c79aaedcf459 | 30496 | U |  |
| tests/unit/fc06-incremental-semantic-index.test.ts | 92be2fd5349a87be3ce7035d79309d46650e7ebe | 56494 | U |  |
| tests/unit/fc06-semantic-contract-and-retrieval.test.ts | ed442d973074b9144a29c1bc9eed59162c65bf27 | 37833 | U |  |
| tests/unit/fc07-global-search.test.ts | 0521a504b6a7bd4a610011a35a4f31722c4890bb | 41392 | U |  |
| tests/unit/fc08a-terminology-workflows.test.ts | f339c6555bc9c2a79574f7ac14f1229743cf9789 | 44299 | U |  |
| tests/unit/fc08b-phrasebank-studio-workflows.test.ts | f3e758620b217125ed64fe2570c4ec313a9936de | 46971 | U |  |
| tests/unit/fc09-data-operations.test.ts | 4e9c1e34449628741ea1e42475f7a44b89db1483 | 26636 | U |  |
| tests/unit/fc10-integrated-verification.test.ts | 9fe03041849720db25d1b722f70ae17ab2b909c9 | 10284 | U |  |
| tests/unit/fir-r2-concurrency.test.ts | 064a7833e19ea9bcc1aa11584e2dfb6ab5ef9af2 | 6987 | U |  |
| tests/unit/fir-r3-integrity-privacy.test.ts | 82692cd345aae9a749884ad0f11e799f9f6303b5 | 11865 | U |  |
| tests/unit/fir-r5-pagination.test.ts | e34963d3cfd226be8d8625b962b934f37c00164e | 3387 | U |  |
| tests/unit/fir-r6-semantics.test.ts | 0c900189d831f66321d15733d8081b3d3f821050 | 7993 | U |  |
| tests/unit/g4-operational-probes.test.ts | 46c56824c6c4bfa222fac1b57b0b6d226a9e5fcc | 16138 | U |  |
| tests/unit/h1-h2-data-operations-hardening.test.ts | 85e66601735c9ee9201c8bb3009d116632346a55 | 25734 | U |  |
| tests/unit/import-planner.test.ts | 3b048f796189690747856d1ba2f6745a7f101f8a | 9791 | U |  |
| tests/unit/matcher.test.ts | b820c94d1e805fa19c55efcc0f0b27ed5aeeda3c | 7734 | U |  |
| tests/unit/nlp.test.ts | 7226444aacc20e966524cfe06155eb0a0b1d6727 | 2148 | U |  |
| tests/unit/overhaul-regressions.test.ts | 05c1872c7f3a5745dee6f82c916951659ca3ffae | 16879 | U |  |
| tests/unit/phrasebank-discovery.test.ts | 9fa50c7222227739370e0e586a4452aa0ff04713 | 5306 | U |  |
| tests/unit/phrasebank-domain.test.ts | af1369db1462f5838f766adfde668a7196f83b2a | 8014 | U |  |
| tests/unit/phrasebank-portable.test.ts | 5af9956219d7e25e96bdc476096d20442a0e612b | 5692 | U |  |
| tests/unit/phrasebank-session.test.ts | a7a02e536a8b05392ea44343dc5c75569aec04d6 | 6767 | U |  |
| tests/unit/pr02-stable-review-position.test.ts | d17bd109e8919bcd29495faf4c03952392e2c87d | 9197 | U |  |
| tests/unit/processing-limits.test.ts | 00a296c428b6cf5773369e95c33aaf6b7ef151cf | 3898 | U |  |
| tests/unit/quality-inspector.test.ts | 1435847bbb446c64df95ed2a581dabf93dcf7ef4 | 7768 | U |  |
| tests/unit/r1-safety-hardening.test.ts | abc8268de0aaf5725a06e763c9b2a1050fb4af8e | 19480 | U |  |
| tests/unit/r2-r4-extraction-and-bulk.test.ts | d6ed49bd79a3c86a922e3adb5ac1fb020056e1b1 | 18876 | U |  |
| tests/unit/r5-studio-and-phrasebank.test.ts | 9dda4385424d55d86352caa86de1be0fe47e2397 | 8730 | U |  |
| tests/unit/r6-delimited-intake.test.ts | 5cab89559a8fc658bd93d77b0c4372f3a041e3f6 | 5023 | U |  |
| tests/unit/ranking.test.ts | f9cb9c307092d128b698a46cf0de7039836a76a4 | 22329 | U |  |
| tests/unit/restore-gateway.test.ts | 65d07f00796fc48ae9c894e3c96a417a8d73829e | 2089 | U |  |
| tests/unit/retention.test.ts | 462fa45a739aa529ccb6f4acc6e46abfa9a39e70 | 5965 | U |  |
| tests/unit/review-comparison.test.ts | d7656fa06af283c6b7e941c321be478311ad114a | 14541 | U |  |
| tests/unit/review-groups.test.ts | fc8ebcae0816b3f9cf231d529639266f91d0d8f2 | 15103 | U |  |
| tests/unit/review-packet.test.ts | 9fbe778c6eb3f0c47f7cddcb024422a8b0540929 | 7821 | U |  |
| tests/unit/review-response.test.ts | 0b8575e9ba7871140e52739e0ff1dbb254dbd40b | 9953 | U |  |
| tests/unit/runtime-tooling.test.ts | ba7ebc993c358313a8330a495a54780d7356f704 | 432 | U |  |
| tests/unit/s2-baseline.test.ts | cb6d236bd24d62ef3f9df0a87002490a34897c24 | 3348 | U |  |
| tests/unit/s2-cancellation.test.ts | f5b3d391224a80ca037a5cc3cfd35073d62416f0 | 14651 | U |  |
| tests/unit/s2-challenge.test.ts | bfef51f41853f7206005fdcb732d08d24d3079fc | 10934 | U |  |
| tests/unit/s2-comparison.test.ts | 504e517a82b5503faf9562187fda78510b2d9056 | 8822 | U |  |
| tests/unit/s2-lookup.test.ts | 93f72ec73ca6209cb3845a1e7970def35a2019c8 | 5691 | U |  |
| tests/unit/schema.test.ts | 64d97f6ad1e95da1bc6132424c80dbd405ab7c5d | 5370 | U |  |
| tests/unit/scientific-candidates.test.ts | 826f38dee00d80c9c02455d67b57185c2add94e6 | 10649 | U |  |
| tests/unit/siwc-core.test.ts | 4668b23e58d9c78e61c981d0197da95b1d907cf1 | 6994 | U |  |
| tests/unit/siwc-metadata.test.ts | 1e7b61cd0d7aacc84ca2aed2fc7b73fad51332aa | 5460 | U |  |
| tests/unit/siwc-runtime.test.ts | 7fc888741ba5fe25fb7e74780e1a084b3f2c5c1c | 20066 | S | 29–137,265–315 selected cases |
| tests/unit/siwc-session-store.test.ts | 02c838dbff8272639eb9c00188869103e59deae1 | 5435 | U |  |
| tests/unit/source-adapter.test.ts | 537750a02a26326d1615b16a26d9673219e80c95 | 7371 | U |  |
| tests/unit/staging-mapping.test.ts | 93435f0d913c76babc5e311bce2ef8045829f104 | 8280 | U |  |
| tests/unit/staging-review.test.ts | b2ad071cf7f6f5b878b72e7dfa6fc566ab167de0 | 8844 | U |  |
| tests/unit/tf-ai-01-chatgpt-mode.test.ts | f5a933b768950429652e730c8ad34e7e1b5acd15 | 2813 | U |  |
| tests/unit/tf-ai-01-consent-bound-routes.test.ts | faf36d2225d065a9d6fbea358a15b177b0eff5cd | 5998 | U |  |
| tests/unit/tf-ai-01-discover-consent-bound-route.test.ts | a8a5237bf7e1492f0380d542eef3524115ec62fc | 5959 | U |  |
| tests/unit/tf-ai-01-g01-shared-review-discover.test.ts | 1abe423dbd90b18582880f69abdcd554c9d66963 | 50639 | S | 150–234,246–454,457–510,511–734,911–1039 selected assertions |
| tests/unit/tf-ai-01-g02-corrections-and-g03-qualification.test.ts | b66a72c999217d279aeb87170d90abc8fac99ee2 | 46183 | U |  |
| tests/unit/tf-ai-01-g02-saved-lexicon-inbox.test.ts | 8eb66704b4b83014f820f4d06d2af2f0d1c67875 | 32599 | S | 250–319,322–373,421–482,640–712,712–862 selected assertions |
| tests/unit/tf-ai-01-g04-staging-collections-reconciliation.test.ts | bb8f712635557ebbbe304ed799da6aa11da56b21 | 48903 | S | 300–442,445–630,644–779,859–910,968–1025 selected assertions |
| tests/unit/tf-ai-01-g05-staging-review-promotion.test.ts | 1dc04637e585715a0ad341093526ea5351b75351 | 43189 | S | 947–1009 crash-injection and same-plan oracle |
| tests/unit/tf-ai-01-registration-removal.test.ts | 0d04ba85a5ee72a280ec41fe604c075fbbf38d0a | 10606 | U |  |
| tests/unit/tf-ou01-ai-connection-copy.test.ts | b84b7bc856b6b63e8251840067c7fe353f4edd91 | 2280 | U |  |
| tests/unit/tf-ou01-ai-review-copy.test.ts | 949b739bc3ee8f6fd6d3302509a1610447e9153f | 7208 | U |  |
| tests/unit/tf-ou01-candidate-quality-copy.test.ts | c97fdb242e58a624877f83f0839bbcf26adf4b5c | 2077 | U |  |
| tests/unit/tf-ou01-controller-notice-copy.test.ts | d671643ee14d44ee0cca47938e3d9b55f1483e1d | 3244 | U |  |
| tests/unit/tf-ou01-data-intake-copy.test.ts | a27694accd97ca584c3d4c9a4e31a4f681e0a93f | 5453 | U |  |
| tests/unit/tf-ou01-dynamic-catalog-contract.test.ts | 4f35d259dd13504c7cab112cb4f9362a5bb7a479 | 4113 | U |  |
| tests/unit/tf-ou01-integrated-residual-copy.test.ts | 57ce875b20f30550f5c962c822b5d198a7d5e27a | 3117 | U |  |
| tests/unit/tf-ou01-locale.test.ts | 18a4658fb2c137b734f8152499f8b1883cb55234 | 2992 | U |  |
| tests/unit/tf-ou01-phrasebank-ai-scope-copy.test.ts | 34db53e809c6a164ce1d3199fb8b682fc6943f82 | 10189 | U |  |
| tests/unit/tf-ou01-qa-finding-copy.test.ts | 3bc5e93c5f420acdf4732e98dcd15a39b451f7ad | 8860 | U |  |
| tests/unit/tf-ou01-qa-input.test.ts | 86cf7dd9b55a72d18d266216f746306389b7c576 | 3099 | U |  |
| tests/unit/tf-ou01-qa-result-copy.test.ts | 513f4d262a7b2568cef774c5514c93485a188753 | 3611 | U |  |
| tests/unit/tf-ou01-quality-localization.test.ts | f8c60c5e2767157efb46940c2d4b5d54321eef95 | 1072 | U |  |
| tests/unit/tf-ou01-recovery-copy.test.ts | e6b08eed0180fe154944609a18f1ed53c7ecef19 | 2262 | U |  |
| tests/unit/tf-ou01-retrieval-copy.test.ts | 4e46f7d8a34d7d3bf39177969cd914617084f6f8 | 2531 | U |  |
| tests/unit/tf-ou01-scientific-workflow-copy.test.ts | ec9fec58c1084e6315f27b24f6e5ffe53f1c6788 | 15384 | U |  |
| tests/unit/tf-ou01-search-readiness.test.ts | 120a5c1e12b27d137f5a5f3eec1ba02609899e7c | 5700 | U |  |
| tests/unit/transaction-invariants.test.ts | 808fd04ddd1c384f7d28497d19e04471911b4393 | 7434 | U |  |
| tests/unit/turkish-analysis-domain.test.ts | fc1dc28ace1a006fc86e43f475d7234a1625343d | 5069 | U |  |
| tests/unit/turkish-discovery.test.ts | 6df09bb6c21769fb598af6026ffef1274e696335 | 3844 | U |  |
| tests/unit/turkish-engine.test.ts | c77d48247d2a58c1f0c15b91b8d55531443e6c84 | 7937 | U |  |
| tests/unit/turkish-export-privacy.test.ts | 3f4b6651700e987a5ce1a30229cdc303a77c988f | 7207 | U |  |
| tests/unit/turkish-morphology.test.ts | cc63f1932b8deaa482cdb1c971cd3c6333909557 | 7293 | U |  |
| tests/unit/turkish-oracle.test.ts | 05dc24632dc71a4d286ff710228ef5102d16b4c8 | 3775 | U |  |
| tests/unit/turkish-tokenizer.test.ts | 0499add839d642ffb17448d31bcafcac9a20adeb | 4715 | U |  |
| tests/unit/ui-concurrency.test.ts | 2e12aeaf68499832b0119d20ba224e3b38139d85 | 24197 | U |  |
| tests/unit/uxp00-settings.test.ts | 35ea0e3c7d544343bdd567e509193bf24d85d2b8 | 2406 | U |  |
| tests/unit/uxp01-shell.test.ts | ac8406903e98142faa9e5ccc2560f30c52d50d87 | 1016 | U |  |
| tests/unit/uxp02-settings-index.test.ts | 780c159f059cc66f390274b21700d975538c5af9 | 1624 | U |  |
| tests/unit/uxp03-concept-register.test.ts | 4bec626be60f8f788b910a9b53b5100232ec9673 | 2482 | U |  |
| tests/unit/wp03-recovery-privacy.test.ts | 0616cb23290a7d46b671796f9ea69008f63ded85 | 13828 | U |  |
| tests/unit/wp04-privacy-recovery.test.ts | ed09a0afd0922913b833e43853b1357f4df6a9bb | 23221 | U |  |
| tests/unit/wp05-privacy-scale.test.ts | e051a0f1add7b734765bac8cf21573d2460f85ad | 13635 | U |  |
| tests/unit/wp06-privacy-scale.test.ts | 0ffd1ee9b772eb740e5fb29b56dc8071c3ccdd25 | 11669 | U |  |
| tests/unit/writing-qa-bilingual.test.ts | e52e8a17d933a5a31075bedf5b22982fa11fa8cd | 8926 | U |  |
| tests/unit/writing-qa-controller.test.ts | 460b110da4d2ed234c6f79cad03d6e1c2e0a0ff2 | 960 | U |  |
| tests/unit/writing-qa-domain.test.ts | 7d8e258abd5e9895b96df0057066aa75705868a9 | 6075 | U |  |
| tests/unit/writing-qa-editorial.test.ts | 6f4a73e3bb3d3171451cf2c6434595a7515f28b4 | 9181 | U |  |
| tests/unit/writing-qa-engine.test.ts | 327ac42f2c06ca31a297abcc2be9017704b41d25 | 4974 | U |  |
| tests/unit/writing-qa-oracle.test.ts | ade4b4751a785521b290e58ae44df89cc34fbbf3 | 5670 | U |  |
| tests/unit/writing-qa-terminology.test.ts | 2eaeeb84d399d55e71babbd6b9647ff2aa87fb75 | 8506 | S | 153–220 selected assertions |
| tsconfig.json | 22dbb3ac0242148c3f49fd757d4a17332c474fff | 598 | U |  |
| vitest.config.ts | 240ab584b5cafb92083d67f8a0261256309eab01 | 401 | U |  |

## Ledger verification and decision

The recursive tree is non-truncated. Exact path matching against the tree excludes any mistaken path from the S denominator. All explicitly listed S paths matched the baseline tree. A complete audit must close or explicitly justify remaining U entries and distinguish historical-document reference from current source verification. Current disposition remains PARTIAL. The research branch publication is separately validated by exact Git tree comparison and commit diff; this document does not preclaim that publication succeeded.
