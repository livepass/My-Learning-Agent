import { PRODUCT_NAME } from "../../i18n/index.js";
import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { PanelLeft, Plus } from "lucide-react";
import { appStore, type ShellPage } from "../../stores/app-store.js";
import { coursesStore } from "../../stores/courses-store.js";
import { useStoreSnapshot } from "../hooks.js";
import { Button, IconButton } from "../ui/index.js";
import { CreateCourseDialog } from "../courses/CreateCourseDialog.js";
import { useCourseFeedbackText } from "../courses/use-course-error-text.js";
import { pageMeta, NAV_PAGES, navigate, startShellNavigation, courseFromLocation } from "./navigation.js";
import { useLocationSearch } from "./use-location-search.js";
import "./shell.css";
import "./zhiyu.css";

function NavButton({ page, current, short }: { page: ShellPage; current: ShellPage; short?: boolean }) {
	const { t } = useTranslation();
	const meta = pageMeta(page);
	const Icon = meta.icon;
	const label = t(meta.labelKey);
	return (
		<Button variant="ghost" className="mla-nav-button" aria-current={page === current ? "page" : undefined}
			aria-label={short && page === "settings" ? t(meta.shortLabelKey) : label} title={short ? undefined : label} onClick={() => navigate(page, { history: "push" })}>
			<Icon size={18} aria-hidden="true" />
			<span className={short ? "mla-nav-label-short" : "mla-nav-label"}>{short ? t(meta.shortLabelKey) : label}</span>
		</Button>
	);
}

function CourseLinks({ page }: { page: ShellPage }) {
	const { t } = useTranslation();
	const [create, setCreate] = useState(false);
	// Switching course updates the query without changing the active shell page.
	const selectedId = courseFromLocation(useLocationSearch());
	const feedback = useCourseFeedbackText();
	const { courses, pending, message } = useStoreSnapshot(coursesStore, () => ({
		courses: coursesStore.courses, pending: coursesStore.pendingAction, message: coursesStore.feedback,
	}));
	useEffect(() => {
		// Today and Learn already refresh their own course lists on mount.
		if (page !== "today" && page !== "learn" && !coursesStore.coursesLoading && !coursesStore.courses.length) {
			void coursesStore.loadCourses();
		}
	}, [page]);
	const open = (id: string) => navigate("course", { history: "push", course: { id, view: "plan" } });
	return (
		<div className="mla-course-links">
			<div className="mla-course-label">
				{t("zhiyu.courses")}
				<IconButton variant="ghost" size="xs" aria-label={t("today.courses.create")}
					disabled={Boolean(pending)} onClick={() => setCreate(true)}>
					<Plus size={16} />
				</IconButton>
			</div>
			{courses.filter(course => course.status !== "archived").map(course => (
				<Button key={course.course_id} variant="ghost" title={course.title} className="mla-course-link"
					aria-current={page === "course" && selectedId === course.course_id ? "page" : undefined}
					onClick={() => open(course.course_id)}>
					<span aria-hidden="true" className="mla-course-dot" />
					<span className="truncate">{course.title}</span>
				</Button>
			))}
			{create && <CreateCourseDialog open pending={pending === "create_course"}
				error={message?.tone === "error" ? feedback(message) : null}
				onClose={() => setCreate(false)}
				onCreate={async input => {
					const course = await coursesStore.createCourse(input);
					if (!course) return false;
					setCreate(false);
					open(course.course_id);
					return true;
				}} />}
		</div>
	);
}

function Brand() {
	return <div className="mla-brand">
		<img src="/icons/icon-192.png" width="40" height="40" alt="" />
		<strong>{PRODUCT_NAME}</strong>
	</div>;
}

export function AppShell({ children }: { children: ReactNode }) {
	const { t } = useTranslation();
	const { activePage } = useStoreSnapshot(appStore, () => ({ activePage: appStore.activePage }));
	const [compact, setCompact] = useState(false);
	const immersive = activePage === "learn" || activePage === "profile";
	useEffect(() => startShellNavigation(), []);
	return (
		<div className="mla-shell" data-compact={compact} data-page={activePage}>
			<a href="#mla-main" className="mla-skip">{t("shell.skipToContent")}</a>
			<header className="mla-topbar">
				<Brand />
				<div className="mla-top-actions"><NavButton page="settings" current={activePage} short /></div>
			</header>
			<div className="mla-body">
				<aside className="mla-sidebar">
					<Brand />
					<nav className="mla-nav" aria-label={t("shell.primaryNav")}>
						{NAV_PAGES.map(item => <NavButton key={item.id} page={item.id} current={activePage} />)}
					</nav>
					<CourseLinks page={activePage} />
					<div className="mla-nav-footer">
						<NavButton page="settings" current={activePage} />
						<Button variant="ghost" className="mla-nav-button" title={t(compact ? "zhiyu.expand" : "zhiyu.collapse")}
							aria-label={t(compact ? "zhiyu.expand" : "zhiyu.collapse")}
							aria-expanded={!compact} onClick={() => setCompact(value => !value)}>
							<PanelLeft size={18} />
							<span className="mla-nav-label">{t("zhiyu.collapse")}</span>
						</Button>
					</div>
				</aside>
				<div className="mla-content">
					<main id="mla-main" className={immersive ? "mla-main mla-main--flush" : "mla-main"} tabIndex={-1}>
						{immersive ? children : <div className="mla-page">{children}</div>}
					</main>
				</div>
			</div>
			<nav className="mla-bottomnav" aria-label={t("shell.primaryNavMobile")}>
				<div className="mla-nav">
					{NAV_PAGES.map(item => <NavButton key={item.id} page={item.id} current={activePage} short />)}
				</div>
			</nav>
		</div>
	);
}
