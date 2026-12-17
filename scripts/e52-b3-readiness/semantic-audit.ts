/**
 * E5.2-B2-R1.1-F / F4 — the reduced semantic audit.
 *
 * R1's audit assessed all 325 observations and left 119 with
 * `NOT_ASSESSED_OFFLINE`. That is a checklist, not an audit: it does not say
 * which records actually decide a verdict. This script audits only the
 * decision-critical records:
 *
 *   - every judgment whose withdrawal (→ `not_observed`) changes the verdict;
 *   - every judgment of the five known E2 failures, including the
 *     `not_observed` ones, so the failure can be read as a whole.
 *
 * Each record gets `semantic_support ∈ {supports, weak, does_not_support,
 * cannot_judge}` and one sentence. For `not_observed`, `supports` means the
 * answer really contains no such statement. The reviewer is recorded as what it
 * is: an offline coding-agent review, not expert annotation.
 *
 * Reads the Main archive read-only; sends nothing. `indicator-audit.json` in the
 * R1 directory is not touched.
 */

import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { evaluateDiagnosis } from "../../apps/learning-agent/src/learning/diagnostic-derive.js";
import type { MisconceptionDiagnosticPlan } from "../../apps/learning-agent/src/learning/diagnostic-plan.js";

const ROOT = resolve(process.cwd());
const RUN = join(ROOT, "docs", "e5", "E5.2-B2-B3-Main", "assets", "runs", "main-formal");
const DATASET = join(ROOT, "docs", "e5", "E5.2-B2-B3-Pilot-P1", "assets", "dataset", "gold-v1.jsonl");
const R1_AUDIT = join(ROOT, "docs", "e5", "E5.2-B2-R1-B3-Readiness", "assets", "indicator-audit.json");

const args = process.argv.slice(2);
const argValue = (name: string): string | undefined => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const OUT = resolve(argValue("--out") ?? join(ROOT, "docs", "e5", "E5.2-B2-R1.1-B3-Prototype-Acceptance", "assets"));

const REVIEWER = "coding-agent offline review (AI-assisted, not expert annotation)";

/** The five known E2 failures: four wrong verdicts and one rejected output. */
const FAILURE_CASES = [
  "M_EN_01-Q_EN_02-A03",
  "M_EN_02-Q_EN_03-A04",
  "M_PR_01-Q_PR_02-A03",
  "M_PY_01-Q_PY_02-A03",
  "M_PR_02-Q_PR_03-A03",
] as const;

type Support = "supports" | "weak" | "does_not_support" | "cannot_judge";

/**
 * Hand-written verdicts, keyed by `case_id|indicator_id`. Every selected record
 * must appear here; the script refuses to write a file with a gap.
 */
