import type { ReactNode } from "react";

/**
 * The same frozen prompt appears in practice and in the learning panel.
 * Only paired, standalone backtick fences affect display. Everything between
 * them is still a React text node, never HTML, links or executable Markdown.
 */
export function QuestionPrompt({ prompt, compact = false }: { prompt: string; compact?: boolean }) {
	const className = compact ? "mla-text mt-1" : "mla-practice-prompt";
	const lines = prompt.split(/\r?\n/);
	const blocks: ReactNode[] = [];
	let start = 0;
	let opening = -1;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i].trim();
		if (opening === -1) {
			if (/^```(?:[ \t]*[\w.+#-]+)?$/.test(line)) opening = i;
		} else if (line === "```") {
			if (opening > start) blocks.push(<p key={start}>{lines.slice(start, opening).join("\n")}</p>);
			blocks.push(<pre key={opening} dir="ltr" tabIndex={0}><code>{lines.slice(opening + 1, i).join("\n")}</code></pre>);
			start = i + 1;
			opening = -1;
		}
	}
	// Keep incomplete fences visible, including their language and whitespace.
	if (!blocks.length) return <p className={className + " whitespace-pre-wrap"}>{prompt}</p>;
	if (start < lines.length) blocks.push(<p key={start}>{lines.slice(start).join("\n")}</p>);
	return <div className={className + " mla-question-blocks"}>{blocks}</div>;
}
