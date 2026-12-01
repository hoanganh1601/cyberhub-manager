"""NAPAS 247 VietQR (EMVCo Merchant-Presented QR) builder & pure-Python ISO/IEC 18004 QR encoder.

Zero external network calls, zero third-party packages, 100% standards-compliant:
- Exact EMVCo TLV format with NAPAS AID `A000000727` & service code `QRIBFTTA`.
- Exact CRC-16/CCITT-FALSE (`poly=0x1021`, `init=0xFFFF`).
- Pure-Python ISO/IEC 18004 QR Code Byte Mode encoder (Versions 1..12, ECC Level M,
  GF(256) Reed-Solomon, all 8 masks with penalty scoring, BCH format & version info)
  producing compact SVG path data scannable on all Vietnamese banking apps.
"""

from __future__ import annotations

from dataclasses import dataclass
import re
import secrets
import unicodedata

# ---------------------------------------------------------------------------
# Curated Vietnamese NAPAS 247 Bank Directory (official 6-digit BINs)
# ---------------------------------------------------------------------------
@dataclass(frozen=True, slots=True)
class VietQrBankInfo:
    bin: str
    short_name: str
    name: str


VIETQR_BANKS: tuple[VietQrBankInfo, ...] = (
    VietQrBankInfo("970422", "MB", "MB Bank (Ngân hàng Quân Đội)"),
    VietQrBankInfo("970436", "VCB", "Vietcombank (Ngoại Thương VN)"),
    VietQrBankInfo("970407", "TCB", "Techcombank (Kỹ Thương VN)"),
    VietQrBankInfo("970418", "BIDV", "BIDV (Đầu tư & Phát triển VN)"),
    VietQrBankInfo("970415", "ICB", "VietinBank (Công Thương VN)"),
    VietQrBankInfo("970416", "ACB", "ACB (Ngân hàng Á Châu)"),
    VietQrBankInfo("970432", "VPB", "VPBank (Việt Nam Thịnh Vượng)"),
    VietQrBankInfo("970423", "TPB", "TPBank (Tiên Phong)"),
    VietQrBankInfo("970403", "STB", "Sacombank (Sài Gòn Thương Tín)"),
    VietQrBankInfo("970441", "VIB", "VIB (Quốc Tế VN)"),
    VietQrBankInfo("970443", "SHB", "SHB (Sài Gòn - Hà Nội)"),
    VietQrBankInfo("970437", "HDB", "HDBank (Phát triển TP.HCM)"),
    VietQrBankInfo("970448", "OCB", "OCB (Phương Đông)"),
    VietQrBankInfo("970426", "MSB", "MSB (Hàng Hải VN)"),
    VietQrBankInfo("970405", "VBA", "Agribank (Nông nghiệp & PTNT)"),
    VietQrBankInfo("970431", "EIB", "Eximbank (Xuất Nhập Khẩu VN)"),
    VietQrBankInfo("970449", "LPB", "LPBank (Lộc Phát VN)"),
    VietQrBankInfo("970440", "SEAB", "SeABank (Đông Nam Á)"),
    VietQrBankInfo("970428", "NAB", "Nam A Bank (Nam Á)"),
    VietQrBankInfo("546034", "CAKE", "CAKE by VPBank"),
)

_BANKS_BY_BIN: dict[str, VietQrBankInfo] = {b.bin: b for b in VIETQR_BANKS}

# Non-ambiguous uppercase alphabet (excludes 0/O, 1/I/L) for transfer reference codes
_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
_INTENT_CODE_RE = re.compile(r"\b(VQ[A-Z0-9]{6})\b", re.IGNORECASE)


def find_bank_by_bin(bank_bin: str) -> VietQrBankInfo | None:
    return _BANKS_BY_BIN.get(bank_bin.strip())


def generate_intent_code() -> str:
    """Return a short, collision-resistant VietQR reference code like `VQ8K2M9A`."""
    return "VQ" + "".join(secrets.choice(_CODE_ALPHABET) for _ in range(6))


def extract_intent_code(transfer_content: str) -> str | None:
    """Extract canonical `VQxxxxxx` payment intent reference from noisy bank memo text."""
    if not transfer_content:
        return None
    normalized = sanitize_ascii_upper(transfer_content, max_len=255)
    match = _INTENT_CODE_RE.search(normalized)
    if match:
        return match.group(1).upper()
    # Fallback when bank strips spaces (e.g. `CYBERHUBVQ8K2M9A` or `MBVCB.123.VQ8K2M9A`)
    compact = re.search(r"VQ[A-Z0-9]{6}", normalized)
    return compact.group(0).upper() if compact else None