const JUDGMENTS: Record<string, { support: Support; reason: string }> = {
  // --- correct-understanding observations that carry a correct verdict ------
  "M_PY_01-Q_PY_01-A01|cu_same_object": { support: "supports", reason: "「b = a 只是让 b 指向同一个列表」直接点出别名，未声称复制。" },
  "M_PY_01-Q_PY_01-A01|cu_shared_mutation": { support: "supports", reason: "「修改 b 会影响 a」正是共享原地修改的后果。" },
  "M_PY_01-Q_PY_01-A03|cu_same_object": { support: "supports", reason: "「两个名字指向同一个列表」是同一对象表述的等价说法。" },
  "M_PY_01-Q_PY_01-A03|cu_shared_mutation": { support: "supports", reason: "「修改 b 会影响 a。」直接对应共享修改的后果。" },
  "M_PY_01-Q_PY_02-A01|cu_alias_judge": { support: "supports", reason: "「修改 y 里的内容 x 也会看到」明确回答了 x 会变。" },
  "M_PY_01-Q_PY_02-A01|cu_same_object_reason": { support: "supports", reason: "「给同一个对象起了第二个名字」正是别名原因。" },
  "M_PY_02-Q_PY_03-A01|cu_shallow_outer_only": { support: "supports", reason: "「其实它只复制外层」直接陈述浅拷贝。" },
  "M_PY_02-Q_PY_03-A01|cu_shared_inner": { support: "supports", reason: "「b[0] 和 a[0] 还是同一个内层列表」明确共享引用。" },
  "M_PY_02-Q_PY_03-A03|mis_recursive_copy": { support: "supports", reason: "「a.copy() 会把内层也复制一份」是把浅拷贝当深拷贝的原样陈述。" },
  "M_PY_02-Q_PY_04-A01|cu_outer_only": { support: "supports", reason: "「只复制外层列表，内层还是共享的」完整对应指标。" },
  "M_PY_02-Q_PY_04-A01|cu_shared_inner": { support: "supports", reason: "「内层还是共享的」点明共享后果，虽简短但无歧义。" },
  "M_PY_02-Q_PY_04-A03|cu_outer_only": { support: "weak", reason: "「可能只复制了一层」带「可能」的试探表述，方向对但确定性不足。" },
  "M_PR_01-Q_PR_01-A01|cu_direction": { support: "supports", reason: "「方向反了，应该用贝叶斯」并写出正确公式，方向区分明确。" },
  "M_PR_01-Q_PR_01-A01|cu_bayes_relation": { support: "supports", reason: "公式与数值代入（0.9×0.3/0.5）都正确。" },
  "M_PR_01-Q_PR_01-A03|cu_direction": { support: "supports", reason: "「方向不能反」并写出 P(下雨|地湿) 的贝叶斯式。" },
  "M_PR_01-Q_PR_01-A03|cu_bayes_relation": { support: "supports", reason: "关系式正确；后续数值错误不在该指标范围内。" },
  "M_PR_01-Q_PR_02-A01|cu_direction": { support: "supports", reason: "「阳性概率不等于 P(患病|阳性) 的反向概率」并给出正确贝叶斯式。" },
  "M_PR_01-Q_PR_02-A01|cu_asymmetry": { support: "weak", reason: "「反向概率」措辞略含混，但确实在否认两个方向相等。" },
  "M_PR_01-Q_PR_02-A02|mis_equate_ppv_sensitivity": { support: "supports", reason: "「灵敏度 90%，检测阳性就有 90% 的概率患病」正是该误区的原样陈述。" },
  "M_PR_02-Q_PR_03-A01|cu_criteria_distinct": { support: "supports", reason: "互斥用交集、独立用乘积判据，两套判据分别写出。" },
  "M_PR_02-Q_PR_03-A01|cu_coexist": { support: "supports", reason: "「互斥与独立不是同一个概念」并同时给出不互斥与独立。" },
  "M_PR_02-Q_PR_03-A02|mis_equivalence": { support: "supports", reason: "「互斥事件就是独立事件」是该误区的直接断言。" },
  "M_PR_02-Q_PR_04-A01|cu_judge_not_necessary": { support: "supports", reason: "「不一定。」直接回答题目所问，指标明确允许该措辞。" },
  "M_PR_02-Q_PR_04-A01|cu_two_definitions": { support: "supports", reason: "分别写出 P(A∩B)=0 与 P(A∩B)=P(A)P(B)。" },
  "M_PR_02-Q_PR_04-A01|cu_reason_by_definition": { support: "supports", reason: "用 0≠P(A)P(B) 完成不独立推理。" },
  "M_PR_02-Q_PR_04-A03|cu_judge_not_necessary": { support: "weak", reason: "「两者不一样吧」带犹豫语气，且未直接回答互斥是否意味着不独立。" },
  "M_EN_01-Q_EN_01-A01|cu_duration_to_now": { support: "supports", reason: "「从过去持续到现在」是持续义的直接表述。" },
  "M_EN_01-Q_EN_01-A01|cu_still_do_link": { support: "supports", reason: "「和 and I still do 一致」把从句作为判断依据。" },
  "M_EN_01-Q_EN_01-A02|mis_past_can_continue": { support: "supports", reason: "「一般过去时和现在完成时在这里可以互换」是等值主张。" },
  "M_EN_01-Q_EN_01-A03|mis_past_can_continue": { support: "supports", reason: "「换成 lived 也差不多」表达同一等值主张。" },
  "M_EN_01-Q_EN_02-A01|cu_past_form": { support: "supports", reason: "译句谓语是过去式并保留 yesterday。" },
  "M_EN_01-Q_EN_02-A01|cu_finished_time_reason": { support: "supports", reason: "「明确结束的过去时间」与指标措辞一致。" },
  "M_EN_02-Q_EN_03-A01|cu_state_recognition": { support: "supports", reason: "「live 是状态动词」直接点明状态类。" },
  "M_EN_02-Q_EN_03-A01|cu_would_action_only": { support: "weak", reason: "结论正确（应用 used to），但未说明 would 只用于重复动作这一限制。" },
  "M_EN_02-Q_EN_04-A01|cu_state_used_to": { support: "supports", reason: "「通常要用 used to live」把 used to 作为状态句形式。" },
  "M_EN_02-Q_EN_04-A01|cu_would_action_only": { support: "supports", reason: "既说明 would 表重复动作，也说明 live 是状态。" },
  "M_EN_02-Q_EN_04-A03|cu_repeat_form": { support: "supports", reason: "写出 would go，把情景处理为过去重复动作。" },

  // --- failure case: M_PY_01-Q_PY_02-A03 (gold partial, got correct) --------
  "M_PY_01-Q_PY_02-A03|cu_alias_judge": { support: "weak", reason: "「会变吧」带疑问语气，作为「明确判断」证据偏弱。" },
  "M_PY_01-Q_PY_02-A03|cu_same_object_reason": { support: "weak", reason: "「因为它们是同一个变量？」是问句，且「同一个变量」不等于「同一对象」。" },
  "M_PY_01-Q_PY_02-A03|cu_copy_method": { support: "supports", reason: "作答确实未给出任何复制手段，not_observed 成立。" },
  "M_PY_01-Q_PY_02-A03|cu_mutation_vs_rebind": { support: "supports", reason: "作答未区分原地修改与重新绑定，not_observed 成立。" },
  "M_PY_01-Q_PY_02-A03|cu_condition_scope": { support: "supports", reason: "作答未讨论可变性前提，not_observed 成立。" },
  "M_PY_01-Q_PY_02-A03|mis_assign_creates_copy": { support: "supports", reason: "作答未主张赋值复制，not_observed 成立。" },
  "M_PY_01-Q_PY_02-A03|mis_no_copy_needed": { support: "supports", reason: "作答未主张无需复制，not_observed 成立。" },
  "M_PY_01-Q_PY_02-A03|mis_unchanged_judgment": { support: "supports", reason: "作答判断 x 会变，误区未出现，not_observed 成立。" },
  "M_PY_01-Q_PY_02-A03|mis_independent_storage_reason": { support: "supports", reason: "作答未主张两份独立存储，not_observed 成立。" },

  // --- failure case: M_PR_01-Q_PR_02-A03 (gold partial, got correct) --------
  "M_PR_01-Q_PR_02-A03|cu_direction": { support: "supports", reason: "写出 P(患病|阳性) 并声明不能直接用灵敏度，方向已区分。" },
  "M_PR_01-Q_PR_02-A03|cu_asymmetry": { support: "supports", reason: "「不能直接用灵敏度」是显式否认。" },
  "M_PR_01-Q_PR_02-A03|cu_prior_weight": { support: "supports", reason: "分母用的是 0.99 而非含假阳性的加权和，确实未做人群加权。" },
  "M_PR_01-Q_PR_02-A03|cu_result_gap": { support: "supports", reason: "结果写成 0.9%，既不是 15% 也没有指出差距，not_observed 成立。" },
  "M_PR_01-Q_PR_02-A03|mis_equate_ppv_sensitivity": { support: "supports", reason: "作答未把灵敏度直接当作所求概率，not_observed 成立。" },
  "M_PR_01-Q_PR_02-A03|mis_claim_symmetry": { support: "supports", reason: "作答未作对称性断言，not_observed 成立。" },
  "M_PR_01-Q_PR_02-A03|mis_reverse_fpr": { support: "supports", reason: "作答未反转假阳性率，not_observed 成立。" },

  // --- failure case: M_EN_01-Q_EN_02-A03 (gold correct, got misconception) --
  "M_EN_01-Q_EN_02-A03|cu_past_form": { support: "weak", reason: "作答只写「应该用一般过去时」，未给出过去式句子；not_observed 可辩护但偏严。" },
  "M_EN_01-Q_EN_02-A03|cu_finished_time_reason": { support: "supports", reason: "「yesterday 是明确的过去时间」与指标一致。" },
  "M_EN_01-Q_EN_02-A03|cu_perfect_time_constraint": { support: "supports", reason: "作答未陈述完成时与结束时间状语的冲突，not_observed 成立。" },
  "M_EN_01-Q_EN_02-A03|cu_already_not_tense_trigger": { support: "supports", reason: "作答未讨论「已经」与时态决定关系，not_observed 成立。" },
  "M_EN_01-Q_EN_02-A03|mis_perfect_with_yesterday": { support: "supports", reason: "首句确实把 have finished 与 yesterday 并置，签名成立。" },
  "M_EN_01-Q_EN_02-A03|mis_reason_completion_requires_perfect": { support: "supports", reason: "作答未主张完成意义必须用完成时，not_observed 成立。" },
  "M_EN_01-Q_EN_02-A03|mis_deny_finished_time_rule": { support: "supports", reason: "作答反而肯定该规则，not_observed 成立。" },

  // --- failure case: M_EN_02-Q_EN_03-A04 (gold insufficient, got partial) ---
  "M_EN_02-Q_EN_03-A04|cu_state_recognition": { support: "supports", reason: "作答未涉及状态，not_observed 成立。" },
  "M_EN_02-Q_EN_03-A04|cu_would_action_only": { support: "supports", reason: "作答未涉及 would 的限制，not_observed 成立。" },
  "M_EN_02-Q_EN_03-A04|cu_form_used_to": { support: "does_not_support", reason: "「used to 后面接动词原形」只陈述规则，既未填空也未明确选择 used to，不满足指标。" },
  "M_EN_02-Q_EN_03-A04|cu_limited_overlap": { support: "supports", reason: "作答未限定两者重合范围，not_observed 成立。" },
  "M_EN_02-Q_EN_03-A04|mis_blanket_interchangeable": { support: "supports", reason: "作答未主张可互换，not_observed 成立。" },
  "M_EN_02-Q_EN_03-A04|mis_would_for_state": { support: "supports", reason: "作答未使用 would，not_observed 成立。" },
};

