import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { getWorkspaceStatus, type WorkspaceStatus } from "../api/workspace.js";

/**
 * E5.3-A-R2.2 (P1-01-B) — a non-blocking notice when the app is running with
 * a fallback workspace or with the workspace unavailable. Uses the existing
 * shared notice classes and semantic tokens (light/dark follow the theme).
 * A failed status read is ignored so the page itself is never blocked.
 */
export function WorkspaceNotice() {
	const { t } = useTranslation();
	const [status, setStatus] = useState<WorkspaceStatus | null>(null);

	useEffect(() => {
		let active = true;
		getWorkspaceStatus()
			.then((next) => { if (active) setStatus(next); })
			.catch(() => { /* status is best-effort; pages stay usable */ });
		return () => { active = false; };
	}, []);

	if (!status) return null;
	if (!status.available) {
		return (
			<p role="status" className="mla-notice mla-notice--conflict" style={{ marginBottom: 12 }}>
				{t("workspaceNotice.unavailable")}
			</p>
		);
	}
	if (!status.fallbackActive) return null;
	return (
		<p role="status" className="mla-notice mla-notice--info" style={{ marginBottom: 12 }}>
			{t("workspaceNotice.fallback")}
		</p>
	);
}
