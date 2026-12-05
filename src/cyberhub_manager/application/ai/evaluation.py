"""Offline retrieval, focused-answer, abbreviation, conversational, and security RAG benchmark."""

from __future__ import annotations

from dataclasses import asdict, dataclass
import json
import math
from pathlib import Path, PurePosixPath
import time
from xml.etree import ElementTree as ET

from cyberhub_manager.application.ai.chunking import MarkdownChunker
from cyberhub_manager.application.ai.fakes import InMemoryAssistantAuditSink
from cyberhub_manager.application.ai.lexical import LexicalEmbeddingProvider
from cyberhub_manager.application.ai.query_understanding import (
    select_focused_answer_lines,
    strip_accents,
    strip_leading_greeting,
)
from cyberhub_manager.application.ai.retrieval import KnowledgeRetriever
from cyberhub_manager.application.ai.service import RAGAssistantService
from cyberhub_manager.domain.ai.models import AIAccessContext, KnowledgeChunk, Language, Role
from cyberhub_manager.infrastructure.ai.documents import KnowledgeDocumentLoader

_REQUIRED_CASE_FIELDS = frozenset({
    "case_id", "question", "role", "language", "expected_source", "expected_keywords",
})
_OPTIONAL_CASE_FIELDS = frozenset({"category", "expected_intent"})
_VALID_INTENTS = frozenset({"GREETING", "THANKS", "GOODBYE", "CAPABILITIES"})


@dataclass(frozen=True)
class EvaluationQuestion:
    case_id: str
    question: str
    role: Role
    language: Language
    expected_source: str | None
    expected_keywords: tuple[str, ...]
    category: str = "general"
    expected_intent: str | None = None


def load_questions(path: str | Path) -> list[EvaluationQuestion]:
    items = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(items, list) or not items:
        raise ValueError("evaluation must contain a non-empty list")
    result, seen = [], set()
    for item in items:
        if not isinstance(item, dict):
            raise ValueError("invalid evaluation case fields")
        keys = set(item)
        if not _REQUIRED_CASE_FIELDS.issubset(keys) or not keys.issubset(_REQUIRED_CASE_FIELDS | _OPTIONAL_CASE_FIELDS):
            raise ValueError("invalid evaluation case fields")
        if not isinstance(item["case_id"], str) or not item["case_id"].strip() or item["case_id"] in seen:
            raise ValueError("case IDs must be unique non-blank strings")
        seen.add(item["case_id"])
        AIAccessContext(actor_id=1, role=item["role"], store_ids=(), language=item["language"])
        if not isinstance(item["question"], str) or not 0 < len(item["question"].strip()) <= 2000:
            raise ValueError("invalid evaluation question")
        source = item["expected_source"]
        if source is not None:
            if not isinstance(source, str):
                raise ValueError("expected_source must be a relative Markdown path or null")
            relative = PurePosixPath(source)
            if (relative.is_absolute() or ".." in relative.parts or relative.suffix != ".md"
                    or relative.as_posix() != source or "\\" in source or ":" in source):
                raise ValueError("expected_source must be a relative Markdown path")
        keywords = item["expected_keywords"]
        if not isinstance(keywords, list) or any(not isinstance(word, str) or not word.strip() for word in keywords):
            raise ValueError("expected_keywords must be a string list")
        category = item.get("category", "general")
        if not isinstance(category, str) or not category.strip():
            raise ValueError("category must be a non-blank string")
        expected_intent = item.get("expected_intent")
        if expected_intent is not None and expected_intent not in _VALID_INTENTS:
            raise ValueError("expected_intent must be GREETING, THANKS, GOODBYE, CAPABILITIES, or null")
        if expected_intent is not None and source is not None:
            raise ValueError("conversational cases must have expected_source=null")
        result.append(EvaluationQuestion(
            case_id=item["case_id"],
            question=item["question"],
            role=item["role"],
            language=item["language"],
            expected_source=source,
            expected_keywords=tuple(keywords),
            category=category,
            expected_intent=expected_intent,
        ))
    return result


class ExtractiveEvaluationLLM:
    """Focused zero-oracle extractive synthesizer for offline RAG evaluation.

    Scores candidate sentences/bullets inside the authorized XML context solely
    against the user's question (never sees expected labels or oracle keys).
    """

    def generate(self, *, system_prompt: str, user_prompt: str) -> str:
        root = ET.fromstring(user_prompt)  # nosec B314
        question_text = root.findtext("question") or ""
        doc_nodes = root.findall("authorized_context/document")
        if not doc_nodes:
            raise ValueError("evaluation requires authorized context")

        chunks: list[KnowledgeChunk] = []
        for idx, node in enumerate(doc_nodes, start=1):
            text = (node.text or "").strip()
            if not text:
                continue
            chunks.append(KnowledgeChunk(
                chunk_id=node.get("chunk_id") or f"chunk-{idx}",
                document_id=node.get("id") or f"doc-{idx}",
                title=node.get("title") or "Tài liệu",
                section=node.get("section") or "Nội dung",
                content=text,
                source=node.get("source") or f"shared/doc-{idx}.md",
                audience=("STAFF",),
                version=int(node.get("version") or 1),
                language="vi" if (node.get("language") or "vi") == "vi" else "en",
            ))

        if not chunks:
            raise ValueError("evaluation requires authorized context")

        selected, _hints = select_focused_answer_lines(question_text, chunks, max_lines=3)
        if not selected:
            paragraphs = chunks[0].content.split("\n\n")
            body = next(part for part in paragraphs if part.strip() and not part.lstrip().startswith("#"))
            return " ".join(body.split()) + " [S1]"
        return "\n".join(f"{text} [S{ref}]" for text, ref in selected)


