/**
 * Test-only fixture: a valid diagnostic plan proposal.
 *
 * Kept in `src/` (not a `.test.ts`) because several integration suites drive a
 * real HTTP provider and must return the same proposal from their fixture
 * server. It is never imported by production code — only by tests.
 */

/**
 * The proposal a fixture model returns for a formal verification question.
 *
 * Shaped for the "assignment vs copy" misconception used by the B1 fixtures:
 * two required correct-understanding groups (so "incomplete" is expressible),
 * one supporting group, and one signature group.
 */
export const DIAGNOSTIC_PLAN_PROPOSAL = {
	correct_understanding_indicators: [
		{ indicator_id: "c_assign", side: "correct_understanding", description: "说明赋值只是把名字绑定到同一个对象" },
		{ indicator_id: "c_copy", side: "correct_understanding", description: "说明复制会创建新的对象" },
		{ indicator_id: "c_alias", side: "correct_understanding", description: "能说明修改一个名字会影响另一个" },
	],
	misconception_indicators: [
		{ indicator_id: "m_independent", side: "misconception", description: "认为赋值后两个变量互不影响" },
	],
	evidence_groups: [
		{ group_id: "g_assign", purpose: "required_correct_understanding", indicator_ids: ["c_assign"], matching: "any" },
		{ group_id: "g_copy", purpose: "required_correct_understanding", indicator_ids: ["c_copy"], matching: "any" },
		{ group_id: "g_alias", purpose: "supporting_correct_understanding", indicator_ids: ["c_alias"], matching: "any" },
		{ group_id: "g_signature", purpose: "misconception_signature", indicator_ids: ["m_independent"], matching: "any" },
	],
} as const;
