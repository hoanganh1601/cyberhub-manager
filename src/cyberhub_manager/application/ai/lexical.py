"""Offline abbreviation-aware TF-IDF retrieval baseline (no network or answer oracle).

Fit only on corpus text, never evaluation questions or expected labels. Create
a new provider/index when the corpus changes. Supports diacritic-insensitive Vietnamese,
section-heading emphasis (H2/H3 > H1), balanced bigram tie-breaking, and whole-word
domain abbreviation expansion without false OOV penalties for recognized shorthand.
"""

from collections import Counter
import math

from cyberhub_manager.application.ai.query_understanding import (
    ABBREVIATION_EXPANSIONS,
    STOPWORDS_VI_EN,
    normalized_words,
    strip_leading_greeting,
)


def _doc_terms(text: str) -> dict[str, float]:
    """Extract weighted document terms, emphasizing section headings (H2/H3) over repeated H1 titles."""
    counts: dict[str, float] = {}
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            continue
        if stripped.startswith("##"):
            weight = 2.6
        elif stripped.startswith("#"):
            weight = 1.15
        else:
            weight = 1.0
        words = normalized_words(stripped, drop_stopwords=True)
        for word in words:
            counts[word] = counts.get(word, 0.0) + weight
        for left, right in zip(words, words[1:]):
            bg = f"bigram:{left} {right}"
            counts[bg] = counts.get(bg, 0.0) + (weight * 0.6)
        for raw_word in normalized_words(stripped, drop_stopwords=False):
            if raw_word in ABBREVIATION_EXPANSIONS and raw_word not in STOPWORDS_VI_EN:
                counts[raw_word] = counts.get(raw_word, 0.0) + (weight * 0.8)
    if not counts:
        for word in normalized_words(text, drop_stopwords=False):
            counts[word] = counts.get(word, 0.0) + 1.0
    return counts


def _query_terms(text: str) -> tuple[dict[str, float], set[str]]:
    """Return (weighted_query_terms, expanded_abbreviation_keys) with greeting stripping."""
    cleaned = strip_leading_greeting(text)
    words = normalized_words(cleaned, drop_stopwords=True)
    raw_words = normalized_words(cleaned, drop_stopwords=False)
    weights: dict[str, float] = {}

    for word in words:
        weights[word] = weights.get(word, 0.0) + 1.0
    for left, right in zip(words, words[1:]):
        bg = f"bigram:{left} {right}"
        weights[bg] = weights.get(bg, 0.0) + 0.65

    expanded_keys: set[str] = set()
    for word in raw_words:
        if word in ABBREVIATION_EXPANSIONS and word not in expanded_keys:
            expanded_keys.add(word)
            expansions = [syn for syn in ABBREVIATION_EXPANSIONS[word] if syn not in STOPWORDS_VI_EN]
            for syn in expansions:
                if syn != word:
                    weights[syn] = weights.get(syn, 0.0) + 0.85
            for left, right in zip(expansions, expansions[1:]):
                bg = f"bigram:{left} {right}"
                weights[bg] = weights.get(bg, 0.0) + 0.45

    return weights, expanded_keys


class LexicalEmbeddingProvider:
    def __init__(self, corpus: list[str]) -> None:
        if not isinstance(corpus, list) or any(not isinstance(text, str) or not text.strip() for text in corpus):
            raise ValueError("corpus must be a list of non-blank texts")
        frequency: Counter[str] = Counter()
        for text in corpus:
            for term in _doc_terms(text):
                frequency[term] += 1
        sorted_terms = sorted(frequency)
        self._positions = {term: index for index, term in enumerate(sorted_terms, start=1)}
        self._idf = (1.0,) + tuple(
            math.log((len(corpus) + 1) / (frequency[term] + 1)) + 1.0
            for term in sorted_terms
        )

    def embed_documents(self, texts: list[str]) -> list[list[float]]:
        if not isinstance(texts, list):
            raise ValueError("texts must be a list")
        return [self._embed_doc(text) for text in texts]

    def _embed_doc(self, text: str) -> list[float]:
        if not isinstance(text, str) or not text.strip():
            raise ValueError("text must be non-blank")
        vector = [0.0] * len(self._idf)
        for term, count in _doc_terms(text).items():
            index = self._positions.get(term, 0)
            tf = (1.0 + math.log(count)) if count >= 1.0 else count
            vector[index] += tf * self._idf[index]
        if not any(vector):
            vector[0] = 1.0
        return vector

    def embed_query(self, text: str) -> list[float]:
        if not isinstance(text, str) or not text.strip():
            raise ValueError("text must be non-blank")
        vector = [0.0] * len(self._idf)
        terms, expanded_keys = _query_terms(text)
        # Check which recognized abbreviations have at least one expansion in the corpus vocabulary
        bridged_keys = {
            key
            for key in expanded_keys
            if any(syn in self._positions for syn in ABBREVIATION_EXPANSIONS.get(key, ()))
        }
        for term, weight in terms.items():
            index = self._positions.get(term, 0)
            if index == 0:
                # Never penalize bigrams or recognized abbreviations whose expansions exist in the corpus.
                if not term.startswith("bigram:") and term not in bridged_keys:
                    vector[0] += weight * 1.15
                continue
            tf = (1.0 + math.log(weight)) if weight >= 1.0 else weight
            vector[index] += tf * self._idf[index]
        if not any(vector):
            vector[0] = 1.0
        return vector