def sanitize_ascii_upper(raw: str, *, max_len: int = 50, allow_spaces: bool = True) -> str:
    """Strip Vietnamese diacritics and non-ASCII chars for bank-safe EMVCo fields."""
    text = raw.replace("đ", "d").replace("Đ", "D")
    decomposed = unicodedata.normalize("NFKD", text)
    ascii_only = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    pattern = r"[^A-Z0-9 ]" if allow_spaces else r"[^A-Z0-9]"
    cleaned = re.sub(pattern, " " if allow_spaces else "", ascii_only.upper())
    if allow_spaces:
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned[:max_len]


def _tlv(tag: str, value: str) -> str:
    return f"{tag}{len(value):02d}{value}"


def crc16_ccitt_false(data: bytes) -> int:
    """Standard EMVCo CRC-16/CCITT-FALSE (poly=0x1021, init=0xFFFF, xorout=0x0000)."""
    crc = 0xFFFF
    for byte in data:
        crc ^= byte << 8
        for _ in range(8):
            if crc & 0x8000:
                crc = ((crc << 1) ^ 0x1021) & 0xFFFF
            else:
                crc = (crc << 1) & 0xFFFF
    return crc


def build_vietqr_payload(
    *,
    bank_bin: str,
    account_number: str,
    amount: int | None = None,
    transfer_content: str = "",
) -> str:
    """Build a 100% standards-compliant NAPAS 247 VietQR EMVCo string."""
    clean_bin = re.sub(r"\D", "", bank_bin)
    clean_acc = re.sub(r"[^A-Za-z0-9]", "", account_number)
    if len(clean_bin) < 6 or not clean_acc:
        raise ValueError("Invalid NAPAS bank BIN or account number")

    beneficiary = _tlv("00", clean_bin) + _tlv("01", clean_acc)
    merchant_info = _tlv("00", "A000000727") + _tlv("01", beneficiary) + _tlv("02", "QRIBFTTA")

    is_dynamic = amount is not None and amount > 0
    parts = [
        _tlv("00", "01"),  # Payload Format Indicator
        _tlv("01", "12" if is_dynamic else "11"),  # 12 = Dynamic QR, 11 = Static QR
        _tlv("38", merchant_info),  # NAPAS VietQR Consumer Account Information
        _tlv("53", "704"),  # ISO-4217 VND
    ]
    if is_dynamic:
        parts.append(_tlv("54", str(int(amount))))
    parts.append(_tlv("58", "VN"))

    memo = sanitize_ascii_upper(transfer_content, max_len=50)
    if memo:
        parts.append(_tlv("62", _tlv("08", memo)))

    body = "".join(parts) + "6304"
    checksum = crc16_ccitt_false(body.encode("ascii"))
    return f"{body}{checksum:04X}"


# ---------------------------------------------------------------------------
# Pure-Python ISO/IEC 18004 QR Code Encoder (Versions 1..12, Byte Mode, ECC-M)
# ---------------------------------------------------------------------------
# (version, total_cw, ec_per_block, g1_blocks, g1_data_cw, g2_blocks, g2_data_cw, remainder_bits)
_QR_M_SPECS: tuple[tuple[int, int, int, int, int, int, int, int], ...] = (
    (1, 26, 10, 1, 16, 0, 0, 0),
    (2, 44, 16, 1, 28, 0, 0, 7),
    (3, 70, 26, 1, 44, 0, 0, 7),
    (4, 100, 18, 2, 32, 0, 0, 7),
    (5, 134, 24, 2, 43, 0, 0, 7),
    (6, 172, 16, 4, 27, 0, 0, 7),
    (7, 196, 18, 4, 31, 0, 0, 0),
    (8, 242, 22, 2, 38, 2, 39, 0),
    (9, 292, 22, 3, 36, 2, 37, 0),
    (10, 346, 26, 4, 43, 1, 44, 0),
    (11, 404, 30, 1, 50, 4, 51, 0),
    (12, 466, 22, 6, 36, 2, 37, 0),
)

