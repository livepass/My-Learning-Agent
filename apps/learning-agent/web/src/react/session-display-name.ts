import type { SessionMeta } from "../api/sessions.js";

// The parser uses basename(filePath) when there is no first prompt.
// An explicit topic can itself be a filename. Never change the stored title or ID.
export function sessionDisplayName(
	session: Pick<SessionMeta, "id" | "name" | "hasTopic" | "messageCount">,
	fallback: string,
): string {
	const placeholder = !session.hasTopic && session.messageCount === 0
		&& session.name === session.id && session.id.endsWith(".jsonl");
	return placeholder || !session.name?.trim() ? fallback : session.name;
}
