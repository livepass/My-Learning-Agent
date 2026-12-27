import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getRepairContinuation } from "../../api/learner.js";
import { acceptTeachingOffer } from "../../api/learning.js";
import { learnerStore } from "../../stores/learner-store.js";
import { coursesStore } from "../../stores/courses-store.js";
import { learningStore } from "../../stores/learning-store.js";
import { sessionsStore } from "../../stores/sessions-store.js";
import { useStoreSnapshot } from "../hooks.js";
import { navigate } from "../shell/navigation.js";
import { Section } from "../LearnerProfilePanel.js";
import { trustedConceptLabel } from "../../utils/concept-label.js";
import { MisconceptionCard } from "./MisconceptionCard.js";
import type { Misconception } from "../../types/learner.js";

/**
 * E5.2-B3-P4 — the misconception section of the profile.
 *
 * It owns three reads and nothing else: the records (already in the learner
 * profile), their evidence summary, and the course titles. Everything that
 * decides what a record *means* lives on the server, and everything that
 * renders one record lives in `MisconceptionCard`.
 *
 * The section deliberately does not compute a status, a count or a closure
 * candidate: `proposed_resolved` and `independent_item_count` are the fold's
 * numbers, and the card is a view of them.
 */
export function MisconceptionsSection({ title }: { title: string }) {
	const { t } = useTranslation();
	const state = useStoreSnapshot(learnerStore, () => ({
		profile: learnerStore.profile,
		evidence: learnerStore.misconceptionEvidence,
		evidenceLoading: learnerStore.misconceptionEvidenceLoading,
		evidenceError: learnerStore.misconceptionEvidenceError,
	}));
	const courseState = useStoreSnapshot(coursesStore, () => ({
		courses: coursesStore.courses,
		loading: coursesStore.coursesLoading,
	}));

	useEffect(() => {
		void learnerStore.loadMisconceptionEvidence();
	}, []);
	useEffect(() => {
		if (coursesStore.courses.length === 0 && !coursesStore.coursesLoading) void coursesStore.loadCourses();
	}, []);

	const items = state.profile?.misconceptions ?? [];
	const summaryById = useMemo(() => {
		const map = new Map<string, NonNullable<typeof state.evidence>["items"][number]>();
		for (const entry of state.evidence?.items ?? []) {
			map.set(`${entry.misconception_id}\u0000${entry.concept_id}`, entry);
		}
		return map;
	}, [state.evidence]);
	const courseTitleById = useMemo(
		() => new Map((courseState.courses ?? []).map((course) => [course.course_id, course.title])),
		[courseState.courses],
	);
	const conceptById = useMemo(
		() => new Map((state.profile?.knowledge_states ?? []).map((entry) => [entry.concept_id, entry])),
		[state.profile?.knowledge_states],
	);
	/**
	 * E5.2-B3-P4-R2 (P01) — per-record continuation state.
	 *
	 * Keyed by the record's identity, so two cards never share a spinner or a
	 * message. `busy` also blocks a second click: the click may generate a
	 * question, and a duplicate would be the duplicate the checkpoint forbids.
	 */
	const [continuation, setContinuation] = useState<Record<string, { busy: boolean; message?: string }>>({});
	/**
	 * Synchronous duplicate-click guard.
	 *
	 * `busy` only exists after React commits, so two clicks landing in the same
	 * frame both read the old value and both would generate a question. This ref
	 * is written before the first await, so it is the authoritative guard.
	 */
	const inFlightRef = useRef<Set<string>>(new Set());
	const recordKey = (item: Misconception) => `${item.misconception_id}\u0000${item.concept_id}`;
	/**
	 * Ask the server where this repair can still be continued, then take exactly
	 * the step it names.
	 *
	 * The page never decides eligibility and never builds an invitation: the
	 * `offer_id` is the server's stored one, and the generation goes through the
	 * same `acceptTeachingOffer` + `misconception_verification` path the review
	 * flow uses. `resume_question` / `resume_attempt` only open the conversation
	 * that already holds the work — nothing is re-generated or re-submitted.
	 */
	const continueRepair = async (item: Misconception, allowModel: boolean) => {
		const key = recordKey(item);
		if (inFlightRef.current.has(key)) return;
		inFlightRef.current.add(key);
		const patch = (next: { busy?: boolean; message?: string }) =>
			setContinuation((prev) => ({ ...prev, [key]: { busy: false, ...next } }));
		patch({ busy: true, message: "" });
		try {
			const view = await getRepairContinuation(item.misconception_id, item.concept_id);
			if (view.availability === "unavailable") {
				patch({
					message: t(`profile.misconceptions.continuation.unavailable.${view.reason}`, {
						defaultValue: view.message,
					}),
				});
				return;
			}
			if (view.action === "session_paused") {
				patch({ message: t("profile.misconceptions.continuation.paused") });
				return;
			}
			// The invitation lives on that conversation; opening it is the step the
			// server named, and it is the only conversation this action touches.
			await sessionsStore.openSession(view.session_id, { historyMode: "none" });
			if (view.action === "finish_other_question") {
				patch({ message: t("profile.misconceptions.continuation.finishOther") });
				navigate("practice", {
					history: "push",
					session: view.session_id,
					// F03: keep the address able to restore this conversation. A plain
					// session parameter is dropped by the practice page's own URL rules,
					// so a refresh used to lose the verification question.
					verificationResume: { sessionId: view.session_id },
				});
				return;
			}
			if (view.action === "resume_question" || view.action === "resume_attempt") {
				patch({ message: "" });
				navigate("practice", {
					history: "push",
					session: view.session_id,
					// F03: keep the address able to restore this conversation. A plain
					// session parameter is dropped by the practice page's own URL rules,
					// so a refresh used to lose the verification question.
					verificationResume: { sessionId: view.session_id },
				});
				return;
			}
			await learningStore.load(view.session_id);
			if (!learningStore.state?.exists) await learningStore.init();
			const checkpoint = learningStore.state?.checkpoint;
			if (!checkpoint || checkpoint.status !== "active" || checkpoint.pending_attempt_id) {
				patch({ message: t("profile.misconceptions.continuation.paused") });
				return;
			}
			const offer = await acceptTeachingOffer(view.session_id, view.offer_id);
			const afterAttemptId = checkpoint.step === "feedback" ? checkpoint.last_completed_attempt_id : undefined;
			const generated = await learningStore.generate({
				// The concept id, not the description: the question's identity comes
				// from the frozen target the invitation already carries.
				concept: view.concept_id,
				concept_id: view.concept_id,
				kind: "application",
				allow_model_fallback: allowModel,
				intent: "misconception_verification",
				repair_offer_id: offer.offer_id,
				...(afterAttemptId ? { after_attempt_id: afterAttemptId } : {}),
			}, { sessionId: view.session_id });
			if (!generated) {
				patch({
					message: learningStore.generateError
						?? t("profile.misconceptions.continuation.unavailable.no_invitation"),
				});
				return;
			}
			patch({ message: "" });
			navigate("practice", {
					history: "push",
					session: view.session_id,
					// F03: keep the address able to restore this conversation. A plain
					// session parameter is dropped by the practice page's own URL rules,
					// so a refresh used to lose the verification question.
					verificationResume: { sessionId: view.session_id },
				});
		} catch (err) {
			const message = (err as { data?: { message?: unknown } } | undefined)?.data?.message;
			patch({
				message: typeof message === "string" && message
					? message
					: t("profile.misconceptions.continuation.loadFailed"),
			});
		} finally {
			inFlightRef.current.delete(key);
		}
	};

	/**
	 * Open the review entry for one closed record.
	 *
	 * The course is the one the profile attributes to the concept; without one
	 * the record cannot be reviewed at all (the server requires a course), so
	 * the entry still opens and the preparation screen explains why. No session
	 * is chosen here: the review screen owns "which conversation".
	 */
	const requestReview = (item: Misconception) => {
		const concept = conceptById.get(item.concept_id);
		navigate("practice", {
			history: "push",
			session: null,
			misconceptionReview: {
				misconceptionId: item.misconception_id,
				conceptId: item.concept_id,
				...(concept?.course_id ? { courseId: concept.course_id } : {}),
			},
		});
		// A review needs the conversation list to offer a legal session.
		void sessionsStore.load();
	};

	/**
	 * 「继续练习」 keeps the learner in the loop without asserting a conclusion:
	 * it opens ordinary practice for the same concept in the course the record
	 * belongs to. It never re-opens the record or generates a verification —
	 * that is the review entry's job.
	 */
	const continuePractice = (item: Misconception) => {
		const concept = conceptById.get(item.concept_id);
		navigate("practice", {
			history: "push",
			session: null,
			actionIntent: {
				action: "practice",
				conceptId: item.concept_id,
				...(concept?.course_id ? { courseId: concept.course_id } : {}),
			},
		});
	};

	if (items.length === 0) {
		return (
			<Section title={title} count={0}>
				<p className="py-4 text-center text-[13px] text-[var(--inno-text-subtle)]">{t("profile.misconceptions.empty")}</p>
			</Section>
		);
	}

	return (
		<Section title={title} count={items.length} defaultCollapsed={items.length > 5}>
			{state.evidenceError ? (
				// Supplementary: the section already renders "暂时无法读取" per record.
				// A second alert would compete with the profile's own failure banner.
				<p className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
					{state.evidenceError}
				</p>
			) : null}
			<div className="mla-misconception-list">
				{items.map((item) => {
					const summary = summaryById.get(`${item.misconception_id}\u0000${item.concept_id}`);
					const concept = conceptById.get(item.concept_id);
					const conceptName = trustedConceptLabel(item.concept_id, concept?.concept_name);
					const courseTitle = concept?.course_id ? courseTitleById.get(concept.course_id) : undefined;
					const continuationState = continuation[recordKey(item)];
					return (
						<MisconceptionCard
							key={`${item.misconception_id}\u0000${item.concept_id}`}
							item={item}
							{...(summary ? { summary } : {})}
							{...(state.evidence?.policy ? { policy: state.evidence.policy } : {})}
							{...(courseTitle ? { courseTitle } : {})}
							{...(conceptName ? { conceptName } : {})}
							summaryUnavailable={!summary && !state.evidenceLoading}
							onRequestReview={requestReview}
							onContinuePractice={continuePractice}
							onContinueRepair={(target, allowModel) => void continueRepair(target, allowModel)}
							continueRepairBusy={continuationState?.busy === true}
							{...(continuationState?.message ? { continueRepairMessage: continuationState.message } : {})}
						/>
					);
				})}
			</div>
		</Section>
	);
}
