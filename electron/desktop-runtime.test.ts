import { describe, expect, it } from "vitest";
import { defaultFirstRunConfig, readCloseBehavior } from "./desktop-runtime.js";

/**
 * E5.3-A-R1 (P3) — close preference precedence.
 *
 * The first-run config always contains `closeBehavior: "ask"`. When saving a
 * new choice through the backend failed, the main process kept it in
 * `ui-state.json`; preferring config unconditionally then masked that value
 * and the next close asked again. The ui-state override now records the config
 * value it replaced, so it wins only while config still holds that value.
 */
describe("readCloseBehavior", () => {
	it("uses config when no fallback override exists", () => {
		expect(readCloseBehavior({ config: { ui: { closeBehavior: "hide" } } })).toBe("hide");
		expect(readCloseBehavior({})).toBe("ask");
		expect(readCloseBehavior({ config: { ui: { closeBehavior: "bogus" } } })).toBe("ask");
	});

	it("lets a ui-state fallback win over the first-run config value it replaced", () => {
		expect(readCloseBehavior({
			config: { ui: { closeBehavior: "ask" } },
			uiState: { closeBehavior: "quit", closeBehaviorBase: "ask" },
		})).toBe("quit");
		expect(readCloseBehavior({
			config: { ui: { closeBehavior: "ask" } },
			uiState: { closeBehavior: "hide", closeBehaviorBase: "ask" },
		})).toBe("hide");
		// Legacy fallback entries written before the base field existed assume "ask".
		expect(readCloseBehavior({
			config: { ui: { closeBehavior: "ask" } },
			uiState: { closeBehavior: "quit" },
		})).toBe("quit");
	});

	it("lets a later settings-page change in config win over an older fallback", () => {
		expect(readCloseBehavior({
			config: { ui: { closeBehavior: "hide" } },
			uiState: { closeBehavior: "quit", closeBehaviorBase: "ask" },
		})).toBe("hide");
		expect(readCloseBehavior({
			config: { ui: { closeBehavior: "quit" } },
			uiState: { closeBehavior: "hide", closeBehaviorBase: "ask" },
		})).toBe("quit");
	});

	it("falls back to config when the ui-state value is invalid", () => {
		expect(readCloseBehavior({
			config: { ui: { closeBehavior: "hide" } },
			uiState: { closeBehavior: "nope", closeBehaviorBase: "hide" },
		})).toBe("hide");
	});

	it("first-run config still carries no key and no upstream vendor endpoint", () => {
		const config = defaultFirstRunConfig();
		expect(config.providers.local.apiKey).toBe("");
		expect(config.providers.local.baseUrl).toMatch(/^http:\/\/127\.0\.0\.1:9\//);
		expect(config.ui.closeBehavior).toBe("ask");
	});
});