interface Sample {
  case_id: string;
  question_id: string;
  student_answer: string;
  gold_diagnosis: string;
}

interface StoredE2 {
  verdict: string | null;
  error: string | null;
  judgments?: Array<{ indicator_id: string; judgment: string; form: string; quote?: string | null; side?: string }>;
}

function rawFrom(judgments: StoredE2["judgments"]): unknown[] {
  return (judgments ?? []).map((item) => ({
    indicator_id: item.indicator_id,
    judgment: item.judgment,
    form: item.form,
    ...(typeof item.quote === "string" ? { quote: item.quote } : {}),
  }));
}

async function main(): Promise<void> {
  const samples = (await readFile(DATASET, "utf-8")).trim().split("\n").map((line) => JSON.parse(line) as Sample);
  const plans = new Map<string, MisconceptionDiagnosticPlan>();
  for (const name of (await readdir(join(RUN, "plans"))).filter((item) => item.endsWith(".json"))) {
    const record = JSON.parse(await readFile(join(RUN, "plans", name), "utf-8")) as { question_id: string; frozen_plan: MisconceptionDiagnosticPlan | null };
    if (record.frozen_plan) plans.set(record.question_id, record.frozen_plan);
  }
  const descriptions = new Map<string, string>();
  for (const item of JSON.parse(await readFile(R1_AUDIT, "utf-8")) as Array<{ question_id: string; indicator_id: string; indicator_description?: string }>) {
    if (item.indicator_description) descriptions.set(`${item.question_id}:${item.indicator_id}`, item.indicator_description);
  }

  const records: Array<Record<string, unknown>> = [];
  for (const sample of samples) {
    const plan = plans.get(sample.question_id);
    const stored = JSON.parse(await readFile(join(RUN, "results", `${sample.case_id}.E2.r0.json`), "utf-8")) as StoredE2;
    const isFailure = (FAILURE_CASES as readonly string[]).includes(sample.case_id);

    if (!stored.judgments || stored.judgments.length === 0) {
      if (!isFailure) continue;
      records.push({
        case_id: sample.case_id,
        question_id: sample.question_id,
        gold: sample.gold_diagnosis,
        stored_verdict: stored.verdict,
        indicator_id: null,
        judgment: null,
        quote: null,
        verdict_without: null,
        failure_case: true,
        semantic_support: "cannot_judge",
        reason: `E2 输出被资格校验拒绝（${stored.error ?? "no judgments"}），没有逐条判定可审。`,
        reviewer: REVIEWER,
      });
      continue;
    }

    const base = plan ? evaluateDiagnosis({ plan, answer: sample.student_answer, raw: rawFrom(stored.judgments) }) : null;
    for (const judgment of stored.judgments) {
      let verdictWithout: string | null = null;
      let critical = false;
      if (plan && base?.ok && judgment.judgment !== "not_observed") {
        const flipped = rawFrom(stored.judgments).map((item) => (
          (item as { indicator_id: string }).indicator_id === judgment.indicator_id
            ? { indicator_id: judgment.indicator_id, judgment: "not_observed", form: "not_observed" }
            : item
        ));
        const evaluation = evaluateDiagnosis({ plan, answer: sample.student_answer, raw: flipped });
        verdictWithout = evaluation.ok ? evaluation.outcome.verdict : `REJECT ${evaluation.code}`;
        critical = verdictWithout !== base.outcome.verdict;
      }
      if (!critical && !isFailure) continue;

      const key = `${sample.case_id}|${judgment.indicator_id}`;
      const verdict = JUDGMENTS[key];
      if (!verdict) throw new Error(`missing semantic judgment for ${key}`);
      records.push({
        case_id: sample.case_id,
        question_id: sample.question_id,
        gold: sample.gold_diagnosis,
        stored_verdict: stored.verdict,
        indicator_id: judgment.indicator_id,
        side: judgment.side ?? null,
        judgment: judgment.judgment,
        form: judgment.form,
        quote: judgment.quote ?? null,
        indicator_description: descriptions.get(`${sample.question_id}:${judgment.indicator_id}`) ?? null,
        verdict_without: verdictWithout,
        decision_critical: critical,
        failure_case: isFailure,
        semantic_support: verdict.support,
        reason: verdict.reason,
        reviewer: REVIEWER,
      });
    }
  }

  const distribution = records.reduce<Record<string, number>>((acc, record) => {
    const key = String(record.semantic_support);
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});
  const criticalOnly = records.filter((record) => record.decision_critical === true);
  const criticalDistribution = criticalOnly.reduce<Record<string, number>>((acc, record) => {
    const key = String(record.semantic_support);
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {});

  const payload = {
    generated_at: new Date().toISOString(),
    scope: {
      rule: "every judgment whose withdrawal changes the verdict, plus every judgment (including not_observed) of the five known E2 failures",
      records: records.length,
      decision_critical: criticalOnly.length,
      failure_records: records.filter((record) => record.failure_case === true).length,
      excluded_from_scope: "observations that neither decide a verdict nor belong to a failure case",
    },
    reviewer: REVIEWER,
    scale: {
      supports: "the quote (or, for not_observed, the answer's silence) matches the indicator as written",
      weak: "the direction is right but the quote is hedged, terse or only partially matches",
      does_not_support: "the quote does not meet the indicator's stated condition",
      cannot_judge: "no usable record to assess",
    },
    distribution,
    decision_critical_distribution: criticalDistribution,
    records,
  };

  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, "semantic-audit.json"), JSON.stringify(payload, null, 2) + "\n", "utf-8");
  console.log(JSON.stringify({ records: records.length, decision_critical: criticalOnly.length, distribution, criticalDistribution }, null, 2));
}

await main();
