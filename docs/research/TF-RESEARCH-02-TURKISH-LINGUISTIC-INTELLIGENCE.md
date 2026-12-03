# TF-RESEARCH-02 — Turkish Linguistic Intelligence & Scientific Terminology Extraction

Date: 2026-12-03
Status: DEFERRED RESEARCH / REFERENCE ONLY — not an implementation authorization.
Owner intent: retain as an open pull request for later selective reuse; do not merge or change production code.
Seed catalogue: https://github.com/agmmnn/turkish-nlp-resources (README blob 58b1db11b7a9371f00e3e7b5bb197b98d1ec9dd7).

## 1. Executive decision

TermForge should investigate Turkish morphology and multiword scientific terminology recognition independently of its embedding and optional LLM enrichment systems. Do not replace the existing English NLP or embedding systems, add compulsory dependencies, bundle corpora, introduce a server, or undertake a broad refactor on the basis of this desk review. No candidate is qualified for production. The strongest initial experiments are Starlang's TypeScript morphology, Zemberek as a reference, TRmorph as a finite-state alternative, and Turkish spaCy/Stanza as syntax references. VNLP is an additional comparison subject to license review.

Three separate tasks must not be conflated:
1. Morphological analysis: surface forms, lemmas, inflection, ambiguity, generation.
2. Terminological analysis: POS, compound structure, multiword spans, scientific relevance, abbreviations.
3. Conceptual analysis: senses, synonyms, cross-language equivalence, semantic retrieval. Embeddings and translation are useful here but do not replace the first two.

Examples: periodontal hastalıkların / periodontal hastalıklarda / periodontal hastalığının -> periodontal hastalık; diş eti, diş eti iltihabı, diş eti çekilmesi and diş eti büyümesi must remain distinct. Preserve the possessive structure of clinical terms (klinik ataşman kaybı, not klinik ataşman kayıp). Preserve derivational distinctions and scientific identifiers; a common root is not evidence of concept equivalence.

## 2. Evidence and limitations

The catalogue README was read in full. Selected upstream documentation, model/dataset cards and source files were inspected in the original research. The following source-level findings were directly checked via GitHub:
- https://github.com/Centaurioun/Scientific-Lexicon-App/blob/main/package.json : wink-nlp 2.4.0, wink-eng-lite-web-model 1.8.1, ahocorasick 1.0.2, dexie 4.4.7, zod 4.6.7 at inspection. Recheck actual baseline before any implementation.
- https://github.com/StarlangSoftware/TurkishMorphologicalAnalysis-Js/blob/master/package.json : nlptoolkit-morphologicalanalysis 1.0.20, TypeScript declarations, ISC declared package license.
- https://github.com/StarlangSoftware/TurkishMorphologicalDisambiguation-Js/blob/master/package.json : nlptoolkit-morphologicaldisambiguation 1.0.3, TypeScript declarations, ISC declared package license.
- https://github.com/StarlangSoftware/Dictionary-Js/blob/master/source/Dictionary/TxtDictionary.ts : imports Node fs and synchronously reads dictionary and morphological lexicon files; FileUtils loads misspellings. Direct browser compatibility cannot be assumed. It exposes methods for adding nouns and other word classes, worth testing for domain vocabulary. Transitive dependencies and asset licenses remain unverified.

This is a desk study, not an exhaustive link-by-link code audit, benchmark, license clearance, installed prototype, or implementation report. Versions and links can change. All example analyses below are expected outputs, not observed model output. Priorities are qualitative research judgments, not measured rankings. No current Turkish implementation was audited line by line.

## 3. Tools & Libraries — complete catalogue section (16 entries)

P0 = first research wave; P1 = strong additional candidate; P2 = secondary/conditional; P3 = defer.

