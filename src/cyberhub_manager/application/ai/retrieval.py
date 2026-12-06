"""Small in-memory cosine index and role-filtered knowledge retrieval.

Static 5A documents have explicit audiences, not live store/account data. An
AIAccessContext must already be authenticated by a backend adapter. This module
does not turn caller-supplied role/store values into a trustworthy identity.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
import math
from threading import RLock

from cyberhub_manager.application.ai.chunking import MarkdownChunker
from cyberhub_manager.infrastructure.ai.documents import KnowledgeDocumentLoader
from cyberhub_manager.domain.ai.errors import (
    DuplicateDocumentError,
    InvalidQuestionError,
    KnowledgeAccessError,
    KnowledgeIndexUnavailableError,
)
from cyberhub_manager.domain.ai.models import AIAccessContext, KnowledgeChunk, KnowledgeDocument
from cyberhub_manager.domain.ai.providers import EmbeddingProvider, validate_embedding, validate_embedding_batch


def normalize_question(question: str, *, max_chars: int = 2000) -> str:
    if type(max_chars) is not int or max_chars <= 0:
        raise ValueError("max_chars must be a positive integer")
    if not isinstance(question, str) or not question.strip() or len(question) > max_chars:
        raise InvalidQuestionError("question must be non-blank text within the input limit")
    return question.strip()


def is_allowed(chunk: KnowledgeChunk, access: AIAccessContext) -> bool:
    """No implicit ADMIN/role inheritance, store-data access or language filter."""
    if not isinstance(chunk, KnowledgeChunk) or not isinstance(access, AIAccessContext):
        raise TypeError("chunk and access must use the validated RAG contracts")
    return access.role in chunk.audience


def _unit(vector: list[float]) -> tuple[float, ...]:
    # Scaling before hypot avoids overflow/underflow for finite extreme vectors.
    scale = max(abs(value) for value in vector)
    scaled = [value / scale for value in vector]
    magnitude = math.hypot(*scaled)
    return tuple(value / magnitude for value in scaled)


def _cosine(left: tuple[float, ...], right: tuple[float, ...]) -> float:
    score = math.fsum(a * b for a, b in zip(left, right, strict=True))
    return max(-1.0, min(1.0, score))


@dataclass(frozen=True)
class RetrievalMatch:
    chunk: KnowledgeChunk
    score: float


@dataclass(frozen=True)
class _Entry:
    chunk: KnowledgeChunk
    vector: tuple[float, ...]


@dataclass(frozen=True)
class _Snapshot:
    entries: tuple[_Entry, ...]
    dimensions: int | None
    embedding: EmbeddingProvider


class CosineKnowledgeIndex:
    """An all-or-nothing snapshot; a failed reload leaves the index unavailable.

    Rebuilds are serialized, and old snapshots are invalidated before reading
    sources or calling embeddings. No persistence or incremental append is used.
    """

    def __init__(self) -> None:
        self._snapshot: _Snapshot | None = None
        self._state_lock = RLock()
        self._build_lock = RLock()

    def clear(self) -> None:
        with self._build_lock, self._state_lock:
            self._snapshot = None

    def rebuild(
        self,
        documents: Iterable[KnowledgeDocument],
        *,
        embedding: EmbeddingProvider,
        chunker: MarkdownChunker | None = None,
    ) -> None:
        with self._build_lock:
            self.clear()
            splitter = chunker if chunker is not None else MarkdownChunker()
            chunks = []
            document_ids: set[str] = set()
            chunk_ids: set[str] = set()
            for document in documents:
                if not isinstance(document, KnowledgeDocument):
                    raise TypeError("index inputs must be KnowledgeDocument objects")
                if document.document_id in document_ids:
                    raise DuplicateDocumentError("duplicate document ID during rebuild")
                document_ids.add(document.document_id)
                for chunk in splitter.split(document):
                    if chunk.chunk_id in chunk_ids:
                        raise DuplicateDocumentError("duplicate chunk ID during rebuild")
                    chunk_ids.add(chunk.chunk_id)
                    chunks.append(chunk)
            vectors = validate_embedding_batch(
                embedding.embed_documents([chunk.content for chunk in chunks]) if chunks else [],
                expected_count=len(chunks),
            )
            snapshot = _Snapshot(
                entries=tuple(_Entry(chunk, _unit(vector)) for chunk, vector in zip(chunks, vectors)),
                dimensions=len(vectors[0]) if vectors else None,
                embedding=embedding,
            )
            with self._state_lock:
                self._snapshot = snapshot

    def _read(self) -> _Snapshot:
        with self._state_lock:
            if self._snapshot is None:
                raise KnowledgeIndexUnavailableError("a complete knowledge index is unavailable")
            return self._snapshot

    def _assert_current(self, snapshot: _Snapshot) -> None:
        with self._state_lock:
            if self._snapshot is not snapshot:
                raise KnowledgeIndexUnavailableError("knowledge changed; retrieve context again")

    def search(
        self,
        *,
        question: str,
        access: AIAccessContext,
        embedding: EmbeddingProvider,
        limit: int = 5,
    ) -> list[RetrievalMatch]:
        question = normalize_question(question)
        if not isinstance(access, AIAccessContext):
            raise TypeError("access must be a backend-validated AIAccessContext")
        if type(limit) is not int or not 1 <= limit <= 20:
            raise ValueError("limit must be an integer from 1 to 20")
        snapshot = self._read()
        if snapshot.embedding is not embedding:
            raise KnowledgeIndexUnavailableError("embedding provider changed; rebuild the index")
        # Filter BEFORE query/scoring/top-k. Never let a high-scoring forbidden
        # chunk displace authorized results or reach the prompt/LLM.
        allowed = [entry for entry in snapshot.entries if is_allowed(entry.chunk, access)]
        if not allowed:
            self._assert_current(snapshot)
            return []
        query = _unit(validate_embedding(
            embedding.embed_query(question), expected_dimensions=snapshot.dimensions,
        ))
        matches = [RetrievalMatch(entry.chunk, _cosine(query, entry.vector)) for entry in allowed]
        matches.sort(key=lambda match: (-match.score, match.chunk.chunk_id))
        self._assert_current(snapshot)
        return matches[:limit]

    def authorize_context(
        self,
        chunks: Iterable[KnowledgeChunk],
        access: AIAccessContext,
    ) -> tuple[KnowledgeChunk, ...]:
        """Recheck role and exact current metadata/content, not just chunk IDs."""
        if not isinstance(access, AIAccessContext):
            raise TypeError("access must be a backend-validated AIAccessContext")
        snapshot = self._read()
        current = {entry.chunk.chunk_id: entry.chunk for entry in snapshot.entries}
        result = []
        seen: set[str] = set()
        for chunk in chunks:
            if (
                not isinstance(chunk, KnowledgeChunk)
                or current.get(chunk.chunk_id) != chunk
                or not is_allowed(chunk, access)
            ):
                raise KnowledgeAccessError("context is unauthorized or no longer current")
            if chunk.chunk_id not in seen:
                result.append(chunk)
                seen.add(chunk.chunk_id)
        self._assert_current(snapshot)
        return tuple(result)


    def related_context(self, chunks, access, *, max_documents=2, max_chunks=16):
        """Expand only selected authorized parent documents in source order."""
        snapshot = self._read()
        selected = self.authorize_context(chunks, access)
        self._assert_current(snapshot)
        ids = list(dict.fromkeys(chunk.document_id for chunk in selected))[:max_documents]
        expanded = [entry.chunk for document_id in ids for entry in snapshot.entries
                    if entry.chunk.document_id == document_id and is_allowed(entry.chunk, access)]
        if len(expanded) > max_chunks:
            from cyberhub_manager.domain.ai.errors import ContextBudgetError
            raise ContextBudgetError("related document context exceeds the chunk budget")
        self._assert_current(snapshot)
        return self.authorize_context(expanded, access)


class KnowledgeRetriever:
    """One injected embedding provider for both rebuilding and querying."""

    def __init__(
        self,
        embedding: EmbeddingProvider,
        *,
        index: CosineKnowledgeIndex | None = None,
    ) -> None:
        self._embedding = embedding
        self._index = index if index is not None else CosineKnowledgeIndex()

    def rebuild(self, documents: Iterable[KnowledgeDocument]) -> None:
        self._index.rebuild(documents, embedding=self._embedding)

    def refresh(self, loader: KnowledgeDocumentLoader) -> None:
        # Defer loader access until rebuild has invalidated the old snapshot.
        def documents():
            yield from loader.load()

        self.rebuild(documents())

    def search(
        self, *, question: str, access: AIAccessContext, limit: int = 5,
    ) -> list[KnowledgeChunk]:
        return [match.chunk for match in self.search_scored(question=question, access=access, limit=limit)]

    def search_scored(
        self, *, question: str, access: AIAccessContext, limit: int = 5,
    ) -> list[RetrievalMatch]:
        """Expose cosine scores for step 8's evidence threshold, not probabilities."""
        return self._index.search(
            question=question, access=access, embedding=self._embedding, limit=limit,
        )

    def authorize_context(
        self, chunks: Iterable[KnowledgeChunk], access: AIAccessContext,
    ) -> tuple[KnowledgeChunk, ...]:
        return self._index.authorize_context(chunks, access)

    def expand_context(self, chunks, access):
        """Default keeps the selected evidence unchanged; local runtime may expand it."""
        return self.authorize_context(chunks, access)


