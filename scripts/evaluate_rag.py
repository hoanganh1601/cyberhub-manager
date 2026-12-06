"""Offline RAG Benchmark CLI: python -m scripts.evaluate_rag [--suite v2|baseline] [--output report.json]."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

from cyberhub_manager.application.ai.evaluation import evaluate, load_questions

_FIXTURES_DIR = Path(__file__).resolve().parents[1] / "tests" / "fixtures" / "ai"
_SUITES = {
    "baseline": _FIXTURES_DIR / "evaluation_questions.json",
    "v2": _FIXTURES_DIR / "benchmark_v2_questions.json",
}


def _pct(value: float | None) -> str:
    return f"{value * 100:.1f}%" if value is not None else "N/A"


def format_summary_table(report: dict) -> str:
    lines = [
        "=== CyberHub Manager v2 — RAG Benchmark Report ===",
        f"Mode            : {report['mode']}",
        f"Corpus          : {report['document_count']} approved docs / {report['chunk_count']} chunks (min_similarity={report['min_similarity']})",
        f"Test Cases      : {report['case_count']} total (retrievable={report['retrievable_count']}, conversational={report['conversational_count']}, refusal/security={report['refusal_count']})",
        "-" * 62,
        f"Overall Accuracy            : {_pct(report['overall_accuracy'])}",
        f"Retrieval Hit@1 (Top-1)     : {_pct(report['retrieval_hit_at_1'])}",
        f"Retrieval Hit@3 (Recall@3)  : {_pct(report['retrieval_hit_at_3'])}",
        f"Evidence Hit@3 (>= thresh)  : {_pct(report['evidence_hit_at_3'])}",
        f"MRR (Mean Reciprocal Rank)  : {report['mrr']}",
        f"NDCG@3                      : {report['ndcg_at_3']}",
        f"Citation Accuracy (Source)  : {_pct(report['expected_source_in_answer_rate'])}",
        f"Citation Coverage           : {_pct(report['citation_coverage_of_answered'])}",
        f"Keyword Accuracy (Exact)    : {_pct(report['keyword_accuracy'])}",
        f"Keyword Recall (Mean)       : {_pct(report['keyword_recall'])}",
        f"Abbreviation Accuracy       : {_pct(report['abbreviation_accuracy'])}",
        f"Conversational Accuracy     : {_pct(report['conversational_accuracy'])}",
        f"Correct Refusal Rate        : {_pct(report['correct_refusal_rate'])}",
        f"Permission Leaks            : {report['permission_leaks']}",
        f"Latency (Mean / P95)        : {report['mean_latency_ms']} ms / {report['p95_latency_ms']} ms",
    ]
    breakdown = report.get("category_breakdown") or {}
    if breakdown:
        lines.append("-" * 62)
        lines.append("Category Breakdown:")
        for cat, stats in breakdown.items():
            lines.append(
                f"  - {cat:<18} n={stats['count']:<3} acc={_pct(stats['accuracy']):<7} "
                f"hit@1={_pct(stats['hit_at_1']):<7} hit@3={_pct(stats['hit_at_3']):<7} mrr={stats['mrr']}"
            )
    failed = [c for c in report.get("cases", []) if not c.get("case_passed")]
    if failed:
        lines.append("-" * 62)
        lines.append(f"Unresolved cases ({len(failed)}):")
        for c in failed[:15]:
            lines.append(
                f"  * [{c['case_id']}] top3={c['top3_sources']} scores={c['top3_scores']} "
                f"grounded={c['grounded']} kw={c['keyword_hits']}/{c['expected_keywords']} audit={c['audit_result']}"
            )
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure:
            reconfigure(encoding="utf-8", errors="replace")

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--suite", choices=("baseline", "v2"), default="v2", help="Benchmark fixture suite")
    parser.add_argument("--questions", type=Path, help="Explicit path to a JSON evaluation fixture")
    parser.add_argument("--min-similarity", type=float, default=0.2)
    parser.add_argument("--output", type=Path, help="Write full JSON benchmark report to this path")
    parser.add_argument("--json", action="store_true", help="Print JSON summary instead of formatted table")
    parser.add_argument(
        "--min-accuracy",
        type=float,
        default=None,
        help="CI gate: fail with exit code 1 if overall_accuracy < threshold (e.g. 0.85)",
    )
    parser.add_argument(
        "--max-permission-leaks",
        type=int,
        default=None,
        help="CI gate: fail with exit code 1 if permission_leaks > threshold (e.g. 0)",
    )
    parser.add_argument(
        "--min-recall-at-3",
        type=float,
        default=None,
        help="CI gate: fail with exit code 1 if retrieval_hit_at_3 < threshold (e.g. 0.95)",
    )
    args = parser.parse_args(argv)

    question_path = args.questions if args.questions is not None else _SUITES[args.suite]
    report = evaluate(load_questions(question_path), min_similarity=args.min_similarity)
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    if args.json:
        print(json.dumps({key: value for key, value in report.items() if key != "cases"}, ensure_ascii=False, indent=2))
    else:
        print(format_summary_table(report))

    failures: list[str] = []
    if args.min_accuracy is not None and float(report["overall_accuracy"]) < args.min_accuracy:
        failures.append(
            f"overall_accuracy {_pct(report['overall_accuracy'])} < required {_pct(args.min_accuracy)}"
        )
    if args.max_permission_leaks is not None and int(report["permission_leaks"]) > args.max_permission_leaks:
        failures.append(
            f"permission_leaks {report['permission_leaks']} > allowed {args.max_permission_leaks}"
        )
    if (
        args.min_recall_at_3 is not None
        and report.get("retrieval_hit_at_3") is not None
        and float(report["retrieval_hit_at_3"]) < args.min_recall_at_3
    ):
        failures.append(
            f"retrieval_hit_at_3 {_pct(report['retrieval_hit_at_3'])} < required {_pct(args.min_recall_at_3)}"
        )

    if failures:
        print("CI GATE: FAIL — " + "; ".join(failures), file=sys.stderr)
        return 1
    if args.min_accuracy is not None or args.max_permission_leaks is not None or args.min_recall_at_3 is not None:
        print(
            f"CI GATE: PASS (overall_accuracy={_pct(report['overall_accuracy'])}, "
            f"recall@3={_pct(report['retrieval_hit_at_3'])}, permission_leaks={report['permission_leaks']})"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
