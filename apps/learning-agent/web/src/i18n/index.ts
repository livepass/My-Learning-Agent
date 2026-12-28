import i18n from "i18next";
import { initReactI18next } from "react-i18next";
import zhCN from "./locales/zh-CN.json";
import en from "./locales/en.json";
import type { FileApplications } from "../../../src/shared/desktop-files.js";
import type { SearchResult } from "../../../src/shared/search.js";

export const PRODUCT_NAME = "知屿";
const STORAGE_KEY = "inno.locale";
type SupportedLocale = "zh-CN" | "en";

type CloseDialogCopy = {
	title: string;
	message: string;
	detail: string;
	buttons: {
		hide: string;
		quit: string;
		cancel: string;
	};
	remember: string;
};

type DesktopBridge = {
	resizeWindow?(action: "start" | "update" | "end" | "cancel", edge?: "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw"): void;
	setThemePreference?(preference: "light" | "dark" | "system"): Promise<"light" | "dark" | null>;
	setCloseDialogCopy(copy: CloseDialogCopy): void;
	expandWindowWidth(side: "left" | "right", additionalWidth: number): Promise<boolean>;
	getWindowWidthCapacity(side: "left" | "right"): Promise<number>;
	isFullScreen?(): Promise<boolean>;
	onFullScreenChange?(callback: (isFullScreen: boolean) => void): () => void;
	openLocalFile(file: File): Promise<boolean>;
	openWorkspaceFile?(path: string, workspaceId: string | null, applicationId?: string): Promise<boolean>;
	getWorkspaceFileApplications?(path: string, workspaceId: string | null): Promise<FileApplications | null>;
	revealWorkspaceFile?(path: string, workspaceId: string | null): Promise<boolean>;
	openSearchWindow(theme: "light" | "dark"): Promise<boolean>;
	closeSearchWindow(): void;
	openSearchResult(result: SearchResult): void;
	onSearchNavigation(callback: (result: SearchResult) => void): () => void;
	reportStartupPhase?(phase: "T12" | "T13"): void;
};

declare global {
	interface Window {
		innoDesktop?: DesktopBridge;
	}
}

function getInitialLocale(): SupportedLocale {
	if (typeof window === "undefined") return "zh-CN";
	const saved = window.localStorage.getItem(STORAGE_KEY);
	if (saved === "zh-CN" || saved === "en") return saved;
	return "zh-CN";
}

void i18n.use(initReactI18next).init({
	resources: {
		"zh-CN": { translation: zhCN },
		en: { translation: en },
	},
	lng: getInitialLocale(),
	fallbackLng: "zh-CN",
	interpolation: { escapeValue: false },
	returnNull: false,
});

/**
 * E4.9g-P2-5-R1 — keep `<html lang>` in step with the UI language.
 *
 * `index.html` ships `lang="zh-CN"`, and nothing updated it, so switching to
 * English left the document declaring Chinese. Screen readers then pronounce
 * English copy with Chinese phonetics and hyphenation/dictionary behaviour is
 * wrong for the whole page. `lang` is the one attribute assistive technology
 * reads before any text, so it must follow the UI language.
 */
function syncDocumentLanguage(lng: SupportedLocale): void {
	if (typeof document === "undefined") return;
	document.documentElement.lang = lng;
}

export function setLocale(lng: "zh-CN" | "en"): void {
	void i18n.changeLanguage(lng);
	if (typeof window !== "undefined") {
		window.localStorage.setItem(STORAGE_KEY, lng);
		syncDesktopCloseDialogCopy(lng);
	}
	syncDocumentLanguage(lng);
}

function syncDesktopCloseDialogCopy(locale: SupportedLocale): void {
	if (typeof window === "undefined") return;
	const resources = locale === "en" ? en : zhCN;
	const copy = resources.desktop.closeDialog;
	window.innoDesktop?.setCloseDialogCopy({
		...copy,
		title: copy.title.replace("{{product}}", PRODUCT_NAME),
		message: copy.message.replace("{{product}}", PRODUCT_NAME),
	});
}

	syncDesktopCloseDialogCopy(getInitialLocale());
	syncDocumentLanguage(getInitialLocale());

export function currentLocale(): string {
	return i18n.language || "zh-CN";
}

export default i18n;
