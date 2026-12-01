# 关键源码引用

```ts
// apps/learning-agent/src/memory/learner/state-engine.ts:264
export function applyEvidenceToLinkedMisconception(
	profile: LearnerProfile,
	evidence: LearningEvidence,
	options: ApplyEvidenceToMisconceptionOptions = {},
): boolean {
	if (!evidence.misconception_id) return false;
	const target = profile.misconceptions.find((item) => (
		item.misconception_id === evidence.misconception_id
		&& item.concept_id === evidence.concept_id
	));
	if (!target) return false;
	const before = JSON.stringify(target);
	if (!target.evidence_ids.includes(evidence.evidence_id)) {
		target.evidence_ids.push(evidence.evidence_id);
	}
	const eventSeq = options.eventSeq ?? 0;
	const stamp = target.manual?.status;
	const canChangeStatus = !stamp || eventSeq > stamp.at_seq;
	if (canChangeStatus && (evidence.result === "incorrect" || evidence.result === "partial")) {
		target.status = "active";
		target.last_seen_at = evidence.occurred_at;
	} else if (
		canChangeStatus
		&& evidence.result === "correct"
		&& isRetrieval(evidence)
		&& evidence.hint_level <= 1
		&& evidence.evaluator_confidence >= 0.7
		&& evidenceWeight(evidence) >= 0.25
	) {
		target.status = "repairing";
	}
	return JSON.stringify(target) !== before;
}
```

```ts
// apps/learning-agent/src/learning/evidence-adapter.ts:33 (buildEvidenceFromAssessment)
		learnerId,
		{
			concept_id: question.concept_id,
			// E4.6: the question's frozen topic name travels with the evidence, so
			// L1 can name the knowledge state instead of showing its hash. A
			// pre-E4.6 question has none and the state stays unnamed as before.
			...(question.concept_label ? { concept_label: question.concept_label } : {}),
			kind,
			result: assessment.result,
			score,
			hint_level: hints.hint_level,
			evaluator: "rubric",
			evaluator_confidence: RUBRIC_EVALUATION_CONFIDENCE,
			session_id: attempt.session_id,
			// Strict metadata privacy: do not copy private rubric, reference answer,
			// user answer or raw model outputs into L1 event metadata.
		},
		now,
	);

	// Context session alignment
	event.context.session_id = attempt.session_id;
	if (!event.context.concept_ids?.includes(question.concept_id)) {
		event.context.concept_ids = [question.concept_id];
	}

	// Formal attempt identity alignment
	if (event.evidence) {
```
