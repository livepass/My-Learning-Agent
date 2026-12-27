import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getMisconceptionEvidenceSummary, type MisconceptionEvidenceSummary } from "../../../api/learner.js";
import {
	requestMisconceptionReviewTarget,
	type RepairTargetOffer,
} from "../../../api/learning.js";
import { coursesStore } from "../../../stores/courses-store.js";
import { getCourseSessions } from "../../../api/courses.js";
import { learningStore } from "../../../stores/learning-store.js";
import { sessionsStore } from "../../../stores/sessions-store.js";
import { misconceptionReviewIntentFromLocation } from "../../../utils/misconception-review-intent.js";
import type { MisconceptionReviewIntent } from "../../../utils/misconception-review-intent.js";

/**
 * E5.2-B3-P4 (feature D) — the state behind the review preparation screen.
 *
 * The flow is deliberately step-by-step and every step is the learner's:
 *
 *   read the record → confirm the course → choose/create a session →
 *   request the target (server) → show it → generate → answer → record
 *
 * Nothing here generates a question or calls a model on its own. The target is
 * requested only from the explicit "开始复核" click, and it is the server's
 * object: the screen displays it, never constructs one.
 *
 * Scope rules, which are what stop an old request from painting a new page:
 * every async result is checked against the *current* intent and session
 * before it is applied, and switching page/course/session bumps a ticket that
 * retires whatever was in flight.
 */

export interface ReviewScope {
	intent: MisconceptionReviewIntent | null;
}

export interface MisconceptionReviewState {
	/** The URL named a review; the screen owns the page. */
	active: boolean;
	intent: MisconceptionReviewIntent | null;
	/** The record as the profile sees it, for wording and eligibility. */
	record: MisconceptionEvidenceSummary | null;
	recordError: string | null;
	recordLoading: boolean;
	/** The course the review will run in; `null` until chosen. */
	courseId: string | null;
	courseTitle: string | null;
	/** Conversations bound to that course, from the server. */
	sessions: Array<{ id: string; name: string }>;
	sessionsLoading: boolean;
	/** The session the target will be requested in. */
	sessionId: string | null;
	/** The server's target, once requested. */
	offer: RepairTargetOffer | null;
	busy: boolean;
	error: string | null;
	/** Re-read after a refusal so the screen shows the record's real state. */
	refresh: () => void;
	chooseCourse: (courseId: string) => void;
	chooseSession: (sessionId: string) => void;
	createSession: () => Promise<void>;
	requestTarget: () => Promise<void>;
	clearTarget: () => void;
	cancel: () => void;
	/**
	 * Generate the review question through the existing verification path.
	 *
	 * Returns the new question id so the page can put it in the URL; the target
	 * handle is the server's, and the request carries no concept, course or
	 * misconception identity beyond what the stored target already fixes.
	 */
	generate: (allowModel?: boolean) => Promise<{ ok: true; questionId: string | null } | { ok: false; message: string }>;
}

