import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

import { canonicalJson, sha256 } from "./hash.js";

const execFileAsync = promisify(execFile);

/**
 * E5.2-B2-B3-R2 — the source identity a live run is bound to.
 *
 * R1 allowed `B2B3_SOURCE_COMMIT` / `B2B3_SOURCE_TREE` to override the git
 * identity, which meant a run could claim a commit it was not running. The
 * override is gone. Instead the identity is:
 *
 *   - the git commit and tree of the checkout, and
 *   - a manifest hash over the exact files the experiment depends on (the
 *     production diagnostic modules it calls, the experiment scripts, the
 *     frozen config schema), so "the commit" is not the only claim: editing a
 *     production file without committing changes the manifest.
 *
 * A live run also requires a clean tree. Integration tests pass
 * `testSourceIdentity: true`, which is only honoured for a loopback base URL;
 * it relaxes the *clean-tree* requirement (the test runs from a dirty
 * worktree) but never the manifest match.
 */

/** Files the experiment actually depends on. A subset of the repo, not "everything". */
export const SOURCE_MANIFEST_FILES = [
	"apps/learning-agent/src/learning/diagnostic-plan.ts",
	"apps/learning-agent/src/learning/diagnostic-derive.ts",
	"apps/learning-agent/src/learning/contracts.ts",
	"apps/learning-agent/src/learning/scoring.ts",
	"apps/learning-agent/src/learning/evidence-adapter.ts",
	"apps/learning-agent/src/learning/repair-target.ts",
	"apps/learning-agent/src/memory/learner/misconception-identity.ts",
	"apps/learning-agent/src/memory/learner/state-engine.ts",
	"apps/learning-agent/src/memory/learner/types.ts",
	"scripts/e52-b2b3-experiment.mts",
	"scripts/e52-b2b3-metrics.mts",
	"scripts/e52-b2b3-pilot-preflight.mts",
	"scripts/e52-b2b3-gold-freeze.mts",
	"scripts/e52-b2b3-p1-annotations.mts",
	"scripts/e52-b2b3-p1-rubric-revisions.mts",
	"scripts/e52-b2b3-p1-rubric-check.mts",
	"scripts/e52-b2b3-p1-cost.mts",
	"scripts/e52-b2b3-p2-cost.mts",
	"scripts/e52-b2b3-p3-cost.mts",
	"scripts/e52-b2b3-p3r1-cost.mts",
	"scripts/e52-b2b3-main-cost.mts",
	"scripts/b2b3/accounting.ts",
	"scripts/b2b3/args.ts",
	"scripts/b2b3/arms.ts",
	"scripts/b2b3/authorization.ts",
	"scripts/b2b3/budget-estimate.ts",
	"scripts/b2b3/config.ts",
	"scripts/b2b3/cost-verification.ts",
	"scripts/b2b3/dataset-validation.ts",
	"scripts/b2b3/hash.ts",
	"scripts/b2b3/integrity.ts",
	"scripts/b2b3/json.ts",
	"scripts/b2b3/ledger.ts",
	"scripts/b2b3/lock.ts",
	"scripts/b2b3/metrics.ts",
	"scripts/b2b3/plan-freeze.ts",
	"scripts/b2b3/quotes.ts",
	"scripts/b2b3/response.ts",
	"scripts/b2b3/run-state.ts",
	"scripts/b2b3/source-manifest.ts",
	"scripts/b2b3/stages.ts",
	"scripts/b2b3/tasks.ts",
	"scripts/b2b3/runner.ts",
] as const;

export interface SourceIdentity {
	commit: string;
	tree: string;
	/** Hash over `path:sha256` lines for every manifest file, in the listed order. */
	manifest_sha256: string;
	/** Files whose working-tree content differs from HEAD. */
	dirty_files: string[];
	/** A file in the manifest is missing from the checkout. */
	missing_files: string[];
}

/** Compute the manifest from the working tree. Missing files are reported, not skipped. */
export async function computeSourceManifest(root: string): Promise<{ manifest: string; manifest_sha256: string; missing_files: string[] }> {
	const lines: string[] = [];
	const missing: string[] = [];
	for (const file of SOURCE_MANIFEST_FILES) {
		try {
			const content = await readFile(`${root}/${file}`, "utf-8");
			lines.push(`${file}:${sha256(content)}`);
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
			missing.push(file);
			lines.push(`${file}:MISSING`);
		}
	}
	const manifest = lines.join("\n") + "\n";
	return { manifest, manifest_sha256: sha256(manifest), missing_files: missing };
}

/** Files under the manifest that differ from HEAD (`git diff --name-only HEAD -- <files>`). */
export async function dirtyManifestFiles(root: string): Promise<string[]> {
	try {
		const { stdout } = await execFileAsync("git", ["diff", "--name-only", "HEAD", "--", ...SOURCE_MANIFEST_FILES], { cwd: root });
		return stdout.split("\n").map((line) => line.trim()).filter(Boolean);
	} catch {
		// Not a git checkout: the caller sees an empty list and the commit lookup fails too.
		return [];
	}
}

export async function resolveSourceIdentity(root: string): Promise<SourceIdentity> {
	let commit = "unknown";
	let tree = "unknown";
	try {
		const [c, t] = await Promise.all([
			execFileAsync("git", ["rev-parse", "HEAD"], { cwd: root }),
			execFileAsync("git", ["rev-parse", "HEAD^{tree}"], { cwd: root }),
		]);
		commit = c.stdout.trim();
		tree = t.stdout.trim();
	} catch {
		// Keep "unknown"; the gate refuses an identity it cannot match.
	}
	const { manifest_sha256, missing_files } = await computeSourceManifest(root);
	return { commit, tree, manifest_sha256, dirty_files: await dirtyManifestFiles(root), missing_files };
}

export function sourceBinding(identity: SourceIdentity): string {
	return sha256(canonicalJson({
		commit: identity.commit,
		tree: identity.tree,
		manifest_sha256: identity.manifest_sha256,
	}));
}

/** Only a loopback endpoint may use the test-only dirty-tree relaxation. */
export function isLoopbackUrl(url: string): boolean {
	try {
		const host = new URL(url).hostname;
		return host === "127.0.0.1" || host === "localhost" || host === "::1" || host === "[::1]";
	} catch {
		return false;
	}
}
