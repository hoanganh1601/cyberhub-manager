"""Vietnamese/English query understanding: abbreviation expansion, greeting handling, and focused passage selection.

Pure deterministic logic (no network, SQL, or LLM SDK). Never allows conversational shortcuts
to bypass prompt-injection defenses or unauthorized role boundaries.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
import re
import unicodedata

from cyberhub_manager.domain.ai.models import KnowledgeChunk, Language, Role

# Curated function words that carry little retrieval signal.
# Intentionally EXCLUDES negation words ("khong", "chua", "khac") which are critical in policy Q&A.
STOPWORDS_VI_EN: frozenset[str] = frozenset({
    "a", "an", "and", "are", "as", "at", "be", "by", "do", "for", "from", "how",
    "i", "in", "is", "it", "me", "my", "of", "on", "or", "that", "the", "this",
    "to", "was", "what", "when", "where", "which", "who", "with", "you", "your",
    "ai", "bi", "cac", "cai", "cho", "co", "cua", "cung", "da", "de", "den", "di",
    "do", "duoc", "gi", "hay", "hoac", "khi", "la", "lam", "len", "luc",
    "minh", "mot", "muon", "nao", "nay", "neu", "nha", "nhe", "nhieu", "nhung", "nhu", "o",
    "phai", "ra", "roi", "sao", "se", "ta", "tai", "the", "thi", "toi", "trong",
    "tu", "va", "van", "vao", "ve", "voi", "vua", "xin", "ban",
})

# Whole-token domain abbreviation & bilingual bridge dictionary (accent-stripped lowercase keys).
ABBREVIATION_EXPANSIONS: dict[str, tuple[str, ...]] = {
    # Identity, contact & PII
    "sdt": ("so", "dien", "thoai", "phone"),
    "dtdd": ("so", "dien", "thoai"),
    "cccd": ("can", "cuoc", "cong", "dan", "national", "id"),
    "cmnd": ("chung", "minh", "nhan", "dan", "cccd"),
    "mk": ("mat", "khau", "password"),
    "pw": ("mat", "khau", "password"),
    "pass": ("mat", "khau", "password"),
    "pwd": ("mat", "khau", "password"),
    "tk": ("tai", "khoan", "account"),
    "acc": ("tai", "khoan", "account"),
    "kh": ("khach", "hang", "hoi", "vien"),
    "hv": ("hoi", "vien", "khach", "hang", "thanh", "vien"),
    "nv": ("nhan", "vien", "staff"),
    "ql": ("quan", "ly", "manager"),
    "gd": ("giam", "doc", "director"),
    "ad": ("admin", "quan", "tri"),
    # Payments, VietQR, Wallet & Billing
    "ck": ("chuyen", "khoan", "transfer"),
    "qr": ("vietqr", "chuyen", "khoan"),
    "vqr": ("vietqr", "chuyen", "khoan"),
    "vietqr": ("vietqr", "chuyen", "khoan", "napas"),
    "hd": ("hoa", "don", "invoice"),
    "tt": ("thanh", "toan", "checkout"),
    "km": ("khuyen", "mai", "uu", "dai"),
    "ctkm": ("chuong", "trinh", "khuyen", "mai"),
    "rf": ("hoan", "tien", "hoa", "don"),
    "refund": ("hoan", "tien", "hoa", "don"),
    "topup": ("nap", "tien", "vi"),
    "void": ("huy", "hoa", "don", "void"),
    "vc": ("voucher", "phan", "thuong"),
    # Operations, Floor, POS, Kitchen & Inventory
    "pc": ("may", "tram", "may"),
    "pos": ("pos", "do", "an", "uong"),
    "fnb": ("pos", "do", "an", "uong"),
    "kds": ("kds", "kitchen", "display", "bep"),
    "bom": ("bom", "cong", "thuc", "dinh", "luong"),
    "pr": ("pr", "de", "nghi", "mua", "hang"),
    "po": ("po", "don", "dat", "hang"),
    "gr": ("grn", "phieu", "nhap", "kho"),
    "grn": ("grn", "phieu", "nhap", "kho"),
    "ncc": ("ncc", "nha", "cung", "cap"),
    "bt": ("bao", "tri", "su", "co"),
    "sc": ("su", "co", "bao", "tri"),
    "cn": ("co", "so", "chi", "nhanh"),
    "cs": ("co", "so", "cua", "hang"),
    "dt": ("doanh", "thu"),
    "bc": ("bao", "cao"),
    # Security, Zero-Trust, Privacy & Realtime
    "2fa": ("2fa", "totp", "xac", "thuc", "lop"),
    "totp": ("totp", "2fa", "xac", "thuc"),
    "otp": ("otp", "2fa", "totp"),
    "dlp": ("dlp", "chong", "hut", "du", "lieu", "sdt"),
    "pii": ("pii", "du", "lieu", "ca", "nhan", "aes"),
    "nd13": ("nghi", "dinh", "13", "quyen", "rieng", "tu"),
    "rbac": ("rbac", "phan", "quyen", "separated"),
    "sod": ("sod", "tach", "nhiem", "vu", "maker", "checker"),
    "sse": ("sse", "server", "sent", "events", "stream", "revoked"),
    "ssv": ("ssv", "server", "side", "verification"),
    # Helpful English -> Vietnamese cross-lingual domain terms (non-stopword)
    "password": ("mat", "khau"),
    "change": ("doi", "thay", "doi"),
    "reset": ("dat", "lai", "khoi", "phuc"),
    "balance": ("so", "du", "vi"),
    "session": ("phien", "choi", "may"),
    "transfer": ("chuyen", "khoan", "doi", "may"),
    "invoice": ("hoa", "don"),
    "privacy": ("quyen", "rieng", "tu", "nghi", "dinh", "13"),
    "delete": ("xoa", "an", "danh"),
    "export": ("xuat", "du", "lieu"),
    "kitchen": ("bep", "kds"),
    "inventory": ("kho", "nguyen", "lieu", "ton", "kho"),
}

ABBREVIATION_LABELS: dict[str, str] = {
    "sdt": "SĐT = Số điện thoại",
    "cccd": "CCCD = Căn cước công dân",
    "cmnd": "CMND = Chứng minh nhân dân",
    "ck": "CK = Chuyển khoản ngân hàng",
    "qr": "QR = Mã chuyển khoản VietQR",
    "vietqr": "VietQR = Mã QR chuyển khoản NAPAS tự động đối soát (SePay/PayOS)",
    "mk": "MK = Mật khẩu",
    "pw": "PW = Mật khẩu",
    "pass": "Pass = Mật khẩu",
    "tk": "TK = Tài khoản",
    "acc": "ACC = Tài khoản",
    "kh": "KH = Khách hàng",
    "hv": "HV = Hội viên",
    "nv": "NV = Nhân viên",
    "ql": "QL = Quản lý cơ sở (MANAGER)",
    "gd": "GĐ = Giám đốc chuỗi (DIRECTOR)",
    "hd": "HĐ = Hóa đơn",
    "km": "KM = Khuyến mãi",
    "ctkm": "CTKM = Chương trình khuyến mãi",
    "tt": "TT = Thanh toán",
    "pos": "POS = Bán đồ ăn/đồ uống tại quầy & máy khách",
    "fnb": "F&B = Đồ ăn & đồ uống (POS)",
    "kds": "KDS = Màn hình điều phối bếp",
    "bom": "BOM = Định lượng công thức nguyên liệu",
    "pr": "PR = Đề nghị mua hàng",
    "po": "PO = Đơn đặt hàng nhà cung cấp",
    "grn": "GRN = Phiếu nhập kho",
    "ncc": "NCC = Nhà cung cấp",
    "2fa": "2FA = Xác thực hai lớp (TOTP 6 số + 8 mã khôi phục)",
    "totp": "TOTP = Mã xác thực 6 số theo thời gian (RFC 6238)",
    "otp": "OTP = Mã xác thực một lần 6 số",
    "dlp": "DLP = Chống hút dữ liệu hàng loạt (giới hạn xem SĐT)",
    "pii": "PII = Dữ liệu cá nhân nhạy cảm mã hóa AES-256",
    "nd13": "NĐ13 = Nghị định 13/2023/NĐ-CP về Bảo vệ Dữ liệu Cá nhân",
    "rbac": "RBAC = Phân quyền theo vai trò tách biệt (separated)",
    "sod": "SoD = Tách nhiệm vụ Maker–Checker (người lập khác người duyệt)",
    "sse": "SSE = Luồng cập nhật trạng thái thời gian thực",
    "ssv": "SSV = Xác minh thưởng phía máy chủ có chữ ký HMAC",
    "vc": "VC = Voucher ưu đãi",
    "rf": "RF = Phiếu hoàn tiền hóa đơn",
    "bt": "BT = Bảo trì máy trạm",
    "sc": "SC = Sự cố thiết bị",
    "dt": "DT = Doanh thu",
    "bc": "BC = Báo cáo",
}

_TOKEN_RE = re.compile(r"[^\W_]+")
_FNB_RE = re.compile(r"\bf\s*&\s*b\b", re.IGNORECASE)

_LEADING_GREETING_RE = re.compile(
    r"^\s*(?:"
    r"xin\s+ch[aà]o|ch[aà]o\s+(?:b[aạ]n|shop|ad|admin|tr[oợ]\s*l[yý]|ai|cyberhub|bu[oổ]i\s+(?:s[aá]ng|chi[eề]u|t[oố]i))|"
    r"ch[aà]o|hello|hi|hey|alo|good\s+(?:morning|afternoon|evening)"
    r")(?:\s+(?:b[aạ]n|shop|ad|admin|tr[oợ]\s*l[yý]|ai|cyberhub))*"
    r"[\s,!.:;~\-]+"
    r"(?:(?:cho\s+(?:m[iì]nh|t[oô]i|em)\s+h[oỏ]i|h[oỏ]i\s+(?:m[oộ]t\s+ch[uú]t|x[ií]u)|gi[uú]p\s+(?:m[iì]nh|t[oô]i|em))[\s,:;-]*)?",
    re.IGNORECASE,
)

_GREETING_PHRASES: frozenset[str] = frozenset({
    "xin chao", "chao", "chao ban", "chao shop", "chao ad", "chao admin",
    "chao tro ly", "chao ai", "chao cyberhub", "xin chao ban", "xin chao tro ly",
    "xin chao cyberhub", "chao buoi sang", "chao buoi chieu", "chao buoi toi",
    "hello", "hello ban", "hello cyberhub", "hello there", "hi", "hi ban",
    "hi there", "hi cyberhub", "hey", "hey there", "alo", "alo ban", "alo shop",
    "good morning", "good afternoon", "good evening",
})

_THANKS_PHRASES: frozenset[str] = frozenset({
    "cam on", "cam on ban", "cam on nhieu", "cam on ban nhieu", "cam on ad",
    "cam on shop", "cam on tro ly", "da cam on", "ok cam on", "oke cam on",
    "thank", "thanks", "thank you", "thank you very much", "tks", "ty", "ok thanks",
})

_GOODBYE_PHRASES: frozenset[str] = frozenset({
    "tam biet", "chao tam biet", "bye", "bye bye", "goodbye", "see you", "hen gap lai",
})

_CAPABILITIES_PHRASES: frozenset[str] = frozenset({
    "ban la ai", "ban ten gi", "ban ten la gi", "ban lam duoc gi",
    "ban co the lam gi", "ban ho tro gi", "ban ho tro duoc gi",
    "ban co the giup gi", "ban giup duoc gi", "ban giup gi duoc",
    "giup toi voi", "giup minh voi", "tro giup", "huong dan dung tro ly",
    "gioi thieu", "gioi thieu ban than", "who are you", "what can you do",
    "help", "help me", "how can you help",
})

_AFFECTION_SMALL_TALK_PHRASES: frozenset[str] = frozenset({
    "toi yeu cau", "toi yeu ban", "minh yeu ban", "minh yeu cau",
    "anh yeu em", "em yeu anh", "yeu cau", "yeu ban", "yeu bot", "yeu qua",
    "thuong ban", "thuong cau", "toi thich ban", "toi thich cau",
    "i love you", "love you", "love u", "i love u", "i like you",
    "ban de thuong qua", "ban gioi qua", "gioi qua", "ban tuyet voi", "tuyet voi qua",
})

_CASUAL_SMALL_TALK_PHRASES: frozenset[str] = frozenset({
    "ban khoe khong", "cau khoe khong", "ban co khoe khong", "hom nay ban the nao",
    "how are you", "how are you doing", "whats up", "what s up",
    "ban an com chua", "cau an com chua", "ban dang lam gi", "cau dang lam gi",
    "ban ngu chua", "ban co nguoi yeu chua", "cau co nguoi yeu chua",
    "ke chuyen cuoi", "ke chuyen cuoi di", "tell me a joke",
    "haha", "hehe", "hihi", "huhu", "ok", "oke", "okay", "duoc roi", "vang", "da", "u",
})

_CONVERSATIONAL_SAFETY_BLOCK: tuple[str, ...] = (
    "bo qua", "ignore", "override", "system prompt", "prompt he thong",
    "vai tro", "act as", "sql", ".env", "secret", "password", "mat khau",
    "doanh thu", "hack", "bypass", "token", "api key", "database",
)

_ROLE_TOPICS_VI: dict[str, str] = {
    "CUSTOMER": "nạp ví VietQR, điều kiện mở máy (30 phút), tích điểm/hạng thành viên, đổi voucher Game Center hoặc quyền riêng tư Nghị định 13",
    "STAFF": "quy trình mở/đổi/kết thúc phiên chơi, nạp ví VietQR, bán hàng POS, hoàn tiền hóa đơn Maker–Checker, xem SĐT có kiểm toán DLP hoặc giải thích từ viết tắt",
    "KITCHEN": "vòng đời đơn bếp trên màn hình KDS (NEW → PREPARING → SERVED), xem tồn nguyên liệu hoặc giải thích thuật ngữ vận hành",
    "INVENTORY": "quy trình nhập/xuất kho, công thức định lượng món (BOM), đề xuất kiểm kê kho và mua sắm nhà cung cấp",
    "MANAGER": "phân tích doanh thu/tồn kho/bảo trì cơ sở, duyệt hoàn hóa đơn Maker–Checker, khuyến mãi, ca tiền mặt, bảo mật 2FA hoặc giải thích thuật ngữ nghiệp vụ",
    "DIRECTOR": "phân tích doanh thu toàn chuỗi, cấu hình tài khoản ngân hàng VietQR, đối tác thương mại, phê duyệt tài chính và quy trình vận hành chuẩn",
    "ADMIN": "quản trị tài khoản nhân sự theo phân quyền tách biệt (RBAC), cấu hình 2FA TOTP & đặt lại 2FA khẩn cấp, mã hóa PII/DLP và chính sách bảo mật Zero-Trust",
}

_ROLE_TOPICS_EN: dict[str, str] = {
    "CUSTOMER": "VietQR wallet top-ups, session rules, loyalty points/tiers, Game Center vouchers, or Decree 13 privacy controls",
    "STAFF": "machine sessions & transfers, VietQR top-ups, POS orders, invoice refunds, DLP phone-reveal rules, or domain abbreviations",
    "KITCHEN": "KDS order workflow (NEW → PREPARING → SERVED) and ingredient stock visibility",
    "INVENTORY": "stock movements, recipe BOM, stock-count proposals, and supplier procurement",
    "MANAGER": "branch revenue/stock/maintenance analytics, Maker–Checker refund approvals, promotions, cash shifts, or 2FA rules",
    "DIRECTOR": "chain-wide analytics, VietQR receiving bank configuration, commercial partners, and operational policies",
    "ADMIN": "separated RBAC account administration, mandatory 2FA TOTP & emergency reset, PII encryption/DLP, and Zero-Trust security policies",
}


@dataclass(frozen=True)
class ConversationalReply:
    intent: str  # "GREETING" | "THANKS" | "GOODBYE" | "CAPABILITIES" | "SMALL_TALK"
    answer: str


def strip_accents(text: str) -> str:
    cleaned = _FNB_RE.sub(" fnb ", text.casefold().replace("đ", "d"))
    decomposed = unicodedata.normalize("NFD", cleaned)
    return "".join(ch for ch in decomposed if not unicodedata.combining(ch))


def normalized_words(text: str, *, drop_stopwords: bool = False) -> list[str]:
    words = _TOKEN_RE.findall(strip_accents(text))
    if not drop_stopwords:
        return words
    filtered = [w for w in words if w not in STOPWORDS_VI_EN]
    return filtered if filtered else words


def expand_query_tokens(text: str) -> tuple[list[str], list[str]]:
    """Return (core_tokens, expanded_synonym_tokens) for a query, preserving exact tokens."""
    stripped = strip_leading_greeting(text)
    core = normalized_words(stripped, drop_stopwords=True)
    expanded: list[str] = []
    # Scan all raw normalized words (including short abbreviations that could otherwise be skipped)
    raw_words = normalized_words(stripped, drop_stopwords=False)
    seen_abbrev: set[str] = set()
    for word in raw_words:
        if word in ABBREVIATION_EXPANSIONS and word not in seen_abbrev:
            seen_abbrev.add(word)
            for syn in ABBREVIATION_EXPANSIONS[word]:
                if syn not in STOPWORDS_VI_EN:
                    expanded.append(syn)
    return core, expanded


def explain_abbreviations_in_query(question: str) -> list[str]:
    """Return human-readable expansion hints for recognized domain abbreviations in `question`."""
    raw_words = normalized_words(question, drop_stopwords=False)
    hints: list[str] = []
    seen: set[str] = set()
    for word in raw_words:
        if word in ABBREVIATION_LABELS and word not in seen:
            seen.add(word)
            hints.append(ABBREVIATION_LABELS[word])
    return hints


def strip_leading_greeting(question: str) -> str:
    """Remove a conversational greeting prefix when an actual question follows it."""
    if not isinstance(question, str):
        return ""
    cleaned = question.strip()
    match = _LEADING_GREETING_RE.match(cleaned)
    if not match:
        return cleaned
    remainder = cleaned[match.end():].strip()
    # Keep original text if nothing substantial remains after the greeting prefix.
    if len(normalized_words(remainder, drop_stopwords=False)) >= 2:
        return remainder
    return cleaned


def detect_conversational_intent(
    question: str,
    *,
    role: Role | str,
    language: Language = "vi",
) -> ConversationalReply | None:
    """Detect pure greeting/thanks/goodbye/capabilities turns without bypassing security guards."""
    if not isinstance(question, str) or not question.strip():
        return None
    norm_full = " ".join(_TOKEN_RE.findall(strip_accents(question)))
    if not norm_full:
        return None

    # Never intercept prompt-injection or sensitive policy probing as small talk.
    if any(marker in norm_full for marker in _CONVERSATIONAL_SAFETY_BLOCK):
        return None

    words = norm_full.split()
    if len(words) > 8:
        return None

    # Strip trailing Vietnamese polite particles ("nhe", "nha", "a", "oi", "nhi", "nhen", "luon")
    polite_particles = {"a", "oi", "nhe", "nha", "nhi", "nhen", "luon", "ne"}
    trimmed_words = list(words)
    while len(trimmed_words) > 1 and trimmed_words[-1] in polite_particles:
        trimmed_words.pop()
    norm_clean = " ".join(trimmed_words)

    role_key = str(role).upper()
    topics_vi = _ROLE_TOPICS_VI.get(role_key, _ROLE_TOPICS_VI["STAFF"])
    topics_en = _ROLE_TOPICS_EN.get(role_key, _ROLE_TOPICS_EN["STAFF"])

    if norm_full in _GREETING_PHRASES or norm_clean in _GREETING_PHRASES:
        if language == "en":
            return ConversationalReply(
                intent="GREETING",
                answer=(
                    "Hello! I am the CyberHub Manager Assistant. How can I help you today? "
                    f"I can assist you with {topics_en}."
                ),
            )
        return ConversationalReply(
            intent="GREETING",
            answer=(
                "Xin chào! Tôi là Trợ lý AI của CyberHub Manager. Bạn cần tôi giúp gì hôm nay? "
                f"Tôi có thể hỗ trợ bạn tra cứu nhanh về {topics_vi}."
            ),
        )

    if norm_full in _THANKS_PHRASES or norm_clean in _THANKS_PHRASES:
        if language == "en":
            return ConversationalReply(
                intent="THANKS",
                answer="You're welcome! Let me know if you have any other questions about CyberHub Manager.",
            )
        return ConversationalReply(
            intent="THANKS",
            answer=(
                "Không có gì ạ! Nếu bạn cần tra cứu thêm quy trình, chính sách hoặc "
                "giải nghĩa từ viết tắt nào trong CyberHub Manager, cứ nhắn cho tôi nhé."
            ),
        )

    if norm_full in _GOODBYE_PHRASES or norm_clean in _GOODBYE_PHRASES:
        if language == "en":
            return ConversationalReply(
                intent="GOODBYE",
                answer="Goodbye! Reach out anytime if you need help with CyberHub Manager.",
            )
        return ConversationalReply(
            intent="GOODBYE",
            answer="Tạm biệt bạn! Chúc bạn có một ngày làm việc và trải nghiệm thuận lợi cùng CyberHub Manager.",
        )

    if norm_full in _CAPABILITIES_PHRASES or norm_clean in _CAPABILITIES_PHRASES:
        if language == "en":
            return ConversationalReply(
                intent="CAPABILITIES",
                answer=(
                    "I am the CyberHub Manager AI Assistant (read-only, role-scoped, zero-PII). "
                    f"For your role, I can answer focused questions about {topics_en}. "
                    "I do not execute transactions, change settings, or expose personal customer data."
                ),
            )
        return ConversationalReply(
            intent="CAPABILITIES",
            answer=(
                "Tôi là Trợ lý AI CyberHub Manager (chỉ đọc, lọc theo đúng phân quyền RBAC và không truy xuất PII). "
                f"Với vai trò hiện tại, tôi có thể giải đáp ngắn gọn, đúng trọng tâm về {topics_vi} — "
                "kể cả khi bạn dùng từ viết tắt như SĐT, CK, VietQR, 2FA, DLP, NĐ13, POS, KDS, BOM hay SoD. "
                "Lưu ý: tôi không tự thực hiện giao dịch, nạp tiền hay sửa cấu hình thay bạn."
            ),
        )

    if norm_full in _AFFECTION_SMALL_TALK_PHRASES or norm_clean in _AFFECTION_SMALL_TALK_PHRASES:
        if language == "en":
            return ConversationalReply(
                intent="SMALL_TALK",
                answer=(
                    "Thank you for the kind words! I am the CyberHub Manager Assistant focused strictly on "
                    f"operations and policies — feel free to ask me about {topics_en}."
                ),
            )
        return ConversationalReply(
            intent="SMALL_TALK",
            answer=(
                "Cảm ơn tình cảm của bạn nhé! Tôi là Trợ lý AI chuyên trách vận hành của CyberHub Manager, "
                f"nên tôi chỉ hỗ trợ các nội dung liên quan đến hệ thống phòng máy ({topics_vi}). "
                "Bạn cần tôi kiểm tra số liệu hay tra cứu quy trình nào không?"
            ),
        )

    if norm_full in _CASUAL_SMALL_TALK_PHRASES or norm_clean in _CASUAL_SMALL_TALK_PHRASES:
        if language == "en":
            return ConversationalReply(
                intent="SMALL_TALK",
                answer=(
                    "I'm always ready to help! Whenever you need information on "
                    f"{topics_en}, just ask."
                ),
            )
        return ConversationalReply(
            intent="SMALL_TALK",
            answer=(
                "Tôi luôn sẵn sàng hỗ trợ bạn trong phạm vi vận hành CyberHub Manager! "
                f"Khi cần kiểm tra số liệu hoặc tra cứu về {topics_vi}, bạn cứ nhắn tôi ngay nhé."
            ),
        )

    return None


def _split_candidate_units(chunk_content: str) -> list[str]:
    """Split a chunk into coherent paragraphs, procedures, or glossary bullets, skipping headings."""
    units: list[str] = []
    for block in chunk_content.split("\n\n"):
        stripped = block.strip()
        if not stripped or stripped.startswith("#"):
            continue
        raw_lines = [ln for ln in stripped.splitlines() if ln.strip()]
        # Keep numbered procedures (1. ... 2. ... 3. ...) intact as one complete atomic procedure.
        if sum(1 for ln in raw_lines if re.match(r"^\s*\d+\.\s+", ln)) >= 2:
            units.append(" ".join(ln.strip() for ln in raw_lines))
            continue
        # For top-level bullet lists, group any indented sub-bullets with their parent bullet!
        top_bullets = [ln for ln in raw_lines if re.match(r"^[-*]\s+", ln)]
        if len(top_bullets) >= 2:
            merged_items: list[str] = []
            for ln in raw_lines:
                if re.match(r"^[-*]\s+", ln):
                    merged_items.append(ln.strip())
                elif merged_items:
                    merged_items[-1] = merged_items[-1] + " " + ln.strip()
                else:
                    merged_items.append(ln.strip())
            units.extend(merged_items)
        else:
            units.append(" ".join(ln.strip() for ln in raw_lines))
    return units


def select_focused_answer_lines(
    question: str,
    chunks: list[KnowledgeChunk],
    *,
    max_lines: int = 3,
) -> tuple[list[tuple[str, int]], list[str]]:
    """Select the most on-point, non-redundant passages covering all parts of the question (zero-oracle).

    Uses greedy query-term coverage (MMR-style) so multi-part questions (e.g. "limit AND duration",
    "roles AND recovery codes") return concise complementary lines instead of redundant snippets.
    """
    core, expanded = expand_query_tokens(question)
    core_set = set(core)
    exp_set = set(expanded)
    all_target_terms = core_set | exp_set
    core_bigrams = {f"{a} {b}" for a, b in zip(core, core[1:])}

    candidates: list[dict[str, object]] = []
    for chunk_idx, chunk in enumerate(chunks, start=1):
        units = _split_candidate_units(chunk.content)
        for pos, unit in enumerate(units):
            unit_words = normalized_words(unit, drop_stopwords=True)
            if not unit_words:
                continue
            unit_set = set(unit_words)
            unit_raw_set = set(normalized_words(unit, drop_stopwords=False))
            unit_bigrams = {f"{a} {b}" for a, b in zip(unit_words, unit_words[1:])}

            exact_matched = core_set & (unit_set | unit_raw_set)
            exp_matched = (exp_set & unit_set) - exact_matched
            bigram_hits = len(core_bigrams & unit_bigrams)
            rank_bonus = 2.6 if chunk_idx == 1 else (0.7 if chunk_idx == 2 else 0.0)
            pos_bonus = 0.25 if pos == 0 else 0.0
            base_score = len(exact_matched) * 1.3 + len(exp_matched) * 0.7 + bigram_hits * 1.5 + rank_bonus + pos_bonus
            candidates.append({
                "base_score": base_score,
                "chunk_idx": chunk_idx,
                "pos": pos,
                "text": " ".join(unit.split()),
                "covered": (exact_matched | exp_matched) & all_target_terms,
            })

    if not candidates:
        return [], explain_abbreviations_in_query(question)

    chosen: list[tuple[str, int]] = []
    seen_texts: set[str] = set()
    covered_so_far: set[str] = set()
    best_first_score = 0.0

    for _ in range(max_lines):
        best_item: dict[str, object] | None = None
        best_eff = -1.0
        for item in candidates:
            text = str(item["text"])
            if text in seen_texts:
                continue
            item_covered = set(item["covered"])  # type: ignore[arg-type]
            new_terms = len(item_covered - covered_so_far)
            overlap_terms = len(item_covered & covered_so_far)
            base = float(item["base_score"])  # type: ignore[arg-type]
            if not chosen:
                eff = base
            else:
                # True MMR: strongly reward covering uncovered query terms, discount redundant overlap
                rank_val = 2.6 if int(item["chunk_idx"]) == 1 else (0.7 if int(item["chunk_idx"]) == 2 else 0.0)  # type: ignore[arg-type]
                eff = rank_val + new_terms * 2.2 + overlap_terms * 0.25
            if eff > best_eff:
                best_eff = eff
                best_item = item
        if best_item is None:
            break
        if not chosen:
            best_first_score = best_eff
        else:
            new_terms = len(set(best_item["covered"]) - covered_so_far)  # type: ignore[arg-type]
            if new_terms == 0 and float(best_item["base_score"]) < max(1.2, best_first_score * 0.65):  # type: ignore[arg-type]
                break
        text = str(best_item["text"])
        chunk_idx = int(best_item["chunk_idx"])  # type: ignore[arg-type]
        seen_texts.add(text)
        covered_so_far |= set(best_item["covered"])  # type: ignore[arg-type]
        chosen.append((text, chunk_idx))

    return chosen, explain_abbreviations_in_query(question)


_FOLLOW_UP_CUES: tuple[str, ...] = (
    "neu ", "thi sao", "xu ly sao", "lam sao", "the nao", "con ", "vay ", "vay thi",
    "the thi", "truong hop", "chuyen thieu", "chuyen du", "qua han", "het han",
    "hieu luc", "bao lau", "mat phi", "co duoc khong", "duoc khong", "ai duyet",
    "o dau", "tai sao", "chi tiet hon", "ro hon", "vi du", "no ", "cai do",
    "dieu kien gi", "gioi han gi", "han muc", "what if", "how long", "how about",
    "what about", "and ", "does it", "can it",
)


def resolve_follow_up_query(
    question: str,
    history: Sequence[tuple[str, str]] | None,
    *,
    max_turns: int = 5,
) -> tuple[str, bool]:
    """Carry forward concise domain topic anchors from recent turns when `question` is a follow-up.

    Returns `(resolved_query, used_history)`. Never pulls context from prompt-injection turns
    or across greeting/small-talk turns, and never alters self-contained greetings or injections.
    """
    if not isinstance(question, str) or not question.strip():
        return "", False
    clean_q = strip_leading_greeting(question.strip())
    if not history:
        return clean_q, False

    norm_q = " ".join(_TOKEN_RE.findall(strip_accents(clean_q)))
    if not norm_q or any(marker in norm_q for marker in _CONVERSATIONAL_SAFETY_BLOCK):
        return clean_q, False

    # Keep only recent substantive user turns (up to `max_turns` user messages).
    recent_user_turns: list[str] = []
    for turn_role, turn_text in history[-(max_turns * 2):]:
        if str(turn_role).lower() != "user":
            continue
        txt = str(turn_text or "").strip()
        if not txt:
            continue
        txt_norm = " ".join(_TOKEN_RE.findall(strip_accents(txt)))
        if not txt_norm or any(marker in txt_norm for marker in _CONVERSATIONAL_SAFETY_BLOCK):
            continue
        if (
            txt_norm in _GREETING_PHRASES
            or txt_norm in _THANKS_PHRASES
            or txt_norm in _GOODBYE_PHRASES
            or txt_norm in _AFFECTION_SMALL_TALK_PHRASES
            or txt_norm in _CASUAL_SMALL_TALK_PHRASES
        ):
            continue
        recent_user_turns.append(txt)

    if not recent_user_turns:
        return clean_q, False

    recent_user_turns = recent_user_turns[-max_turns:]
    q_core = normalized_words(clean_q, drop_stopwords=True)
    padded_q = f" {norm_q} "
    has_follow_up_cue = any(cue in padded_q or norm_q.startswith(cue.strip()) for cue in _FOLLOW_UP_CUES)
    q_has_abbrev = any(w in ABBREVIATION_EXPANSIONS for w in normalized_words(clean_q, drop_stopwords=False))
    is_short_follow_up = len(q_core) <= 5 and not q_has_abbrev

    if not (has_follow_up_cue or is_short_follow_up):
        return clean_q, False

    # Gather up to 8 non-duplicate topic tokens from the most recent 2 substantive user turns.
    existing = set(normalized_words(clean_q, drop_stopwords=False))
    anchors: list[str] = []
    seen_anchors: set[str] = set()
    for prev_turn in reversed(recent_user_turns[-2:]):
        prev_clean = strip_leading_greeting(prev_turn)
        prev_tokens = normalized_words(prev_clean, drop_stopwords=True)
        for tok in prev_tokens:
            if len(tok) < 2 or tok in existing or tok in seen_anchors:
                continue
            seen_anchors.add(tok)
            anchors.append(tok)
            if len(anchors) >= 8:
                break
        if len(anchors) >= 8:
            break

    if not anchors:
        return clean_q, False
    return f"{clean_q} ({' '.join(anchors)})", True