export function useMisconceptionReview(): MisconceptionReviewState {
	const { t } = useTranslation();
	const [intent, setIntent] = useState<MisconceptionReviewIntent | null>(() => misconceptionReviewIntentFromLocation());
	const [record, setRecord] = useState<MisconceptionEvidenceSummary | null>(null);
	const [recordLoading, setRecordLoading] = useState(false);
	const [recordError, setRecordError] = useState<string | null>(null);
	const [courseId, setCourseId] = useState<string | null>(intent?.courseId ?? null);
	const [sessions, setSessions] = useState<Array<{ id: string; name: string }>>([]);
	const [sessionsLoading, setSessionsLoading] = useState(false);
	const [sessionId, setSessionId] = useState<string | null>(null);
	const [offer, setOffer] = useState<RepairTargetOffer | null>(null);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const [recordTicket, setRecordTicket] = useState(0);
	/** Retires in-flight work whenever the review identity or session changes. */
	const ticketRef = useRef(0);
	const intentRef = useRef(intent);
	intentRef.current = intent;

	// Back/forward between entries: the URL is the authority.
	useEffect(() => {
		if (typeof window === "undefined") return;
		const onPopState = () => {
			const next = misconceptionReviewIntentFromLocation();
			if (next?.misconceptionId !== intentRef.current?.misconceptionId) {
				ticketRef.current += 1;
				setOffer(null);
				setError(null);
				setSessionId(null);
			}
			setIntent(next);
			setCourseId(next?.courseId ?? null);
		};
		window.addEventListener("popstate", onPopState);
		return () => window.removeEventListener("popstate", onPopState);
	}, []);

	useEffect(() => () => { ticketRef.current += 1; }, []);

	const currentIntent = intent;
	const currentMisconceptionId = currentIntent?.misconceptionId ?? null;
	const currentConceptId = currentIntent?.conceptId ?? null;

	// The record's own state: what the review is about, and whether it is still
	// closed. Read on entry and after every refusal.
	useEffect(() => {
		if (!currentMisconceptionId || !currentConceptId) {
			setRecord(null);
			return;
		}
		let cancelled = false;
		setRecordLoading(true);
		setRecordError(null);
		getMisconceptionEvidenceSummary()
			.then((result) => {
				if (cancelled) return;
				const item = result.items.find((entry) => (
					entry.misconception_id === currentMisconceptionId && entry.concept_id === currentConceptId
				));
				setRecord(item ?? null);
				if (!item) setRecordError(t("practice.misconceptionReview.recordMissing"));
			})
			.catch((err: unknown) => {
				if (cancelled) return;
				const message = (err as { data?: { message?: unknown } } | undefined)?.data?.message;
				setRecordError(typeof message === "string" && message
					? message
					: t("practice.misconceptionReview.recordFailed"));
			})
			.finally(() => {
				if (!cancelled) setRecordLoading(false);
			});
		return () => { cancelled = true; };
	}, [currentMisconceptionId, currentConceptId, recordTicket, t]);

	// Course titles and the conversations bound to the chosen course.
	useEffect(() => {
		if (!courseId) return;
		if (coursesStore.courses.length === 0 && !coursesStore.coursesLoading) void coursesStore.loadCourses();
	}, [courseId]);

	useEffect(() => {
		if (!courseId) {
			setSessions([]);
			return;
		}
		let cancelled = false;
		setSessionsLoading(true);
		getCourseSessions(courseId)
			.then((result) => {
				if (cancelled) return;
				// Only the sessions the server binds to this course; a session of
				// another course cannot host this review.
				const list = result.sessions.map((binding) => ({
					id: binding.session_id,
					name: binding.task_id
						? t("practice.misconceptionReview.sessionTask", { task: binding.task_id })
						: t("practice.misconceptionReview.sessionFree"),
				}));
				setSessions(list);
				// A single legal conversation is preselected: the learner still sees
				// and confirms it on screen, and having to open a one-item picker to
				// say "the only one" adds a step without adding a decision.
				if (list.length === 1) setSessionId((current) => current ?? list[0]!.id);
			})
			.catch(() => {
				if (!cancelled) setSessions([]);
			})
			.finally(() => {
				if (!cancelled) setSessionsLoading(false);
			});
		return () => { cancelled = true; };
	}, [courseId, t]);

	const courseTitle = courseId
		? (coursesStore.courses.find((course) => course.course_id === courseId)?.title
			?? t("today.recommendations.courseUnknown"))
		: null;

	const chooseCourse = useCallback((nextCourseId: string) => {
		// A different course means a different target: the offer from the old one
		// is retired, and any request in flight must not paint.
		ticketRef.current += 1;
		setOffer(null);
		setError(null);
		setSessionId(null);
		setCourseId(nextCourseId);
	}, []);

	const chooseSession = useCallback((nextSessionId: string) => {
		ticketRef.current += 1;
		setOffer(null);
		setError(null);
		setSessionId(nextSessionId);
	}, []);

	const createSession = useCallback(async () => {
		if (!courseId || busy) return;
		setBusy(true);
		setError(null);
		const ticket = ++ticketRef.current;
		try {
			const started = await coursesStore.startLearning(courseId, null);
			if (ticket !== ticketRef.current) return;
			if (!started) {
				setError(coursesStore.feedback?.message ?? t("practice.misconceptionReview.createSessionFailed"));
				return;
			}
			const createdId = started.session.session_id;
			await sessionsStore.openSession(createdId, { historyMode: "replace" });
			if (ticket !== ticketRef.current) return;
			setSessionId(createdId);
		} catch (err) {
			if (ticket === ticketRef.current) {
				setError(err instanceof Error ? err.message : t("practice.misconceptionReview.createSessionFailed"));
			}
		} finally {
			if (ticket === ticketRef.current) setBusy(false);
		}
	}, [courseId, busy, t]);

	const requestTarget = useCallback(async () => {
		const live = intentRef.current;
		if (!live || !sessionId || busy) return;
		setBusy(true);
		setError(null);
		const ticket = ++ticketRef.current;
		try {
			// The learning record must exist before a target can be stored on it;
			// initialising is part of this explicit click.
			if (sessionsStore.currentSessionId !== sessionId) {
				await sessionsStore.openSession(sessionId, { historyMode: "replace" });
				if (ticket !== ticketRef.current) return;
			}
			await learningStore.load(sessionId);
			if (ticket !== ticketRef.current) return;
			if (!learningStore.state?.exists) {
				await learningStore.init();
				if (ticket !== ticketRef.current) return;
			}
			const target = await requestMisconceptionReviewTarget(sessionId, {
				misconception_id: live.misconceptionId,
				concept_id: live.conceptId,
			});
			if (ticket !== ticketRef.current) return;
			setOffer(target);
		} catch (err) {
			if (ticket !== ticketRef.current) return;
			// The server's refusal is the answer: it names why the record cannot be
			// reviewed now (no longer closed, course changed, …). Re-read the record
			// so the screen shows its real state instead of the stale one.
			const message = (err as { data?: { message?: unknown } } | undefined)?.data?.message;
			setError(typeof message === "string" && message
				? message
				: t("practice.misconceptionReview.targetFailed"));
			setRecordTicket((value) => value + 1);
		} finally {
			if (ticket === ticketRef.current) setBusy(false);
		}
	}, [sessionId, busy, t]);

	const clearTarget = useCallback(() => {
		ticketRef.current += 1;
		setOffer(null);
		setError(null);
	}, []);

	const cancel = useCallback(() => {
		ticketRef.current += 1;
	}, []);

	/**
	 * Generate the question for the confirmed target.
	 *
	 * The concept label sent with the request is the record's own concept id:
	 * the server replaces it with its stored knowledge-state name when one
	 * exists (`trustedConceptLabel`), and the question's identity comes from the
	 * frozen target, not from this field. Sending the description as the topic
	 * would let a misconception statement become the question's subject.
	 */
	const generate = useCallback(async (allowModel = false) => {
		const live = intentRef.current;
		const target = offer;
		if (!live || !target || !sessionId || busy) {
			return { ok: false as const, message: t("practice.misconceptionReview.targetFailed") };
		}
		setBusy(true);
		setError(null);
		const ticket = ++ticketRef.current;
		try {
			if (sessionsStore.currentSessionId !== sessionId) {
				await sessionsStore.openSession(sessionId, { historyMode: "replace" });
				if (ticket !== ticketRef.current) return { ok: false as const, message: t("practice.misconceptionReview.sessionChanged") };
			}
			await learningStore.load(sessionId);
			if (ticket !== ticketRef.current) return { ok: false as const, message: t("practice.misconceptionReview.sessionChanged") };
			if (!learningStore.state?.exists) {
				await learningStore.init();
				if (ticket !== ticketRef.current) return { ok: false as const, message: t("practice.misconceptionReview.sessionChanged") };
			}
			const checkpoint = learningStore.state?.checkpoint;
			if (!checkpoint || checkpoint.status !== "active" || checkpoint.pending_attempt_id) {
				return { ok: false as const, message: t("practice.misconceptionReview.sessionBlocked") };
			}
			const afterAttemptId = checkpoint.step === "feedback" ? checkpoint.last_completed_attempt_id : undefined;
			const ok = await learningStore.generate({
				concept: live.conceptId,
				concept_id: live.conceptId,
				kind: "application",
				allow_model_fallback: allowModel,
				intent: "misconception_verification",
				repair_offer_id: target.offer_id,
				...(afterAttemptId ? { after_attempt_id: afterAttemptId } : {}),
			}, { sessionId });
			if (ticket !== ticketRef.current) return { ok: false as const, message: t("practice.misconceptionReview.sessionChanged") };
			if (!ok) {
				return { ok: false as const, message: learningStore.generateError ?? t("practice.misconceptionReview.generateFailed") };
			}
			const questionId = learningStore.state?.checkpoint?.question?.question_id ?? null;
			return { ok: true as const, questionId };
		} catch (err) {
			const message = (err as { data?: { message?: unknown } } | undefined)?.data?.message;
			return {
				ok: false as const,
				message: typeof message === "string" && message
					? message
					: err instanceof Error ? err.message : t("practice.misconceptionReview.generateFailed"),
			};
		} finally {
			if (ticket === ticketRef.current) setBusy(false);
		}
	}, [offer, sessionId, busy, t]);

	return {
		active: Boolean(intent),
		intent,
		record,
		recordError,
		recordLoading,
		courseId,
		courseTitle,
		sessions,
		sessionsLoading,
		sessionId,
		offer,
		busy,
		error,
		refresh: () => setRecordTicket((value) => value + 1),
		chooseCourse,
		chooseSession,
		generate,
		createSession,
		requestTarget,
		clearTarget,
		cancel,
	};
}
