'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ChangePayload } from '@/domain/changes';
import type { Concept, Expression, LibrarySnapshot } from '@/domain/schema';

interface CurationPanelProps {
  snapshot: LibrarySnapshot;
  disabled: boolean;
  onPropose: (payload: ChangePayload) => Promise<void>;
}

export function CurationPanel({ snapshot, disabled, onPropose }: CurationPanelProps) {
  const [conceptId, setConceptId] = useState(snapshot.concepts[0]?.id ?? '');
  const [expressionId, setExpressionId] = useState(snapshot.expressions[0]?.id ?? '');
  const [targetConceptId, setTargetConceptId] = useState(snapshot.concepts[1]?.id ?? '');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [decisionMemoryEnabled, setDecisionMemoryEnabled] = useState(false);
  const [decisionQuery, setDecisionQuery] = useState('');
  const [decisionScope, setDecisionScope] = useState('');
  const [decisionLanguage, setDecisionLanguage] = useState<'en' | 'tr'>('en');
  const [decisionAction, setDecisionAction] = useState<'accept' | 'reject' | 'skip' | 'defer'>('defer');
  const [decisionReason, setDecisionReason] = useState('');
  const [evidenceType, setEvidenceType] = useState('user-review');
  const [evidenceTargetKind, setEvidenceTargetKind] = useState<'concept-metadata' | 'expression' | 'relation' | 'domain-profile'>('concept-metadata');
  const [evidenceRelationId, setEvidenceRelationId] = useState('');
  const [evidenceProfileId, setEvidenceProfileId] = useState('');
  const [claimSummary, setClaimSummary] = useState('');
  const [sourceLabel, setSourceLabel] = useState('');
  const [referenceKey, setReferenceKey] = useState('');
  const [sourceDigest, setSourceDigest] = useState('');
  const [rightsStatus, setRightsStatus] = useState('user-authored');
  const [relationKind, setRelationKind] = useState<'broader' | 'related'>('related');
  const [profileName, setProfileName] = useState('');
  const [profileDescription, setProfileDescription] = useState('');
  const [profileTags, setProfileTags] = useState('');
  const [lifecycle, setLifecycle] = useState<'active' | 'archived' | 'deprecated'>('archived');
  const [acknowledgeProtected, setAcknowledgeProtected] = useState(false);

  useEffect(() => {
    const nextConceptId = snapshot.concepts.some((concept) => concept.id === conceptId)
      ? conceptId
      : snapshot.concepts[0]?.id ?? '';
    const nextTargetConceptId = snapshot.concepts.some((concept) => concept.id === targetConceptId && concept.id !== nextConceptId)
      ? targetConceptId
      : snapshot.concepts.find((concept) => concept.id !== nextConceptId)?.id ?? '';
    if (nextConceptId !== conceptId) setConceptId(nextConceptId);
    if (nextTargetConceptId !== targetConceptId) setTargetConceptId(nextTargetConceptId);
    if (!snapshot.expressions.some((expression) => expression.id === expressionId && expression.conceptId === nextConceptId)) {
      setExpressionId(snapshot.expressions.find((expression) => expression.conceptId === nextConceptId)?.id ?? '');
    }
  }, [snapshot.concepts, snapshot.expressions, conceptId, expressionId, targetConceptId]);

  const concepts = useMemo(() => [...snapshot.concepts].sort((a, b) => a.id.localeCompare(b.id)), [snapshot.concepts]);
  const expressions = useMemo(() => snapshot.expressions.filter((e) => e.conceptId === conceptId), [snapshot.expressions, conceptId]);
  const concept = snapshot.concepts.find((c) => c.id === conceptId);
  const expression = expressions.find((e) => e.id === expressionId) ?? expressions[0];
  const relatedRecords = snapshot.relations.filter((r) => r.fromConceptId === conceptId || r.toConceptId === conceptId);
  const selectedRelationId = relatedRecords.some((relation) => relation.id === evidenceRelationId)
    ? evidenceRelationId
    : relatedRecords[0]?.id ?? '';
  const relationFromConceptId = relationKind === 'broader' ? targetConceptId : conceptId;
  const relationToConceptId = relationKind === 'broader' ? conceptId : targetConceptId;
  const duplicateRelationExists = snapshot.relations.some((relation) =>
    relation.status === 'active' && relation.kind === relationKind &&
    relation.fromConceptId === relationFromConceptId && relation.toConceptId === relationToConceptId,
  );
  const selectedProfileId = snapshot.domainProfiles.some((profile) => profile.id === evidenceProfileId)
    ? evidenceProfileId
    : snapshot.domainProfiles[0]?.id ?? '';
  const evidenceTargetId = evidenceTargetKind === 'expression'
    ? expression?.id
    : evidenceTargetKind === 'relation'
      ? selectedRelationId
      : evidenceTargetKind === 'domain-profile'
        ? selectedProfileId
        : concept?.id;
  const evidenceRecords = snapshot.evidence.filter((ev) => ev.targetKind === evidenceTargetKind && ev.targetId === evidenceTargetId);
  const activeAssertions = snapshot.assertions.filter((a) => a.expressionId === expression?.id && a.status === 'active');
  const scopedDecisions = decisionMemoryEnabled && decisionQuery.trim()
    ? snapshot.decisions.filter((d) => d.status === 'active' && (d.conceptId === null || d.conceptId === concept?.id) && d.normalizedKey === decisionQuery.trim().toLocaleLowerCase() && d.domainScope === decisionScope.trim() && d.language.kind === 'language' && d.language.tag === decisionLanguage)
    : [];

  const propose = async (ops: ChangePayload['ops']) => {
    setError('');
    setNotice('');
    try {
      await onPropose({
        schemaVersion: 2,
        libraryGeneration: snapshot.libraryGeneration,
        batchId: crypto.randomUUID(),
        baseLibraryRevision: snapshot.libraryRevision,
        ops,
      });
      setNotice('Change prepared for review. Nothing is applied until approval.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to prepare reviewed change.');
    }
  };

  const baseOp = () => ({ opId: crypto.randomUUID() });

  return (
    <section className="panel" aria-labelledby="curation-panel-heading">
      <p className="status-label">CURATION &amp; EVIDENCE</p>
      <h2 id="curation-panel-heading">Reviewed lifecycle and evidence</h2>
      <p className="muted small">Every action creates a preview and requires explicit approval through the existing change gateway.</p>
      {error && <div className="banner banner-warning" role="alert">{error}</div>}
      {notice && <div className="banner" role="status">{notice}</div>}
      <div className="grid-two">
        <label>Concept<select className="select" value={conceptId} onChange={(e) => { const id = e.target.value; setConceptId(id); setExpressionId(snapshot.expressions.find((expr) => expr.conceptId === id)?.id ?? ''); }} disabled={disabled}>{concepts.map((c) => <option key={c.id} value={c.id}>{c.id} · {c.lifecycleStatus}</option>)}</select></label>
        <label>Expression<select className="select" value={expressionId} onChange={(e) => setExpressionId(e.target.value)} disabled={disabled}>{expressions.map((e) => <option key={e.id} value={e.id}>{e.text} · {e.lifecycleStatus}</option>)}</select></label>
      </div>

      <h3>Lifecycle</h3>
      <div className="form-actions">
        {concept && concept.lifecycleStatus !== 'merged' && <button className="btn" type="button" disabled={disabled} onClick={() => void propose([{ kind: 'setConceptLifecycle', ...baseOp(), id: concept.id, expectedRevision: concept.revision, lifecycleStatus: concept.lifecycleStatus === 'active' ? 'archived' : 'active', reactivateExpressionIds: concept.lifecycleStatus === 'active' ? [] : snapshot.expressions.filter((e) => e.conceptId === concept.id && e.lifecycleStatus !== 'active').map((e) => e.id), acknowledgeProtectedImpact: acknowledgeProtected }])}>{concept.lifecycleStatus === 'active' ? 'Archive concept' : 'Reactivate concept and expressions'}</button>}
        {expression && <><select className="select" value={lifecycle} onChange={(e) => setLifecycle(e.target.value as typeof lifecycle)} disabled={disabled}><option value="active">active</option><option value="deprecated">deprecated</option><option value="archived">archived</option></select><button className="btn" type="button" disabled={disabled} onClick={() => { const parent = snapshot.concepts.find((c) => c.id === expression.conceptId); if (!parent) return; void propose([{ kind: 'setExpressionLifecycle', ...baseOp(), id: expression.id, expectedRevision: expression.revision, expectedConceptRevision: parent.revision, lifecycleStatus: lifecycle, acknowledgeProtectedImpact: acknowledgeProtected }]); }}>Set expression lifecycle</button></>}
      </div>
      <label className="row-inline"><input type="checkbox" checked={acknowledgeProtected} onChange={(e) => setAcknowledgeProtected(e.target.checked)} disabled={disabled} /> Acknowledge protected-expression impact where applicable</label>
      <div className="form-actions">
        {expression && concept && targetConceptId && targetConceptId !== concept.id && <button className="btn" type="button" disabled={disabled} onClick={() => { const target = snapshot.concepts.find((c) => c.id === targetConceptId); if (!target) return; void propose([{ kind: 'moveExpression', ...baseOp(), expressionId: expression.id, expectedExpressionRevision: expression.revision, fromConceptId: concept.id, expectedFromConceptRevision: concept.revision, toConceptId: target.id, expectedToConceptRevision: target.revision, acknowledgeProtectedImpact: acknowledgeProtected }]); }}>Move expression to selected target</button>}
        {concept && targetConceptId && targetConceptId !== concept.id && <button className="btn" type="button" disabled={disabled} onClick={() => { const target = snapshot.concepts.find((c) => c.id === targetConceptId); if (!target) return; void propose([{ kind: 'mergeConcepts', ...baseOp(), sourceConceptId: concept.id, expectedSourceRevision: concept.revision, targetConceptId: target.id, expectedTargetRevision: target.revision, duplicateStrategy: 'keep-distinct', acknowledgeProtectedImpact: acknowledgeProtected }]); }}>Merge selected concept into target (keep homonyms distinct)</button>}
        {expression && activeAssertions.map((assertion) => <button key={assertion.id} className="btn" type="button" disabled={disabled} onClick={() => void propose([{ kind: 'revokeAssertion', ...baseOp(), assertionId: assertion.id, expressionId: expression.id, expectedExpressionRevision: expression.revision, reason: 'Revoked in Library workspace after explicit review.' }])}>Revoke user assertion {assertion.id.slice(0, 8)}</button>)}
      </div>

      <h3>Relations and profiles</h3>
      <div className="grid-two">
        <label>Relation target<select className="select" value={targetConceptId} onChange={(e) => setTargetConceptId(e.target.value)} disabled={disabled}>{concepts.filter((c) => c.id !== conceptId).map((c) => <option key={c.id} value={c.id}>{c.id}</option>)}</select></label>
        <label>Relation type<select className="select" value={relationKind} onChange={(e) => setRelationKind(e.target.value as typeof relationKind)} disabled={disabled}><option value="related">related</option><option value="broader">broader</option></select></label>
      </div>
      <button className="btn" type="button" disabled={disabled || !concept || !targetConceptId || duplicateRelationExists} onClick={() => { const now = new Date().toISOString(); void propose([{ kind: 'upsertRelation', ...baseOp(), expectedRecord: null, relation: { id: crypto.randomUUID(), kind: relationKind, fromConceptId: relationFromConceptId, toConceptId: relationToConceptId, evidenceIds: [], status: 'active', createdAt: now, updatedAt: now } }]); }}>Create relation</button>
      {relatedRecords.map((relation) => <div className="row-inline" key={relation.id}><span>{relation.kind}: {relation.fromConceptId} → {relation.toConceptId} ({relation.status})</span>{relation.status === 'active' && <button className="btn btn-sm" type="button" disabled={disabled} onClick={() => void propose([{ kind: 'setRelationStatus', ...baseOp(), id: relation.id, status: 'archived', expectedRecord: relation }])}>Archive relation</button>}</div>)}
      <div className="grid-two">
        <label>Domain or journal profile name<input className="input" value={profileName} onChange={(e) => setProfileName(e.target.value)} disabled={disabled} /></label>
        <label>Profile tags (comma separated)<input className="input" value={profileTags} onChange={(e) => setProfileTags(e.target.value)} disabled={disabled} /></label>
      </div>
      <label>Profile description<textarea className="input" rows={3} value={profileDescription} onChange={(e) => setProfileDescription(e.target.value)} disabled={disabled} /></label>
      <button className="btn" type="button" disabled={disabled || !profileName.trim()} onClick={() => { const now = new Date().toISOString(); void propose([{ kind: 'upsertDomainProfile', ...baseOp(), expectedRevision: null, profile: { id: crypto.randomUUID(), revision: 0, name: profileName.trim(), description: profileDescription, domainTags: profileTags.split(',').map((v) => v.trim()).filter(Boolean), linkedEditorialProfileId: null, linkedEditorialWorkspaceGeneration: null, status: 'active', evidenceIds: [], createdAt: now, updatedAt: now } }]); }}>Create domain profile</button>
      {snapshot.domainProfiles.map((profile) => <div key={profile.id} className="row-inline"><span>{profile.name} · {profile.status} · r{profile.revision}</span>{profile.status === 'active' && <button className="btn btn-sm" type="button" disabled={disabled} onClick={() => void propose([{ kind: 'setDomainProfileStatus', ...baseOp(), id: profile.id, expectedRevision: profile.revision, status: 'archived' }])}>Archive profile</button>}</div>)}

      <h3>Evidence Ledger</h3>
      <div className="grid-two">
        <label>Claim target kind<select className="select" value={evidenceTargetKind} onChange={(e) => setEvidenceTargetKind(e.target.value as typeof evidenceTargetKind)} disabled={disabled}><option value="concept-metadata">concept metadata</option><option value="expression">expression</option><option value="relation">relation</option><option value="domain-profile">domain profile</option></select></label>
        <label>Evidence type<select className="select" value={evidenceType} onChange={(e) => setEvidenceType(e.target.value)} disabled={disabled}>{['observed-source','user-review','staged-import','reviewed-enrichment','external-citation-metadata','expert-review-designation'].map((v) => <option key={v}>{v}</option>)}</select></label>
      </div>
      {evidenceTargetKind === 'relation' && <label>Evidence relation<select className="select" value={selectedRelationId} onChange={(e) => setEvidenceRelationId(e.target.value)} disabled={disabled}>{relatedRecords.map((relation) => <option key={relation.id} value={relation.id}>{relation.id} · {relation.status}</option>)}</select></label>}
      {evidenceTargetKind === 'domain-profile' && <label>Evidence domain profile<select className="select" value={selectedProfileId} onChange={(e) => setEvidenceProfileId(e.target.value)} disabled={disabled}>{snapshot.domainProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} · {profile.status}</option>)}</select></label>}
      <div className="grid-two">
        <label>Source label<input className="input" value={sourceLabel} onChange={(e) => setSourceLabel(e.target.value)} disabled={disabled} /></label>
        <label>External reference key<input className="input" value={referenceKey} onChange={(e) => setReferenceKey(e.target.value)} disabled={disabled} /></label>
      </div>
      <label>Claim summary<textarea className="input" rows={2} value={claimSummary} onChange={(e) => setClaimSummary(e.target.value)} disabled={disabled} /></label>
      <div className="grid-two">
        <label>Source digest (optional SHA-256)<input className="input" value={sourceDigest} onChange={(e) => setSourceDigest(e.target.value)} disabled={disabled} /></label>
        <label>Rights status<select className="select" value={rightsStatus} onChange={(e) => setRightsStatus(e.target.value)} disabled={disabled}>{['project-synthetic','user-authored','external-metadata-only','unknown'].map((v) => <option key={v}>{v}</option>)}</select></label>
      </div>
      <p className="muted small">Store source labels, digests, and citation keys only. Do not put retained source text or full prompts here.</p>
      <button className="btn" type="button" disabled={disabled || !evidenceTargetId || !claimSummary.trim() || !sourceLabel.trim()} onClick={() => { if (!evidenceTargetId) return; const now = new Date().toISOString(); void propose([{ kind: 'recordEvidence', ...baseOp(), evidence: { id: crypto.randomUUID(), targetKind: evidenceTargetKind, targetId: evidenceTargetId, evidenceType: evidenceType as 'observed-source' | 'user-review' | 'staged-import' | 'reviewed-enrichment' | 'external-citation-metadata' | 'expert-review-designation', claimSummary: claimSummary.trim(), sourceLabel: sourceLabel.trim(), sourceDigest: sourceDigest.trim() || null, referenceKey: referenceKey.trim() || null, policyVersion: null, rightsStatus: rightsStatus as 'project-synthetic' | 'user-authored' | 'external-metadata-only' | 'unknown', status: 'active', supersededById: null, createdAt: now, updatedAt: now } }]); }}>Record reviewed evidence</button>
      {evidenceRecords.map((record) => <div key={record.id} className="row-inline"><span>{record.evidenceType}: {record.claimSummary} · {record.status} · {record.sourceLabel}</span>{record.status === 'active' && <button className="btn btn-sm" type="button" disabled={disabled} onClick={() => void propose([{ kind: 'setEvidenceStatus', ...baseOp(), id: record.id, status: 'revoked', supersededById: null, expectedRecord: record }])}>Revoke evidence</button>}</div>)}

      <h3>Decision Memory (opt-in)</h3>
      <label className="row-inline"><input type="checkbox" checked={decisionMemoryEnabled} onChange={(e) => setDecisionMemoryEnabled(e.target.checked)} disabled={disabled} /> Enable scoped advisory lookup and recording for this session</label>
      {decisionMemoryEnabled && <>
        <div className="grid-two"><label>Observed surface<input className="input" value={decisionQuery} onChange={(e) => setDecisionQuery(e.target.value)} disabled={disabled} /></label><label>Domain scope<input className="input" value={decisionScope} onChange={(e) => setDecisionScope(e.target.value)} disabled={disabled} /></label></div>
        <label>Language<select className="select" value={decisionLanguage} onChange={(e) => setDecisionLanguage(e.target.value as typeof decisionLanguage)} disabled={disabled}><option value="en">English</option><option value="tr">Turkish</option></select></label>
        {scopedDecisions.map((d) => <p key={d.id} className="muted small">Prior reviewed choice: {d.action} · {d.reason} · advisory only</p>)}
        <div className="grid-two"><label>Decision<select className="select" value={decisionAction} onChange={(e) => setDecisionAction(e.target.value as typeof decisionAction)} disabled={disabled}>{['accept','reject','skip','defer'].map((v) => <option key={v}>{v}</option>)}</select></label><label>Reason<input className="input" value={decisionReason} onChange={(e) => setDecisionReason(e.target.value)} disabled={disabled} /></label></div>
        <button className="btn" type="button" disabled={disabled || !decisionQuery.trim() || !decisionScope.trim() || !decisionReason.trim()} onClick={() => { const now = new Date().toISOString(); void propose([{ kind: 'recordCurationDecision', ...baseOp(), expectedRevision: null, decision: { id: crypto.randomUUID(), revision: 0, observedSurface: decisionQuery.trim(), normalizedKey: decisionQuery.trim().toLocaleLowerCase(), domainScope: decisionScope.trim(), language: { kind: 'language', tag: decisionLanguage }, conceptId: concept?.id ?? null, action: decisionAction, reason: decisionReason.trim(), policyVersion: 'curation-memory-v1', status: 'active', createdAt: now, updatedAt: now } }]); }}>Record advisory decision</button>
        {scopedDecisions.map((decision) => <button key={decision.id} className="btn btn-sm" type="button" disabled={disabled} onClick={() => void propose([{ kind: 'setDecisionStatus', ...baseOp(), id: decision.id, expectedRevision: decision.revision, status: 'archived' }])}>Archive decision {decision.id.slice(0, 8)}</button>)}
      </>}
    </section>
  );
}
