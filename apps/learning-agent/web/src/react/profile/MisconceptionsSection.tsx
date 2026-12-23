import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { learnerStore } from "../../stores/learner-store.js";
import { coursesStore } from "../../stores/courses-store.js";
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
						/>
					);
				})}
			</div>
		</Section>
	);
}
