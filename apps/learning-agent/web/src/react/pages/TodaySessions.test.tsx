import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TodaySessions } from "./TodayPanels.js";
import type { SessionMeta } from "../../api/sessions.js";

afterEach(() => {
	cleanup();
	document.documentElement.removeAttribute("data-theme");
});

it.each(["light", "dark"])("displays a stable untitled conversation without changing its open target (%s)", theme => {
	document.documentElement.dataset.theme = theme;
	const id = "2026-12-26T00-00-00Z_fixture.jsonl";
	const empty: SessionMeta = { id, name: id, messageCount: 0, preview: "", channels: [], createdAt: "", updatedAt: "" };
	const sessions = [Object.freeze(empty), { ...empty, id: "s2.jsonl", name: "笔记.jsonl", hasTopic: true }];
	const onOpen = vi.fn();
	const view = render(<TodaySessions sessions={sessions} total={2} loading={false} onOpen={onOpen} onAll={vi.fn()} />);
	view.rerender(<TodaySessions sessions={[...sessions].reverse()} total={2} loading={false} onOpen={onOpen} onAll={vi.fn()} />);
	expect(screen.queryByText(id)).toBeNull();
	expect(screen.getByText("笔记.jsonl")).toBeTruthy();
	fireEvent.click(screen.getByText("未命名对话"));
	expect(onOpen).toHaveBeenCalledWith(id);
	expect(empty.name).toBe(id);
});
