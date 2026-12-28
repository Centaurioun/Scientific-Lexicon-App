# TF-RESEARCH-03 — Scientific Embedding Training & Dataset Engineering

Date: 2026-12-03
Status: DEFERRED RESEARCH / REFERENCE ONLY. No implementation, training, download, or merge authorization.
Related research: [TF-RESEARCH-02, open draft PR #1](https://github.com/Centaurioun/Scientific-Lexicon-App/pull/1).
Purpose: preserve the subsequent embedding adaptation discussion and review of eight Kaggle tabs as an independently reviewable research record. Selective adoption requires a later explicit owner decision.

## 1. Research hypothesis and boundaries

A domain-adapted multilingual embedding model might improve scientific term matching, Turkish inflection invariance, TR–EN concept equivalence, and discrimination between scientifically related but non-equivalent terms. This is a testable hypothesis, not a measured improvement or guarantee.

Keep three tasks distinct:
- Morphology: inflection, derivation, lemmatization, protected scientific identifiers.
- Extraction: exact source spans, nested multiword term candidates, POS and syntactic context.
- Concept matching: cross-lingual equivalence, sense disambiguation, semantic retrieval and relation classification.

A sentence embedding does not inherently produce term boundaries or typed hierarchical relations. Do not conflate shared roots, semantic similarity, synonyms, translation equivalents or scientific ontology relations. Use rules and/or token classification for extraction; consider a dedicated relation classifier or reranker for relations. The proposed components Morph, Extract, Embed and Relations are conceptual roles, not four mandatory neural models.

### Model adaptation alternatives

| Candidate | Experiment | Constraints |
|---|---|---|
| Current Gemini Embedding 2 provider, if confirmed in deployed baseline | Frozen reference model | API cost/privacy/model version; verify current API and provider configuration. |
| Gemini Embedding 2 + learned projection/metric adapter | Train small transformation on frozen API vectors, e_TF = f_theta(e_Gemini); optionally pairwise reranker | Does not fine-tune Gemini itself or recover lost token information; remains API-dependent; verify provider terms permitting training on outputs and storage before proceeding. |
| Original open-weight EmbeddingGemma family model | Local/open-weight reference | Pin exact model revision, license, architecture, dimensions, inference runtime and hardware requirements. |
| Fine-tuned EmbeddingGemma candidate | Contrastive or parameter-efficient adaptation with appropriate training objective | Requires independent data clearance and benchmark. Local browser deployment is not established. |
| Hybrid lexical/morphology + embedding + optional reranking | Joint system comparison against current baseline | Separate component ablations; retain source offsets and user approval. |

Prior discussion identified Gemini Embedding 2 and an EmbeddingGemma 2 candidate (https://huggingface.co/google/embeddinggemma-2) as possible research leads. Verify actual model availability, exact model card and license, official tuning support and terms before relying on model-specific claims. Direct Gemini Embedding 2 weight tuning is not assumed available. See official documentation https://ai.google.dev/gemini-api/docs/embeddings and https://gemma.ai/models/embeddinggemma/fine-tuning/. No model weights or API outputs were obtained or trained in this study.

Do not swap existing embeddings, compare incompatible vector spaces, or re-embed user libraries without explicit approval, versioned indexes, rollback and migration plan. If a local model is later qualified, prefer optional user-consented downloading and cache; do not add model binaries to the repository by default.

## 2. Kaggle inventory (eight open tabs)

Research snapshot from accessible Kaggle data cards and visible file previews on 2026-12-03. Counts and licenses are reported by the publishers; no complete raw data files were downloaded or statistically audited. Priorities are task-fit judgments, not measured model scores or legal clearance. Kaggle usability scores are not data accuracy measures.

| Dataset | Reported scope / format | Declared license | Proposed role / priority |
|---|---|---|---|
| [Turkish words-roots-suffixes](https://www.kaggle.com/datasets/merfarukyce/turkish-words) | ~18,000 rows, CSV, 426.04 KB; word/root/suffixes | MIT | High-priority morphology lead; validated inflection pairs for embeddings; never use raw roots as canonical scientific concepts. |
| [MedTurkQuAD](https://www.kaggle.com/datasets/incidelen/medturkquad) | 8,200 QA pairs, 875 paragraphs, 618 source articles (110 Wikipedia, 508 medical theses); 14.72 MB across four JSON files | CC BY-NC-ND 4.0 | High scientific retrieval value; rights blocker for downstream training/distribution until clarified. |
| [TDK Turkish Dictionary](https://www.kaggle.com/datasets/meyupy/tdk-turkish-dictionary) | Card: 99,203 words/idioms/proverbs; CSV + JSON, 11.48 MB | Apache 2.0 (Kaggle declaration) | High lexical/definition/sense-disambiguation potential, conditional on original TDK rights and count reconciliation. |
| [Turkish Syntax & Sentence Analysis Dataset 2.7M](https://www.kaggle.com/datasets/hakanttkar/turkish-syntax-and-sentence-analysis-dataset-2-7m) | 2,764,497 claimed examples, 1.03 GB ChatML JSONL | Card prose CC BY-NC 4.0; license field CC BY-NC-SA 4.0 | Medium/conditional: mostly sentence QA/5W1H; sampled quality audit before consideration. |
| [Turkish Grammar MMLU](https://www.kaggle.com/datasets/suayptalha/turkish-grammer-mmlu) | 3,700 MCQs, 28 subjects, 1.66 MB CSV, one train split | MIT (declared) | Evaluation lead for grammar/editorial models, not primary embedding training. Source question rights must be checked. |
| [NER Dataset (Turkish)](https://www.kaggle.com/datasets/akay16/ner-datasetturkish) | 18,000 train, 1,000 dev, 1,000 test examples, CSV/CoNLL/spaCy; 19.98 MB | MIT (Kaggle), upstream license discrepancy | General entity span recognition and negative categories; no scientific-specific annotation. |
| [Turkish Stopwords](https://www.kaggle.com/datasets/nezahatkk/tr-trke-stopwords-turkish) | 504 words, 7.69 KB JSON | Apache 2.0 (declared) | Candidate ranking/filtering reference after cleanup; not embedding training. |
| [Turkish Idioms and Proverbs](https://www.kaggle.com/datasets/emreokcular/turkish-idioms-and-proverbs) | ~6,800 records from preview histogram, 2.42 MB CSV | Other (specified in description) | Low priority; possible non-scientific multiword negatives, not an academic phrasebank. TDK rights unresolved. |

## 3. Detailed findings and observed failure cases

### 3.1 Roots and suffixes

Observed preview rows: yumurtalar -> yumurta + lar; yanımızda -> yan + ımızda; arkadaşları -> arkadaş + ları; parçalarını -> parça + larını; salatalıklarımda -> salatalık + larımda; kardeşinin -> kardeş + inin; demirini -> demir + ini.

Important task mismatch: öğretmende -> öğret, karıştırmıştı -> kar, oluşturacak -> ol, kapatacaksın -> kap. These may reflect a root-oriented objective, but are not appropriate lemma targets for preserving derivationally distinct terms (öğretmen, karıştırmak, oluşturmak, kapatmak). A further ambiguity: dersin -> ders + in can be a noun or verbal form depending on context. Preview includes 17,937 unique word values, null suffixes in ~12% of preview statistics despite the card saying no missing values; empty suffix may be legitimate. Do not treat an absent suffix as automatically corrupt. Verify normalization and actual row counts.

Use a separate inflection-only mapping with context, morphosyntactic features, canonical lemma, derivational relations and ambiguity labels. Cross-check Zemberek, Starlang, TRmorph and independent human adjudication. Agreement is weak supervision, not gold. Only validated equivalence pairs become embedding positives.

### 3.2 MedTurkQuAD

[Research paper](https://doi.org/10.1109/IDAP64064.2024.10711128), reported IEEE IDAP 2024: Incidelen and Aydoğan, Developing Question-Answering Models in Low-Resource Languages: A Case Study on Turkish Medical Texts Using Transformer-Based Approaches.
[Hugging Face lead](https://huggingface.co/datasets/incidelen/MedTurkQuAD).

Reported splits:
| Split | Paragraphs | QA pairs |
|---|---:|---:|
| Train | 700 | 6,560 |
| Validation | 87 | 820 |
| Test | 88 | 820 |

Use potential: question–passage retrieval, medical context, term-definition candidates, answer-span leads and bilingual/Latin synonyms. Example proposed record: apse / abscess / abscessus, with inflammation, edema and redness as related but not equivalent. This example is illustrative; validate terminology, actual source span and context before use. QA labels do not automatically constitute verified concept IDs. Preserve document/source-level splits and check duplicate passages.

CC BY-NC-ND 4.0 and source thesis/Wikipedia rights require review for specific proposed uses. Noncommercial research access does not automatically authorize commercial training, derived dataset redistribution or weight release. Do not train or distribute on this source until clearance. No blanket claim that all private training is prohibited or that trained weights are necessarily adaptations.

### 3.3 TDK dictionary

Based on the 12th edition, derived from https://github.com/ogun/guncel-turkce-sozluk. CSV fields madde and anlamlar; multiple meanings separated by a pipe, homonyms distinguished with Roman numerals. Card reports 99,203 entries; displayed CSV statistics show 50,976 unique headwords and 49,006 unique meanings. Different counting units, preview aggregation, or file variants may explain this; not verified. Apache label cannot establish uploader's right to sublicense TDK content.

Potential tasks: definition–word retrieval, spelling, general lexical baseline, sense-aware hard negatives, distinctions among root in dentistry, botany, mathematics and linguistics. Avoid equating all dictionary senses or importing generic definitions as scientific authority. Check upstream license and source rights before processing.

### 3.4 Syntax and sentence analysis 2.7M

[Hugging Face lead](https://huggingface.co/datasets/bysismo/Temel-cumle-analizi-2.7M-instruction). ChatML messages with system/user/assistant; predominantly synthetic sentence QA, SVO/5W1H-style information extraction rather than a fully annotated morphological/dependency treebank. Data card claims verified samples but a visible preview example asks whether one of two distinct meeting participants was the other, and labels it yes. This is a specific semantic label-quality concern, not a measured dataset-wide error rate. Another card example asks who someone met and supplies the other participant, showing a valid task type.

Before considering any licensed subset: stratify by question type/template; sample label validity, repeated source sentences, generated template families, exact/near duplication, train/test leakage, domain transfer to scientific Turkish, and class balance. No full 2.7M ingestion. Resolve CC BY-NC vs CC BY-NC-SA discrepancy in writing.

### 3.5 Grammar MMLU

[Upstream HF](https://huggingface.co/datasets/turkish-db/turkish-grammar-mmlu); original question source https://www.edebiyatogretmeni.org/. Fields source, subject, question, choices (five), answer (0–4). Topics include word structure, nouns/adjectives, syntax and expression errors. One split only: establish independently frozen evaluation split/source grouping; check prior exposure and source rights. Use as auxiliary QA/editorial regression, not a direct measure of embedding retrieval or scientific term F1. No training on the intended evaluation holdout.

### 3.6 NER

Uploader explicitly states they reformatted upstream [Turkish-Wiki-NER-Dataset](https://github.com/turkish-nlp-suite/Turkish-Wiki-NER-Dataset). Prior review found upstream CC BY-SA 4.0 vs Kaggle MIT; reverify exact upstream release and use original rights as authoritative. Labels include PERSON, ORG, GPE, LOC, DATE, PRODUCT, QUANTITY, PERCENT, LAW, WORK_OF_ART and other general categories. No scientific taxonomy as supplied.

Scientific extension examples (proposed, not present): DISEASE, ANATOMICAL_STRUCTURE, BIOMOLECULE, CHEMICAL_COMPOUND, SCIENTIFIC_METHOD, STATISTICAL_CONCEPT, MATERIAL, BIOLOGICAL_PROCESS. General NER is distinct from term extraction; entities may also be legitimate scientific terms. Use general data for auxiliary span learning or controlled comparison only, if rights allow.

### 3.7 Stopwords

Observed mojibake/nonstandard variants: kanýmca, kýrk, nasýl, iţte. Also includes content-sensitive words such as iki, ile, ilgili, kaynak, hiç and neden. Normalize encoding deliberately, deduplicate and audit entries; retain source text. Never remove tokens globally before embedding or extraction. Examples requiring protected spans: kanser ile ilişkili fibroblastlar; tedavi öncesi ve sonrası; iki yönlü varyans analizi; hastalık ile ilişkili olmayan faktörler. Negation and quantification carry meaning. Use controlled scoring/boundary features, not destructive filtering.

### 3.8 Idioms and proverbs

TDK endpoint origin; uploader warns of omissions/errors. Fields include soz_id, sozum, atara, anlami, anahtar, turu2, gosterim_tarihi. Low priority; may help evaluate false positives on non-scientific fixed expressions, but unrelated to TermForge academic phrasebank. Verify original rights and exact count.

## 4. Additional leads and linkage to TF-RESEARCH-02

- [Turkish 675K Morphological Word Segmentation](https://huggingface.co/datasets/bysismo/Turkish_675k_Morfolojik_Kelime): prior review noted a 67,800-example listing despite 675K title. Verify actual version/count, annotation and noncommercial restrictions.
- 100K TDK & Morphological DNA, [publisher catalogue](https://huggingface.co/bysismo/datasets): reported ~98,100 records. Lead only, not audited; investigate overlap, TDK provenance, licenses and root-vs-lemma quality.
- [Awesome Turkish Datasets](https://github.com/bilalabic/awesome-turkish-datasets): discovery catalogue, not independent validation.
- [DergiPark TR–EN Abstracts](https://huggingface.co/datasets/musapeker/dergipark-tr-en-abstracts): bilingual scientific titles, abstracts and keywords. Noncommercial/share-alike and per-source rights caveats in TF-RESEARCH-02.
- [UD Turkish BOUN](https://universaldependencies.org/treebanks/tr_boun/index.html), [UD Turkish Kenet](https://universaldependencies.org/treebanks/tr_kenet/index.html): morphology/POS/syntax reference evaluation.
- [TurkMedNLI](https://physionet.org/content/turkmednli/1.0.0/): clinical inference, not direct term-equivalence gold; access and privacy conditions.
- Scientific Abstracts Corpus, Turkish Biomedical Corpus, TNC, TS Corpus, KeNet, Starlang/Zemberek/TRmorph, Turkish spaCy/Stanza and Helsinki translation: see TF-RESEARCH-02 for original resource links and restrictions.

## 5. Proposed training data engineering

Use a separate research workspace for data preparation/training. Kaggle Notebooks may be suitable for public/disclosure-cleared research data and small GPU experiments if current resource limits, terms and hardware support permit; not approved for private manuscripts or clinical data. Do not assume unlimited/free training or any exact GPU quota.

Pipeline: source registry and rights check -> immutable licensed snapshot/hash -> normalization with original offsets -> weak candidate generation -> deduplication/source clustering -> human review -> task-specific data views -> frozen development and holdout -> compare models -> evaluate deployment and rights -> owner decision.

Required dataset registry: origin, version/date, source URL, license text, permitted uses, consent/privacy, upstream artifacts, transformation history, sample provenance, domain/language, split, annotation method and confidence. No unlicensed source use merely because it is downloadable. No data or model binaries committed to the app repo.

Illustrative, unverified schema (not a real approved training record):
```json
{
  "concept_id": "TF-DENT-0001",
  "domain": "periodontology",
  "canonical_tr": "alveoler kemik kaybı",
  "canonical_en": "alveolar bone loss",
  "morphological_variants": [
    "alveoler kemik kaybının",
    "alveoler kemik kaybından",
    "alveoler kemik kaybında"
  ],
  "broader_concepts": ["kemik kaybı"],
  "related_concepts": ["periodontitis", "klinik ataşman kaybı"],
  "non_equivalent_concepts": ["alveoler kemik yoğunluğu", "alveoler kemik kazanımı"],
  "verification_status": "pending"
}
```

Training views:
- Morph: token in context -> lemma, inflection vs derivation, POS, morphology, unknown/ambiguous; rule baselines vs trained model.
- Extract: original text -> labeled character spans, nested candidates, qualifiers, negative spans, discipline. For “ileri derecede alveoler kemik kaybının değerlendirilmesi”, distinguish canonical term from severity and action; do not infer ontology edges from nesting alone.
- Embed equivalence: anchor, validated positives (inflection/translation/sense), hard negatives (similar but non-equivalent), relation labels and source provenance. Use TR–TR, EN–EN, TR–EN and mixed language. Preserve symbols, negation, specificity, severity and derivation.
- Retrieval: query + relevant evidence + hard-negative passages. A related concept can be a legitimate retrieval positive while an equivalence negative; do not indiscriminately push related concepts apart.
- Relations/reranking: equivalence, broader/narrower, related, distinct, ambiguous. Use typed labels and directional tests, not cosine similarity as ontology proof.

Example contrastive anchor: alveoler kemik kaybının; positives alveoler kemik kaybı, alveolar bone loss; equivalence hard negatives alveoler kemik kazanımı, klinik ataşman kaybı, alveoler kemik yoğunluğu. Validate sense and relation before labeling. Avoid false negatives in in-batch training (e.g. multiple aliases of one concept).

Candidate methods: frozen-vector metric learning/projection; contrastive bi-encoder tuning, optional PEFT/LoRA if supported; lexical/morphology hybrid; reranker/relationship head. Compare small pilot against untuned controls; consider learning curves and loss of general capability before scaling. Training quantity proposals only: 1k–5k pilot pairs, 10k–50k initial adaptation, 100k–500k expansion only if benefit/data quality justify; million-scale is not a requirement. These are not power estimates or datasets already available.

## 6. Evaluation and acceptance

Before training, pin current TermForge baseline and confirm actual embedding provider and constraints. Design source/document and concept-family grouped splits with domain and language stratification; split before synthetic augmentation and hard-negative mining; deduplicate near matches and aliases across splits. Reserve separate independent gold holdout; never tune on it. Distinguish in-domain and unseen-concept/disciplines performance. Account for potential pretrained-model exposure to public benchmarks. Use rights-cleared independent expert annotations and adjudication; report inter-annotator agreement and denominators.

Compare frozen current provider, current provider + adapter, open-weight base, fine-tuned open-weight model, lexical/morphology baseline and hybrid; component ablations. Use identical held-out queries, corpus and retrieval policy as appropriate, repeat seeds, confidence intervals and failure cases. Report:
- Exact span precision/recall/F1 and nested span handling; lemma and canonical phrase accuracy; offset integrity.
- Equivalence precision/recall/F1, false merge/split, ambiguous/sense errors, OOV and identifier preservation.
- Cross-lingual Recall@k, MRR, nDCG for appropriate relevance labels; related vs equivalent separation and relation classifier metrics.
- General English and Turkish regression; per-domain performance, calibration and abstention.
- Latency, memory, asset size, training cost, runtime/API costs, browser/local feasibility, privacy, reproducibility and licensing.

Set acceptance thresholds and cost/privacy constraints before holdout access. Require demonstrable improvement over current baseline, no material integrity/privacy regressions and explicit owner approval. No fixed score guarantees. No automatic conceptual merge or terminology approval.

## 7. Deferred backlog / stop condition

- [ ] Reverify source/model versions, provider terms and all upstream licenses; document no-go sources.
- [ ] Audit raw data counts, schemas, provenance, label quality, duplication and scientific domain coverage using permission-cleared samples.
- [ ] Compare morphological reference tools from TF-RESEARCH-02; curate validated inflection pairs.
- [ ] Establish expert gold benchmarks independent of training, with source and concept-group splits.
- [ ] Evaluate frozen baselines and a small adapter/fine-tuning pilot if cleared.
- [ ] Compare extraction, equivalence and retrieval separately; test hybrid/reranker ablations.
- [ ] Assess model export, browser/worker/optional-download feasibility and model-versioned cache/index design.
- [ ] Owner decision: adopt selected results, defer or reject.

All items intentionally unchecked. This is documentation only. No training, code changes, dependency additions, model or corpus downloads, or license clearance performed. No autonomous execution or merge instruction. Keep as a separate open draft PR so this work is independently reviewable from TF-RESEARCH-02.
