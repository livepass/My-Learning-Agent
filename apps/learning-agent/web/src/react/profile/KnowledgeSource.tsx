import { createContext, useContext } from "react";
import { useTranslation } from "react-i18next";
import type { KnowledgeState } from "../../types/learner.js";

// Only the all-courses overview supplies this index. Never infer a course
// from a concept label or from "general", which can be shared by many rows.
export const KnowledgeCourseNames = createContext<ReadonlyMap<string, string> | null>(null);

export function KnowledgeSource({ state, fallback }: { state: KnowledgeState; fallback?: string }) {
	const names = useContext(KnowledgeCourseNames);
	const { t } = useTranslation();
	if (!names) return state.domain || fallback || null;
	const course = state.course_id
		? names.get(state.course_id)?.trim() || t("today.recommendations.courseUnknown")
		: t("profile.misconceptions.courseUnknown");
	return <>{course}{state.domain && state.domain !== "general" ? " · " + state.domain : null}</>;
}
