/**
 * A valid P2 execution config for the offline tests.
 *
 * P2 replaced `max_tokens` with `max_completion_tokens` (which covers the chain
 * of thought) and made pricing, the output tolerance and the message overhead
 * part of the frozen config. Every test that writes a config uses this builder
 * so a shape change is made in one place.
 */

export interface TestConfigOverrides {
	provider_id?: string;
	model_id?: string;
	base_url?: string;
	api_key_env?: string;
	max_completion_tokens?: number;
	timeout_ms?: number;
	/** Extra fields merged over the base config (e.g. to break it on purpose). */
	extra?: Record<string, unknown>;
}

export function testConfig(overrides: TestConfigOverrides = {}): Record<string, unknown> {
	const base: Record<string, unknown> = {
		config_version: "p2-test",
		experiment_id: "E52-B2B3-P2-TEST",
		provider_id: overrides.provider_id ?? "mock",
		model_id: overrides.model_id ?? "mock-model",
		base_url: overrides.base_url ?? "http://127.0.0.1:1/v1",
		api_key_env: overrides.api_key_env ?? "B2B3_TEST_KEY",
		temperature: null,
		top_p: null,
		seed: null,
		max_completion_tokens: overrides.max_completion_tokens ?? 2000,
		output_limit_tolerance: 10,
		timeout_ms: overrides.timeout_ms ?? 5000,
		stream: false,
		message_overhead_tokens: 64,
		parameter_status: {
			temperature: "not_sent",
			top_p: "not_sent",
			seed: "not_sent",
			enable_thinking: "not_sent",
			reasoning_effort: "not_sent",
		},
		pricing: {
			currency: "USD",
			unit: "per_1m_tokens",
			input_price: 0.15,
			output_price: 0.47,
			source_url: "https://example.invalid/pricing",
			retrieved_at: "2026-12-14",
		},
	};
	// `parameter_status` is merged rather than replaced: a test that adds one
	// parameter's status should not silently drop the others.
	const extra = overrides.extra ?? {};
	const status = { ...(base.parameter_status as Record<string, unknown>), ...((extra.parameter_status as Record<string, unknown> | undefined) ?? {}) };
	return { ...base, ...extra, parameter_status: status };
}
