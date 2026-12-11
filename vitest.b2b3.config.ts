import { defineConfig } from "vitest/config";

/**
 * E5.2-B2-B3-R1 — tests for the experiment harness only.
 *
 * Kept in its own config so the production test suite (vitest.config.ts) keeps
 * exactly the include list it had before; these tests cover scripts/b2b3, which
 * is never imported by production code.
 */
export default defineConfig({
	test: {
		include: ["scripts/b2b3/__tests__/**/*.test.ts"],
		environment: "node",
		setupFiles: ["./vitest.setup.ts"],
	},
});
