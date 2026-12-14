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
		// These tests drive the real runner over a mock HTTP provider: a 12-call
		// run is ~1s alone, and several such runs in parallel on Windows exceed
		// the 5s default, which showed up as spurious timeouts. The work is local
		// and bounded, so a longer budget does not hide a hang.
		testTimeout: 30_000,
		hookTimeout: 30_000,
	},
});