_ALIGNMENT_COORDS: dict[int, tuple[int, ...]] = {
    1: (),
    2: (6, 18),
    3: (6, 22),
    4: (6, 26),
    5: (6, 30),
    6: (6, 34),
    7: (6, 22, 38),
    8: (6, 24, 42),
    9: (6, 26, 46),
    10: (6, 28, 50),
    11: (6, 30, 54),
    12: (6, 32, 58),
}

# Precomputed GF(256) exp/log tables with primitive polynomial 0x11D
_GF_EXP = [0] * 512
_GF_LOG = [0] * 256
_x = 1
for _i in range(255):
    _GF_EXP[_i] = _x
    _GF_LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _GF_EXP[_i] = _GF_EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    if a == 0 or b == 0:
        return 0
    return _GF_EXP[_GF_LOG[a] + _GF_LOG[b]]


def _rs_generator(degree: int) -> list[int]:
    poly = [1]
    for i in range(degree):
        next_poly = [0] * (len(poly) + 1)
        factor = _GF_EXP[i]
        for j, coeff in enumerate(poly):
            next_poly[j] ^= coeff
            next_poly[j + 1] ^= _gf_mul(coeff, factor)
        poly = next_poly
    return poly


def _rs_remainder(data: list[int], ec_len: int) -> list[int]:
    gen = _rs_generator(ec_len)
    rem = data + [0] * ec_len
    for i in range(len(data)):
        coef = rem[i]
        if coef != 0:
            for j in range(1, len(gen)):
                rem[i + j] ^= _gf_mul(gen[j], coef)
    return rem[len(data) :]


def _format_bits_ecc_m(mask: int) -> int:
    # ECC Level M indicator = 0b00
    data = (0b00 << 3) | mask
    rem = data << 10
    for shift in range(4, -1, -1):
        if rem & (1 << (shift + 10)):
            rem ^= 0x537 << shift
    return ((data << 10) | rem) ^ 0x5412


def _version_bits(version: int) -> int:
    rem = version << 12
    for shift in range(5, -1, -1):
        if rem & (1 << (shift + 12)):
            rem ^= 0x1F25 << shift
    return (version << 12) | rem


