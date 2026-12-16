import { defineConfig } from "vitest/config";

/**
 * E5.2-B2-R1 / B3 readiness — tests for the offline prototype only.
 *
 * Kept separate so the production suite (`vitest.config.ts`) and the experiment
 * harness (`vitest.b2b3.config.ts`) keep their exact include lists. Nothing in
 * `scripts/e52-b3-readiness` is imported by production code.
 */
export default defineConfig({
	test: {
		include: ["scripts/e52-b3-readiness/__tests__/**/*.test.ts"],
		environment: "node",
		setupFiles: ["./vitest.setup.ts"],
		testTimeout: 30_000,
		hookTimeout: 30_000,
	},
});