| Resource | Priority | Use / constraints |
|---|---|---|
| [Starlang Tools](https://github.com/StarlangSoftware) | P0 | Morphology, disambiguation, lexicon, syntax. JS/TS exists, but Node fs is a concrete browser blocker. Investigate asset injection and dependency closure. |
| [Zemberek-NLP](https://github.com/ahmetaa/zemberek-nlp) | P0 | Morphology, disambiguation, generation, normalization; mature Java reference. Do not introduce mandatory JVM/backend. |
| [TRmorph](https://github.com/coltekin/TRmorph) | P0 | Finite-state analysis; Foma; MIT stated upstream, verify all assets. WASM is a feasibility hypothesis only. [Research](https://aclanthology.org/L10-1068/). |
| [Turkish spaCy models](https://huggingface.co/turkish-nlp-suite) | P0 | POS, lemma, morphology, dependencies, NER; useful for phrase boundaries; Python reference, verify individual pipeline cards. |
| [VNLP](https://github.com/vngrs-ai/vnlp) | P1 | POS, syntax, morphology disambiguation, normalization and sentence splitting; [docs](https://vnlp.readthedocs.io/en/latest/). AGPL-3.0 reported: legal review before integration. |
| [Zemberek-Python](https://github.com/Loodos/zemberek-python) | P1 | Comparative Python implementation; parity with Java not assumed. |
| [TrTokenizer](https://github.com/apdullahyayik/TrTokenizer) | P1 | Sentence and word boundaries, abbreviation handling evaluation. |
| [Nuve](https://github.com/hrzafer/nuve) | P2 | C# morphology; less aligned with current runtime. |
| [Turkish Stemmer](https://github.com/otuncelli/turkish-stemmer-python/) | P2 | Lightweight baseline only; over-stemming risks. |
| [Helsinki NLP EN–TR](https://huggingface.co/Helsinki-NLP/opus-mt-tc-big-en-tr) | P2 | Translation suggestions, not morphology or term validation. [TR–EN](https://huggingface.co/Helsinki-NLP/opus-mt-tr-en). |
| [Zemberek-Server](https://github.com/cbilgili/zemberek-nlp-server) | P2 | Docker/REST comparison, additional deployment overhead. |
| [ITU Turkish NLP](http://tools.nlp.itu.edu.tr/api_usage.jsp) | P2 | Academic comparison, access and privacy constraints; no manuscript transmission without consent. |
| [snnclsr/NER](https://github.com/snnclsr/ner) | P3 | General named entities do not equal scientific terms. |
| [Katip](https://github.com/fikrifirat/katip) | P3 | On-device PII masking; potential separate clinical privacy use case. |
| [SadedeGel](https://github.com/GlobalMaksimum/sadedegel) | P3 | Summarization outside scope. |
| [sinKAF](https://github.com/eonurk/sinkaf) | P3 | Profanity detection outside scope. |

### Starlang feasibility questions
- https://github.com/StarlangSoftware/TurkishMorphologicalAnalysis-Js
- https://github.com/StarlangSoftware/TurkishMorphologicalDisambiguation-Js
- https://github.com/StarlangSoftware/Dictionary-Js
- https://github.com/StarlangSoftware/TurkishWordNet-Js

Audit fs/path/process and all transitive imports, lexicon/FST/model loading, serialization, initialization, package/assets size, worker support, cancellation, cache, license/attribution and maintenance. Test an injected in-memory dictionary or browser asset loader in an isolated prototype; do not assume trivial compatibility or fork unless justified. Compare disambiguation separately from morphology. Evaluate OOV and custom domain dictionary additions without corrupting canonical concepts.

## 4. Encoder, retrieval, translation and LLM resources

| Resource | Research disposition |
|---|---|
| [BERTurk](https://huggingface.co/dbmdz/bert-base-turkish-cased) | Strong later contextual term recognition candidate; needs task-specific model/head and labeled data. Not ready-made term extractor. |
| [Loodos Turkish models](https://github.com/Loodos/turkish-language-models) | Alternative contextual encoders. |
| [FastText](https://fasttext.cc/docs/en/crawl-vectors.html) | Character/subword OOV similarity; no proof of semantic equivalence. |
| [ELMo](https://github.com/HIT-SCIR/ELMoForManyLangs) | Older contextual representation; low priority. |
| [TurkishBERTweet](https://huggingface.co/VRLLab/TurkishBERTweet) | Social-media domain mismatch. |
| [TurkEmbed4Retrieval](https://huggingface.co/newmindai/TurkEmbed4Retrieval) | Later Turkish retrieval comparator. |
| [TurkColBERT](https://huggingface.co/collections/newmindai/turkcolbert-turkish-late-interaction-models) | Token-level retrieval and evidence ranking comparator. |
| [Vör-LateEmbed-TR](https://huggingface.co/runelab-ai/Vor-LateEmbed-TR-0.6B-v1) | Later late-interaction comparator. |
| [Mursit-Large-TR](https://huggingface.co/newmindai/Mursit-Large-TR-Retrieval) | Later retrieval comparator; verify architecture/model card. |
| [Floret](https://huggingface.co/turkish-nlp-suite), [VNLP Word2Vec](https://vnlp.readthedocs.io/en/latest/main_classes/word_embeddings.html), [Turkish GloVe](https://github.com/inzva/Turkish-GloVe) | Lexical/subword similarity, secondary. |
| [Trendyol e-commerce embeddings](https://huggingface.co/Trendyol/TY-ecomm-embed-multilingual-base-v1.2.0), [Kenning legal](https://huggingface.co/runelab-ai/kenning-turkish-legal-v1) | Domain mismatch; no embedding replacement. |
| Helsinki OPUS MT models | Optional local bilingual candidate suggestions, separate from validated dictionary and morphology. |
| Foundation/chat LLMs (Trendyol, Kumru, TURNA, Cosmos, Kanarya, Turkcell, WiroAI, Kocdigital) | No immediate model change; catalogue references only. |
| Mezura, Mizan, TurkBench, Cetvel, TR-MMLU, TrGLUE, KVKK-Bench | General evaluation references, not substitutes for terminology-specific gold data. |

For example, root senses in dentistry, mathematics and botany require contextual disambiguation; periodontitis/periodontal/periodontology are related but not interchangeable. Translation suggestions (clinical attachment loss -> klinik ataşman kaybı) require human approval. Any future embedding comparison must include TR–EN cross-lingual performance, not Turkish-only retrieval scores.

## 5. Datasets and language resources

| Resource | Proposed use | Caveat |
|---|---|---|
| [DergiPark TR–EN Abstracts](https://huggingface.co/datasets/musapeker/dergipark-tr-en-abstracts) | Approx. 166,444 paired metadata records reported; titles, abstracts, keywords, disciplines; bilingual candidate mining. | Reported CC BY-NC-SA 4.0 and per-record journal licenses; verify card and each applicable license; no redistribution/commercial inclusion without clearance. Keywords not necessarily aligned. |
| [UD Turkish BOUN](https://universaldependencies.org/treebanks/tr_boun/index.html) | Approx. 9.7k sentences; morphology and syntax evaluation. | Reported CC BY-SA 4.0; verify version, split and actual license. General text, not scientific gold. |
| [UD Turkish Kenet](https://universaldependencies.org/treebanks/tr_kenet/index.html) | Approx. 18.7k sentences; syntax and lemma evaluation. | Reported CC BY-SA 4.0; verify version, split and license. |
| [METU-Sabancı Treebank](https://web.itu.edu.tr/gulsenc/treebanks.html) | Independent syntax evaluation | Verify access/license and overlap with UD. |
| [Turkish National Corpus](https://www.tnc.org.tr/), [TS Corpus](https://tscorpus.com/), [METU Corpora](https://ii.metu.edu.tr/metu-corpora-research-group) | General-language frequency comparison | Check access, redistribution and frequency export rights. |
| [Turkish NLP Suite](https://github.com/turkish-nlp-suite), [Cosmos](https://huggingface.co/ytu-ce-cosmos/datasets), [TDD](https://data.tdd.ai/) | Discover medical, NER and general datasets | Assess individual dataset relevance/provenance. |
| [OPUS](https://opus.nlpl.eu/), [Tatoeba](https://tatoeba.org/tr/downloads), [Amazon MASSIVE](https://github.com/alexa/massive) | Bilingual and general language comparisons | Per-corpus rights; not scientific equivalence gold. |
| [TR stopwords](https://github.com/ahmetax/trstop) | Candidate filtering | Do not remove words inside valid scientific phrases blindly. |
| [NLI-TR](https://github.com/boun-tabi/NLI-TR) | Semantic relation evaluation | Not term extraction. |
| Trendyol datasets, CC-100, OSCAR | General corpus/training resources | Low priority, scale and provenance issues. |
| InstrucTurca, Turkish-Alpaca, WikiRAG-TR, tr-wiki-qa, turkish-math-186k | General LLM/QA datasets | Low priority; no training plan. |
| SentiTurca, FSMTSAD, HisTR, Ottoman Turkish, multimodal/OCR/sign language, lyrics/poetry/idioms/profanity | Outside immediate scope | No inclusion. |

Additional sources outside seed catalogue:
- [Turkish Biomedical Corpus — trM](https://huggingface.co/datasets/hazal/Turkish-Biomedical-corpus-trM): biomedical corpus candidate, verify actual access, origin and license.
- [Scientific Abstracts Corpus (TULAP)](https://tulap.cmpe.boun.edu.tr/entities/dataset/59a6271e-e41e-4736-9e16-38929d71a55e): reported 35 disciplines; investigate scientific specificity across fields.
- [Hacettepe health sciences corpus research](https://openaccess.hacettepe.edu.tr/items/0709198d-a47b-426d-a76a-36e0c9434da7): reported >7M tokens; methodological reference, not proof of downloadable/reusable corpus.
- [TurkMedNLI](https://physionet.org/content/turkmednli/1.0.0/) ([paper](https://pubmed.ncbi.nlm.nih.gov/40062299/)): medical contextual inference, not direct term extraction; access restrictions and patient privacy require review.
- [KeNet WordNet JS](https://github.com/StarlangSoftware/TurkishWordNet-Js): sense relations and lexical semantic resources; CC BY-SA 4.0 reported for lexical data, independently verify.
- [Stanza Turkish](https://huggingface.co/stanfordnlp/stanza-tr), [Stanza biomedical models](https://stanfordnlp.github.io/stanza/available_biomed_models.html): independent Turkish and English biomedical reference.
- [TurkicNLP](https://github.com/turkic-nlp/turkicnlp): potential future multilingual Turkic support.

Do not download, vendor, train on, or distribute any dataset until provenance, rights, access and intended use are established. The catalogue is a discovery index, not license clearance. Counts and licenses above are reported leads, not pinned artifact assertions.

## 6. Proposed architecture (not approved)

Original document/source offsets -> language-aware segmentation -> existing English NLP OR optional validated Turkish analyzer -> shared candidate engine -> scientific relevance -> lexical and semantic matching -> optional LLM enrichment -> user approval.

Keep exact surface spans, token/lemma mapping and original offsets. Distinguish language, surface, canonical display phrase, inflection, sense and concept ID. Do not globally normalize the manuscript or silently alter unknown terms. Preserve Unicode, Turkish dotted/dotless I and original case for identifiers. Support protected symbols (IL-1β, TGF-β1, COVID-19, 16S rRNA), apostrophe variants, Greek letters, Latin terms, mixed TR/EN segments, and compounds. Keep unknown/ambiguous analyses as candidates with provenance, rather than forcing a lemma. No automatic approval or concept merge.

Expected examples (not actual engine outputs):
| Surface | Canonical candidate |
|---|---|
| osteoklastların | osteoklast |
| periimplantitiste | periimplantitis |
| periodontal ligamentin | periodontal ligament |
| klinik ataşman kaybının | klinik ataşman kaybı |
| diş eti çekilmesinden | diş eti çekilmesi |
| IL-1β'nın | IL-1β |
| TGF-β1'in | TGF-β1 |
| COVID-19'dan | COVID-19 |
| 16S rRNA'nın | 16S rRNA |
| immünohistokimyasal | immünohistokimyasal |

In “ileri derecede alveoler kemik kaybının değerlendirilmesi”, consider alveoler kemik kaybı as a candidate and alveoler kemik / kemik kaybı as nested candidates, with severity/context distinguished. Nested spans do not prove a semantic hierarchy. In “konik ışınlı bilgisayarlı tomografi görüntülerinde pulpa taşlarının prevalansı değerlendirilmiştir”, consider the imaging method, pulpa taşı and prevalans as separate candidate units. Generic terms may be academically relevant but not domain-specific; preserve phrasebank uses.

Candidate relevance may use smoothed log frequency ratio log2((P(t|domain)+epsilon)/(P(t|general)+epsilon)), with comparable tokenization and explicit corpus provenance; frequency alone cannot determine scientific termhood.

Architecture alternatives: own rules (small runtime but high maintenance); Starlang JS adaptation (potential runtime fit, actual fs blocker); TRmorph/WASM (deterministic but integration unproven); Python/Java local reference/service (mature tooling but installation burden). Do not pick a winner before empirical tests. No new production service is authorized.

## 7. Deferred experimental plan

Phase A — isolated inventory and feasibility:
- Freeze a specific TermForge baseline commit; inspect existing Turkish processing and dependency gate before proposing any changes.
- Create code/asset/model/license matrix, pinned commits, hashes, sizes, runtime requirements, transitive dependency audit. Separate research access from redistribution/commercial use.
- Compare current TermForge, Starlang, Zemberek, TRmorph, Turkish spaCy, VNLP and Stanza. Offline research environments only; no user documents sent to third parties.
- Test browser worker compatibility for Starlang and potential WASM route for TRmorph; test initialization, cancellation, memory and no-network behavior. If infeasible, document no-go rather than forcing integration.

Phase B — gold corpus and comparative benchmark:
Proposed initial scale 1,000 manually verified examples: 250 inflections/lemmatization; 200 multiword terms; 150 foreign-origin/OOV scientific words; 150 symbols/abbreviations; 150 contextual ambiguities; 100 hard negatives. This is an initial allocation proposal, not collected data or statistical power justification. Include health/dentistry, biology, engineering, computing, physical sciences and social sciences. Include TR, EN and mixed-language examples and document-level train/dev/holdout separation, deduplication, annotation guidelines, independent reviewers and adjudication. Do not tune on holdout. Avoid overlap with the evaluated analyzers' training data where ascertainable; report unknown contamination.

Measure lemma accuracy, morphological feature accuracy, exact span precision/recall/F1, OOV recall, false merge/split rates, canonical phrase accuracy, source offset integrity, latency (cold/warm), memory, bundle/asset size, offline/privacy behavior, English regression and UX. Report per-domain/category results, uncertainty, denominators and error examples. Set acceptance thresholds before evaluating holdout; require no integrity/privacy regressions and a material improvement over the current baseline. False merges are especially serious; don't optimize recall at the expense of concept integrity.

Phase C — selective adoption recommendation:
Compare empirical outcomes, legal clearance, runtime costs, and maintenance. Recommend only demonstrated improvements; allow no-adoption result. No embedding swap, mandatory dependency, data schema migration or production refactor without explicit owner approval. If an optional asset is warranted, investigate user-initiated/consented download and local storage; no model binaries added to repository by default.

## 8. Backlog and explicit stop condition

- [ ] Reverify baseline and source licenses.
- [ ] Isolated Starlang browser feasibility.
- [ ] Zemberek/TRmorph morphology reference comparison.
- [ ] Turkish spaCy/Stanza/VNLP syntactic comparison.
- [ ] Cross-disciplinary gold dataset and independent holdout.
- [ ] Scientific corpus and bilingual candidate-mining feasibility, subject to rights.
- [ ] Optional BERTurk/contextual models, WordNet, translation and retrieval only if earlier evidence warrants.
- [ ] Owner decision: adopt selected components, defer, or reject.

All boxes intentionally unchecked. This PR preserves the research for future consideration only. Do not treat it as a Google AI Studio implementation prompt or merge instruction. Suggested future methodology: brainstorming, relevant research skills, six-cycle iterative refinement with recorded assumptions, counterexamples, independent verification and final scope review. No such cycles or benchmarks are claimed completed here.