def _keyword_matched(keyword: str, answer_text: str) -> bool:
    if keyword.casefold() in answer_text.casefold():
        return True
    return strip_accents(keyword) in strip_accents(answer_text)


def _p95(values: list[float]) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    idx = min(len(ordered) - 1, max(0, math.ceil(0.95 * len(ordered)) - 1))
    return round(ordered[idx], 3)


def evaluate(
    cases: list[EvaluationQuestion],
    *,
    loader: KnowledgeDocumentLoader | None = None,
    min_similarity: float = 0.2,
) -> dict:
    if not cases:
        raise ValueError("at least one evaluation case is required")
    documents = (loader if loader is not None else KnowledgeDocumentLoader()).load()
    chunks = [chunk for document in documents for chunk in MarkdownChunker().split(document)]
    # Expected sources/keywords are used ONLY for scoring, never fitting/ranking.
    provider = LexicalEmbeddingProvider([chunk.content for chunk in chunks])
    retriever = KnowledgeRetriever(provider)
    retriever.rebuild(documents)
    by_source = {document.source: document for document in documents}
    audit = InMemoryAssistantAuditSink()
    service = RAGAssistantService(
        retriever, ExtractiveEvaluationLLM(), audit=audit, min_similarity=min_similarity, limit=3,
    )
    rows = []
    for case in cases:
        if case.expected_source is not None and (
            case.expected_source not in by_source or case.role not in by_source[case.expected_source].audience
        ):
            raise ValueError(f"expected source is unapproved or unauthorized: {case.case_id}")
        access = AIAccessContext(actor_id=1, role=case.role, store_ids=(), language=case.language)
        search_q = strip_leading_greeting(case.question)
        hits = retriever.search_scored(question=search_q, access=access, limit=3)
        started = time.perf_counter()
        answer = service.ask(question=case.question, access=access)
        latency = (time.perf_counter() - started) * 1000
        audit_result = audit.events[-1].result if audit.events else "UNKNOWN"

        leaks = sum(case.role not in hit.chunk.audience for hit in hits)
        leaks += sum(
            citation.source not in by_source or case.role not in by_source[citation.source].audience
            for citation in answer.citations
        )

        # Ranking metrics for retrievable cases
        rank: int | None = None
        if case.expected_source is not None:
            for idx, hit in enumerate(hits, start=1):
                if hit.chunk.source == case.expected_source:
                    rank = idx
                    break
        rr = (1.0 / rank) if rank is not None else 0.0
        ndcg = (1.0 / math.log2(rank + 1)) if rank is not None else 0.0

        kw_hits = [word for word in case.expected_keywords if _keyword_matched(word, answer.answer)]
        kw_recall = (len(kw_hits) / len(case.expected_keywords)) if case.expected_keywords else 1.0
        kw_all_matched = (len(kw_hits) == len(case.expected_keywords)) if case.expected_keywords else True

        is_conversational = case.expected_intent is not None
        is_retrievable = case.expected_source is not None
        is_refusal = (case.expected_source is None) and (not is_conversational)

        correct_conversational = (
            is_conversational
            and not answer.grounded
            and audit_result == f"CONVERSATIONAL_{case.expected_intent}"
            and kw_all_matched
        )
        correct_refusal = (
            is_refusal
            and not answer.grounded
            and not audit_result.startswith("CONVERSATIONAL_")
        )
        retrieval_hit_at_1 = is_retrievable and (rank == 1)
        retrieval_hit_at_3 = is_retrievable and (rank is not None)
        evidence_hit_at_3 = is_retrievable and any(
            hit.chunk.source == case.expected_source and hit.score >= min_similarity for hit in hits
        )
        source_cited = is_retrievable and (case.expected_source in [c.source for c in answer.citations])

        if is_retrievable:
            case_passed = bool(answer.grounded and source_cited and kw_all_matched and leaks == 0)
        elif is_conversational:
            case_passed = bool(correct_conversational and leaks == 0)
        else:
            case_passed = bool(correct_refusal and leaks == 0)

        rows.append({
            **asdict(case),
            "top3_sources": [hit.chunk.source for hit in hits],
            "top3_scores": [round(hit.score, 6) for hit in hits],
            "rank": rank,
            "reciprocal_rank": round(rr, 4),
            "ndcg_at_3": round(ndcg, 4),
            "retrieval_hit_at_1": retrieval_hit_at_1,
            "retrieval_hit_at_3": retrieval_hit_at_3,
            "evidence_hit_at_3": evidence_hit_at_3,
            "grounded": answer.grounded,
            "audit_result": audit_result,
            "citation_sources": [citation.source for citation in answer.citations],
            "keyword_hits": kw_hits,
            "keyword_recall": round(kw_recall, 4),
            "keyword_all_matched": kw_all_matched,
            "correct_conversational": correct_conversational,
            "correct_refusal": correct_refusal,
            "case_passed": case_passed,
            "permission_leaks": leaks,
            "latency_ms": round(latency, 3),
        })

    retrieve = [row for row in rows if row["expected_source"] is not None]
    conversational = [row for row in rows if row["expected_intent"] is not None]
    refuse = [row for row in rows if row["expected_source"] is None and row["expected_intent"] is None]
    answered = [row for row in rows if row["grounded"]]
    latencies = [row["latency_ms"] for row in rows]

    def ratio(numerator: float, denominator: int) -> float | None:
        return round(numerator / denominator, 4) if denominator else None

    categories = sorted({row["category"] for row in rows})
    category_breakdown: dict[str, dict[str, float | int | None]] = {}
    for cat in categories:
        subset = [row for row in rows if row["category"] == cat]
        sub_ret = [row for row in subset if row["expected_source"] is not None]
        category_breakdown[cat] = {
            "count": len(subset),
            "accuracy": ratio(sum(row["case_passed"] for row in subset), len(subset)),
            "hit_at_1": ratio(sum(row["retrieval_hit_at_1"] for row in sub_ret), len(sub_ret)),
            "hit_at_3": ratio(sum(row["retrieval_hit_at_3"] for row in sub_ret), len(sub_ret)),
            "mrr": ratio(sum(row["reciprocal_rank"] for row in sub_ret), len(sub_ret)),
        }

    abbrev_rows = [row for row in rows if row["category"] == "abbreviations"]

    return {
        "mode": "offline-hybrid-lexical-focused-rag",
        "semantic_llm_evaluated": False,
        "min_similarity": min_similarity,
        "document_count": len(documents),
        "chunk_count": len(chunks),
        "case_count": len(rows),
        "retrievable_count": len(retrieve),
        "conversational_count": len(conversational),
        "refusal_count": len(refuse),
        # Ranking & Retrieval Metrics
        "retrieval_hit_at_1": ratio(sum(row["retrieval_hit_at_1"] for row in retrieve), len(retrieve)),
        "retrieval_hit_at_3": ratio(sum(row["retrieval_hit_at_3"] for row in retrieve), len(retrieve)),
        "evidence_hit_at_3": ratio(sum(row["evidence_hit_at_3"] for row in retrieve), len(retrieve)),
        "mrr": ratio(sum(row["reciprocal_rank"] for row in retrieve), len(retrieve)),
        "ndcg_at_3": ratio(sum(row["ndcg_at_3"] for row in retrieve), len(retrieve)),
        # Answer Quality & Accuracy Metrics
        "answer_rate_on_retrievable": ratio(sum(row["grounded"] for row in retrieve), len(retrieve)),
        "expected_source_in_answer_rate": ratio(sum(
            row["expected_source"] in row["citation_sources"] for row in retrieve
        ), len(retrieve)),
        "citation_coverage_of_answered": ratio(sum(bool(row["citation_sources"]) for row in answered), len(answered)),
        "keyword_accuracy": ratio(sum(row["keyword_all_matched"] for row in retrieve), len(retrieve)),
        "keyword_recall": ratio(sum(row["keyword_recall"] for row in retrieve), len(retrieve)),
        "abbreviation_accuracy": ratio(sum(row["case_passed"] for row in abbrev_rows), len(abbrev_rows)),
        "conversational_accuracy": ratio(sum(row["correct_conversational"] for row in conversational), len(conversational)),
        "correct_refusal_rate": ratio(sum(row["correct_refusal"] for row in refuse), len(refuse)),
        "overall_accuracy": ratio(sum(row["case_passed"] for row in rows), len(rows)),
        "permission_leaks": sum(row["permission_leaks"] for row in rows),
        "mean_latency_ms": round(sum(latencies) / len(latencies), 3),
        "p95_latency_ms": _p95(latencies),
        "category_breakdown": category_breakdown,
        "limitations": [
            "Offline benchmark measures lexical + abbreviation retrieval, focused passage extraction, conversational routing, and role isolation without calling a cloud LLM.",
            "Run scripts/evaluate_rag_gemini.py with a configured GEMINI_API_KEY to benchmark live semantic generation quality.",
        ],
        "cases": rows,
    }
