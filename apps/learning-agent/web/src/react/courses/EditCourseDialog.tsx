import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button, Dialog, Input, Textarea, Field } from "../ui/index.js";

const MAX_TITLE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 4000;

/**
 * Edit-course form (E5.3-A-R2.4 P3).
 *
 * Mirrors CreateCourseDialog: the server owns ids, validation and persistence;
 * this dialog only edits the two mutable fields (title, description). The
 * existing course id and every related plan/task/session/evidence record are
 * untouched — the store sends PATCH /api/courses/:id, never a delete+create.
 * A failed save keeps the dialog open with the typed values intact so the
 * learner can correct the input without retyping.
 */
export function EditCourseDialog({
	open,
	initialTitle,
	initialDescription,
	pending,
	error,
	onClose,
	onSave,
}: {
	open: boolean;
	initialTitle: string;
	initialDescription: string;
	pending: boolean;
	error: string | null;
	onClose: () => void;
	onSave: (input: { title: string; description: string }) => Promise<boolean>;
}) {
	const { t } = useTranslation();
	const [title, setTitle] = useState(initialTitle);
	const [description, setDescription] = useState(initialDescription);
	const [localError, setLocalError] = useState<string | null>(null);
	const [submitting, setSubmitting] = useState(false);

	// Re-seed whenever the dialog opens so a cancelled edit never leaks into
	// the next open, and the fields always reflect the current course.
	useEffect(() => {
		if (!open) return;
		setTitle(initialTitle);
		setDescription(initialDescription);
		setLocalError(null);
		setSubmitting(false);
	}, [open, initialTitle, initialDescription]);

	if (!open) return null;

	const busy = pending || submitting;

	const submit = async () => {
		if (busy) return;
		const trimmed = title.trim();
		if (!trimmed) {
			setLocalError(t("course.edit.titleRequired", "请填写课程名称。"));
			return;
		}
		if (trimmed.length > MAX_TITLE_LENGTH) {
			setLocalError(t("course.edit.titleTooLong", "课程名称不能超过 120 个字符。"));
			return;
		}
		const nextDescription = description.trim();
		if (nextDescription.length > MAX_DESCRIPTION_LENGTH) {
			setLocalError(t("course.edit.descriptionTooLong", "课程说明不能超过 4000 个字符。"));
			return;
		}
		setLocalError(null);
		setSubmitting(true);
		try {
			await onSave({ title: trimmed, description: nextDescription });
		} finally {
			setSubmitting(false);
		}
	};

	return (
		<Dialog label={t("course.edit.title", "编辑课程")} className="mla-dialog" onClose={() => { if (!busy) onClose(); }}>
			<div className="mla-dialog-body">
				<h2>{t("course.edit.title", "编辑课程")}</h2>
				<p className="mla-small mla-muted" style={{ margin: 0 }}>
					{t("course.edit.hint", "修改课程名称和说明，不会改变课程中的学习计划、对话与学习记录。")}
				</p>
				<Field label={t("course.edit.nameLabel", "课程名称")}>
					{(props) => (
						<Input
							{...props}
							value={title}
							autoFocus
							maxLength={MAX_TITLE_LENGTH}
							placeholder={t("course.create.namePlaceholder", "例如：Python 编程")}
							disabled={busy}
							onChange={(event) => setTitle(event.target.value)}
						/>
					)}
				</Field>
				<Field label={t("course.edit.descriptionLabel", "课程说明（可选）")}>
					{(props) => (
						<Textarea
							{...props}
							value={description}
							rows={3}
							maxLength={MAX_DESCRIPTION_LENGTH}
							placeholder={t("course.create.descriptionPlaceholder", "想通过这门课学到什么？")}
							disabled={busy}
							onChange={(event) => setDescription(event.target.value)}
						/>
					)}
				</Field>
				{localError || error ? (
					<p role="alert" className="mla-small" style={{ margin: 0, color: "var(--inno-danger)" }}>
						{localError ?? error}
					</p>
				) : null}
				<div className="mla-dialog-actions">
					<Button onClick={onClose} disabled={busy}>{t("course.edit.cancel", "取消")}</Button>
					<Button variant="primary" disabled={busy} onClick={() => void submit()}>
						{busy ? t("course.edit.saving", "正在保存…") : t("course.edit.submit", "保存修改")}
					</Button>
				</div>
			</div>
		</Dialog>
	);
}