class HybridRRFKnowledgeRetriever:
    """Reciprocal Rank Fusion (RRF) combining Abbreviation-aware Lexical + Dense Semantic retrieval.

    Lexical retrieval is always available offline (exact codes, abbreviations, numbers like 10.000,
    2FA, NĐ13, KDS). When a dense retriever (e.g. Gemini Embedding) is configured and healthy, both
    role-filtered rankings are fused with RRF; if dense fails or is offline, it degrades seamlessly
    to lexical-only with zero downtime and zero permission leaks.
    """

    def __init__(
        self,
        lexical: KnowledgeRetriever,
        dense: KnowledgeRetriever | None = None,
        *,
        rrf_k: int = 60,
        lexical_weight: float = 0.50,
        dense_weight: float = 0.50,
    ) -> None:
        if type(rrf_k) is not int or rrf_k < 1:
            raise ValueError("rrf_k must be a positive integer")
        if lexical_weight <= 0 or dense_weight <= 0:
            raise ValueError("RRF weights must be positive")
        self._lexical = lexical
        self._dense = dense
        self._rrf_k = rrf_k
        self._lexical_weight = float(lexical_weight)
        self._dense_weight = float(dense_weight)
        self._dense_ready = False
        self._lock = RLock()

    @property
    def dense_enabled(self) -> bool:
        with self._lock:
            return self._dense is not None and self._dense_ready

    def rebuild(self, documents: Iterable[KnowledgeDocument]) -> None:
        doc_list = list(documents)
        with self._lock:
            self._lexical.rebuild(doc_list)
            self._dense_ready = False
            if self._dense is not None:
                try:
                    self._dense.rebuild(doc_list)
                    self._dense_ready = True
                except Exception:  # noqa: BLE001
                    # Fail safely to lexical-only if dense embedding API is unreachable.
                    self._dense_ready = False

    def search_scored_hybrid(
        self,
        *,
        question: str,
        access: AIAccessContext,
        limit: int = 5,
    ) -> tuple[list[RetrievalMatch], str]:
        """Return `(matches, retrieval_mode)` where `retrieval_mode` is `'hybrid_rrf'` or `'lexical_only'`."""
        candidate_limit = min(20, max(limit * 3, 10))
        lex_matches = self._lexical.search_scored(question=question, access=access, limit=candidate_limit)

        dense_matches: list[RetrievalMatch] = []
        with self._lock:
            dense_retriever = self._dense if self._dense_ready else None
        if dense_retriever is not None:
            try:
                dense_matches = dense_retriever.search_scored(
                    question=question, access=access, limit=candidate_limit,
                )
            except Exception:  # noqa: BLE001
                dense_matches = []

        if not dense_matches:
            return lex_matches[:limit], "lexical_only"

        lex_positive = [m for m in lex_matches if m.score > 0.0]
        dense_positive = [m for m in dense_matches if m.score > 0.0]
        if not dense_positive:
            return lex_matches[:limit], "lexical_only"

        lex_ranks: dict[str, tuple[int, RetrievalMatch]] = {
            m.chunk.chunk_id: (rank, m) for rank, m in enumerate(lex_positive, start=1)
        }
        dense_ranks: dict[str, tuple[int, RetrievalMatch]] = {
            m.chunk.chunk_id: (rank, m) for rank, m in enumerate(dense_positive, start=1)
        }
        all_ids = list(dict.fromkeys([*lex_ranks.keys(), *dense_ranks.keys()]))
        max_rrf = (self._lexical_weight + self._dense_weight) / (self._rrf_k + 1)

        fused: list[tuple[float, float, str, RetrievalMatch]] = []
        for cid in all_ids:
            lex_entry = lex_ranks.get(cid)
            dense_entry = dense_ranks.get(cid)
            chunk = lex_entry[1].chunk if lex_entry is not None else dense_entry[1].chunk  # type: ignore[index]
            if not is_allowed(chunk, access):
                continue
            rrf_raw = 0.0
            lex_score = 0.0
            dense_score = 0.0
            if lex_entry is not None:
                rrf_raw += self._lexical_weight / (self._rrf_k + lex_entry[0])
                lex_score = max(0.0, lex_entry[1].score)
            if dense_entry is not None:
                rrf_raw += self._dense_weight / (self._rrf_k + dense_entry[0])
                dense_score = max(0.0, dense_entry[1].score)
            rrf_norm = min(1.0, rrf_raw / max_rrf) if max_rrf > 0 else 0.0
            # Calibrate cosine evidence with consensus RRF boost without inflating zero-evidence noise.
            evidence = max(lex_score, dense_score)
            calibrated = round(min(1.0, evidence * (0.85 + 0.25 * rrf_norm)), 6)
            fused.append((rrf_raw, calibrated, cid, RetrievalMatch(chunk=chunk, score=calibrated)))

        fused.sort(key=lambda item: (-item[0], -item[1], item[2]))
        return [item[3] for item in fused[:limit]], "hybrid_rrf"

    def search_scored(
        self,
        *,
        question: str,
        access: AIAccessContext,
        limit: int = 5,
    ) -> list[RetrievalMatch]:
        matches, _mode = self.search_scored_hybrid(question=question, access=access, limit=limit)
        return matches

    def search(
        self,
        *,
        question: str,
        access: AIAccessContext,
        limit: int = 5,
    ) -> list[KnowledgeChunk]:
        return [match.chunk for match in self.search_scored(question=question, access=access, limit=limit)]
