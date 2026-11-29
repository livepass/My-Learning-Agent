import { useEffect, useRef, useState } from "react";
import { getLearningActionContext } from "../../api/learner.js";
import type { LearningActionContext, LearningActionIntentInput } from "../../types/learner.js";

/**
 * E5.1 — read the server's verdict for one action intent.
 *
 * The URL/store only carries a claim; this hook is the only thing a page may
 * render. A late answer for a previous concept/action is dropped by the ticket,
 * so switching entries cannot repaint the old card.
 */
export interface LearningActionContextState {
	loading: boolean;
	failed: boolean;
	/** The server's message, when it sent one; never a locally invented reason. */
	serverMessage: string | null;
	data: LearningActionContext | null;
}

const EMPTY: LearningActionContextState = { loading: false, failed: false, serverMessage: null, data: null };

export function useLearningActionContext(intent: LearningActionIntentInput | null): LearningActionContextState {
	const [state, setState] = useState<LearningActionContextState>(EMPTY);
	const ticket = useRef(0);
	const conceptId = intent?.concept_id ?? null;
	const action = intent?.action ?? null;
	const reasonCode = intent?.reason_code ?? null;
	const courseId = intent?.course_id ?? null;

	useEffect(() => {
		if (!conceptId || !action || !reasonCode) {
			setState(EMPTY);
			return;
		}
		const current = ++ticket.current;
		setState({ loading: true, failed: false, serverMessage: null, data: null });
		getLearningActionContext({
			concept_id: conceptId,
			action,
			reason_code: reasonCode,
			...(courseId ? { course_id: courseId } : {}),
		})
			.then((data) => {
				if (current !== ticket.current) return;
				setState({ loading: false, failed: false, serverMessage: null, data });
			})
			.catch((err: unknown) => {
				if (current !== ticket.current) return;
				const message = (err as { data?: { message?: unknown } } | undefined)?.data?.message;
				setState({
					loading: false,
					failed: true,
					serverMessage: typeof message === "string" && message ? message : null,
					data: null,
				});
			});
		return () => {
			// The next intent (or unmount) invalidates this request.
			ticket.current += 1;
		};
	}, [conceptId, action, reasonCode, courseId]);

	return state;
}