def _mask_condition(mask: int, r: int, c: int) -> bool:
    if mask == 0:
        return (r + c) % 2 == 0
    if mask == 1:
        return r % 2 == 0
    if mask == 2:
        return c % 3 == 0
    if mask == 3:
        return (r + c) % 3 == 0
    if mask == 4:
        return ((r // 2) + (c // 3)) % 2 == 0
    if mask == 5:
        return ((r * c) % 2) + ((r * c) % 3) == 0
    if mask == 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 == 0
    return (((r + c) % 2) + ((r * c) % 3)) % 2 == 0


def _place_format_info(matrix: list[list[bool]], size: int, mask: int) -> None:
    bits = _format_bits_ecc_m(mask)
    # Bit 14 is MSB, Bit 0 is LSB per ISO/IEC 18004 Fig. 25
    def bit(idx: int) -> bool:
        return bool((bits >> idx) & 1)

    # Copy 1 around top-left finder
    for i in range(6):
        matrix[8][i] = bit(14 - i)
    matrix[8][7] = bit(8)
    matrix[8][8] = bit(7)
    matrix[7][8] = bit(6)
    for i in range(6):
        matrix[5 - i][8] = bit(5 - i)

    # Copy 2 across bottom-left & top-right finders
    for i in range(7):
        matrix[size - 1 - i][8] = bit(14 - i)
    for i in range(8):
        matrix[8][size - 8 + i] = bit(7 - i)


def _penalty_score(matrix: list[list[bool]]) -> int:
    size = len(matrix)
    penalty = 0

    # N1: 5+ consecutive same-colored modules in row or column
    for r in range(size):
        run_val = matrix[r][0]
        run_len = 1
        for c in range(1, size):
            if matrix[r][c] == run_val:
                run_len += 1
            else:
                if run_len >= 5:
                    penalty += 3 + (run_len - 5)
                run_val = matrix[r][c]
                run_len = 1
        if run_len >= 5:
            penalty += 3 + (run_len - 5)

    for c in range(size):
        run_val = matrix[0][c]
        run_len = 1
        for r in range(1, size):
            if matrix[r][c] == run_val:
                run_len += 1
            else:
                if run_len >= 5:
                    penalty += 3 + (run_len - 5)
                run_val = matrix[r][c]
                run_len = 1
        if run_len >= 5:
            penalty += 3 + (run_len - 5)

    # N2: 2x2 same-colored blocks
    for r in range(size - 1):
        row0 = matrix[r]
        row1 = matrix[r + 1]
        for c in range(size - 1):
            v = row0[c]
            if v == row0[c + 1] == row1[c] == row1[c + 1]:
                penalty += 3

    # N3: finder-like patterns 10111010000 or 00001011101
    pat1 = (True, False, True, True, True, False, True, False, False, False, False)
    pat2 = (False, False, False, False, True, False, True, True, True, False, True)
    for r in range(size):
        row = matrix[r]
        for c in range(size - 10):
            seg = tuple(row[c : c + 11])
            if seg == pat1 or seg == pat2:
                penalty += 40
    for c in range(size):
        for r in range(size - 10):
            seg = tuple(matrix[r + k][c] for k in range(11))
            if seg == pat1 or seg == pat2:
                penalty += 40

    # N4: dark module balance around 50%
    dark = sum(1 for row in matrix for v in row if v)
    pct = (dark * 100) // (size * size)
    k = abs(pct - 50) // 5
    penalty += k * 10
    return penalty


def encode_qr_matrix(payload: str) -> list[list[bool]]:
    """Encode UTF-8/ASCII text into a standard ISO/IEC 18004 QR Code matrix (ECC-M)."""
    raw = payload.encode("utf-8")
    selected = None
    for spec in _QR_M_SPECS:
        version, _total, _ec, g1_n, g1_k, g2_n, g2_k, _rem = spec
        data_cw = g1_n * g1_k + g2_n * g2_k
        count_bits = 8 if version <= 9 else 16
        needed_bits = 4 + count_bits + len(raw) * 8
        if needed_bits <= data_cw * 8:
            selected = spec
            break
    if selected is None:
        raise ValueError("QR payload exceeds supported Version 12 ECC-M capacity")

    version, _total, ec_len, g1_n, g1_k, g2_n, g2_k, rem_bits = selected
    total_data_cw = g1_n * g1_k + g2_n * g2_k
    max_data_bits = total_data_cw * 8
    count_bits = 8 if version <= 9 else 16

    # 1. Bit stream: mode (0100) + length + payload bytes + terminator + padding
    bits: list[int] = [0, 1, 0, 0]
    for shift in range(count_bits - 1, -1, -1):
        bits.append((len(raw) >> shift) & 1)
    for b in raw:
        for shift in range(7, -1, -1):
            bits.append((b >> shift) & 1)
    term = min(4, max_data_bits - len(bits))
    bits.extend([0] * term)
    while len(bits) % 8 != 0:
        bits.append(0)

    data_bytes = [
        sum(bits[i + k] << (7 - k) for k in range(8))
        for i in range(0, len(bits), 8)
    ]
    pad_cycle = (0xEC, 0x11)
    pad_idx = 0
    while len(data_bytes) < total_data_cw:
        data_bytes.append(pad_cycle[pad_idx & 1])
        pad_idx += 1

    # 2. Split into Reed-Solomon blocks & compute EC codewords
    data_blocks: list[list[int]] = []
    ec_blocks: list[list[int]] = []
    pos = 0
    for _ in range(g1_n):
        blk = data_bytes[pos : pos + g1_k]
        pos += g1_k
        data_blocks.append(blk)
        ec_blocks.append(_rs_remainder(blk, ec_len))
    for _ in range(g2_n):
        blk = data_bytes[pos : pos + g2_k]
        pos += g2_k
        data_blocks.append(blk)
        ec_blocks.append(_rs_remainder(blk, ec_len))

    # 3. Interleave data then EC codewords into final bitstream
    final_codewords: list[int] = []
    max_k = max(len(b) for b in data_blocks)
    for i in range(max_k):
        for blk in data_blocks:
            if i < len(blk):
                final_codewords.append(blk[i])
    for i in range(ec_len):
        for ec in ec_blocks:
            final_codewords.append(ec[i])

    final_bits: list[bool] = []
    for cw in final_codewords:
        for shift in range(7, -1, -1):
            final_bits.append(bool((cw >> shift) & 1))
    final_bits.extend([False] * rem_bits)

    # 4. Initialize matrix and function patterns
    size = version * 4 + 17
    base = [[False] * size for _ in range(size)]
    is_func = [[False] * size for _ in range(size)]

    def set_func(r: int, c: int, val: bool) -> None:
        if 0 <= r < size and 0 <= c < size:
            base[r][c] = val
            is_func[r][c] = True

    # Finder patterns + 1-module white separators
    for fr, fc in ((0, 0), (0, size - 7), (size - 7, 0)):
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = fr + dr, fc + dc
                if 0 <= r < size and 0 <= c < size:
                    in_outer = 0 <= dr <= 6 and 0 <= dc <= 6
                    on_border = dr in (0, 6) or dc in (0, 6)
                    in_center = 2 <= dr <= 4 and 2 <= dc <= 4
                    set_func(r, c, in_outer and (on_border or in_center))

    # Timing patterns
    for i in range(8, size - 8):
        val = (i % 2) == 0
        set_func(6, i, val)
        set_func(i, 6, val)

    # Alignment patterns (skip only the 3 corners overlapping the finder patterns;
    # NEVER skip `(6, mid)` / `(mid, 6)` that intersect the timing lines on Version >= 7!)
    coords = _ALIGNMENT_COORDS[version]
    for ar in coords:
        for ac in coords:
            if (ar == coords[0] and ac in (coords[0], coords[-1])) or (
                ar == coords[-1] and ac == coords[0]
            ):
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    dark = max(abs(dr), abs(dc)) in (0, 2)
                    set_func(ar + dr, ac + dc, dark)

    # Reserve format info modules & dark module
    for i in range(9):
        if not is_func[8][i]:
            set_func(8, i, False)
        if not is_func[i][8]:
            set_func(i, 8, False)
    for i in range(size - 8, size):
        set_func(8, i, False)
        set_func(i, 8, False)
    set_func(size - 8, 8, True)  # mandatory dark module

    # Version information blocks for Version >= 7
    if version >= 7:
        vbits = _version_bits(version)
        for i in range(18):
            val = bool((vbits >> i) & 1)
            r = i // 3
            c = size - 11 + (i % 3)
            set_func(r, c, val)
            set_func(c, r, val)

    # 5. Place data bits in zig-zag columns
    bit_idx = 0
    upward = True
    col = size - 1
    while col > 0:
        if col == 6:
            col -= 1
        rows = range(size - 1, -1, -1) if upward else range(size)
        for r in rows:
            for dc in (0, -1):
                c = col + dc
                if not is_func[r][c]:
                    base[r][c] = final_bits[bit_idx] if bit_idx < len(final_bits) else False
                    bit_idx += 1
        upward = not upward
        col -= 2

    # 6. Evaluate all 8 masks and select minimum penalty
    best_matrix: list[list[bool]] | None = None
    best_score = 10**9
    for mask in range(8):
        cand = [row[:] for row in base]
        for r in range(size):
            for c in range(size):
                if not is_func[r][c] and _mask_condition(mask, r, c):
                    cand[r][c] = not cand[r][c]
        _place_format_info(cand, size, mask)
        score = _penalty_score(cand)
        if score < best_score:
            best_score = score
            best_matrix = cand

    assert best_matrix is not None
    return best_matrix


def qr_matrix_to_svg_path(matrix: list[list[bool]]) -> tuple[int, str]:
    """Convert QR boolean matrix into compact horizontal-run SVG `<path d='...'>`."""
    size = len(matrix)
    cmds: list[str] = []
    for r, row in enumerate(matrix):
        c = 0
        while c < size:
            if row[c]:
                start = c
                while c < size and row[c]:
                    c += 1
                cmds.append(f"M{start} {r}h{c - start}v1h-{c - start}z")
            else:
                c += 1
    return size, "".join(cmds)


def build_vietqr_svg_data(
    *,
    bank_bin: str,
    account_number: str,
    amount: int | None = None,
    transfer_content: str = "",
) -> tuple[str, int, str]:
    """Return `(emvco_payload, qr_size, svg_path_d)` ready for crisp client SVG rendering."""
    payload = build_vietqr_payload(
        bank_bin=bank_bin,
        account_number=account_number,
        amount=amount,
        transfer_content=transfer_content,
    )
    matrix = encode_qr_matrix(payload)
    size, svg_path = qr_matrix_to_svg_path(matrix)
    return payload, size, svg_path
