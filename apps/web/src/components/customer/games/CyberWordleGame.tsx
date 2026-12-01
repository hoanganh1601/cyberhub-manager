import { useCallback, useEffect, useMemo, useState } from "react";
import { Delete, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui";
import { playComboChime, playErrorBuzz, playTileFlip } from "@/lib/sound";
import { cn } from "@/lib/utils";

interface WordEntry {
  word: string;
  hint: string;
}

const WORD_BANK: WordEntry[] = [
  { word: "CYBER", hint: "Thế giới công nghệ tương lai" },
  { word: "GAMER", hint: "Chiến binh tại phòng máy" },
  { word: "FLASH", hint: "Lựu đạn gây mù trong FPS" },
  { word: "SMOKE", hint: "Bom khói che tầm nhìn đối thủ" },
  { word: "SPIKE", hint: "Mục tiêu đặt bom kinh điển Valorant" },
  { word: "ARENA", hint: "Đấu trường tranh tài Esports" },
  { word: "PIXEL", hint: "Đơn vị điểm ảnh màn hình" },
  { word: "NITRO", hint: "Bình tăng tốc siêu tốc độ" },
  { word: "SQUAD", hint: "Đội hình 4 người cùng combat" },
  { word: "LASER", hint: "Tia năng lượng cực mạnh" },
  { word: "SCORE", hint: "Điểm số tổng kết trận đấu" },
  { word: "SKILL", hint: "Kỹ năng cá nhân của tuyển thủ" },
  { word: "LEVEL", hint: "Cấp độ tăng tiến trong game" },
  { word: "QUEST", hint: "Nhiệm vụ săn thưởng RPG" },
  { word: "TURBO", hint: "Chế độ tăng xung nhịp hết cỡ" },
  { word: "NEXUS", hint: "Nhà chính cần bảo vệ trong MOBA" },
  { word: "ARMOR", hint: "Áo giáp giảm sát thương" },
  { word: "DRIFT", hint: "Kỹ thuật ôm cua xe đua" },
  { word: "BOOST", hint: "Đẩy năng lượng vượt giới hạn" },
  { word: "TITAN", hint: "Người khổng lồ huyền thoại" },
];

type LetterState = "correct" | "present" | "absent" | "empty";

const KB_ROWS = [
  ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
  ["A", "S", "D", "F", "G", "H", "J", "K", "L"],
  ["ENTER", "Z", "X", "C", "V", "B", "N", "M", "DEL"],
];

function evaluateGuess(guess: string, target: string): LetterState[] {
  const res: LetterState[] = Array(5).fill("absent");
  const counts: Record<string, number> = {};
  for (let i = 0; i < 5; i++) {
    if (guess[i] === target[i]) {
      res[i] = "correct";
    } else {
      counts[target[i]] = (counts[target[i]] ?? 0) + 1;
    }
  }
  for (let i = 0; i < 5; i++) {
    if (res[i] === "correct") continue;
    const ch = guess[i];
    if ((counts[ch] ?? 0) > 0) {
      res[i] = "present";
      counts[ch] -= 1;
    }
  }
  return res;
}

function randomEntry(): WordEntry {
  return WORD_BANK[Math.floor(Math.random() * WORD_BANK.length)];
}

export function CyberWordleGame({
  onScore,
  onWin,
}: {
  onScore: (score: number) => void;
  onWin: () => void;
}) {
  const [entry, setEntry] = useState<WordEntry>(randomEntry);
  const [guesses, setGuesses] = useState<string[]>([]);
  const [current, setCurrent] = useState("");
  const [status, setStatus] = useState<"playing" | "won" | "lost">("playing");
  const [shakeMsg, setShakeMsg] = useState<string | null>(null);
  const [shakeRow, setShakeRow] = useState<number | null>(null);

  const reset = useCallback(() => {
    setEntry(randomEntry());
    setGuesses([]);
    setCurrent("");
    setStatus("playing");
    setShakeMsg(null);
    setShakeRow(null);
    onScore(0);
  }, [onScore]);

  const submitGuess = useCallback(() => {
    if (status !== "playing") return;
    if (current.length !== 5) {
      setShakeMsg("Nhập đủ 5 chữ cái tiếng Anh không dấu!");
      setShakeRow(guesses.length);
      playErrorBuzz();
      window.setTimeout(() => setShakeRow(null), 340);
      return;
    }
    setShakeMsg(null);
    const nextGuesses = [...guesses, current];
    setGuesses(nextGuesses);
    setCurrent("");

    if (current === entry.word) {
      setStatus("won");
      const pts = Math.max(100, 700 - nextGuesses.length * 100);
      onScore(pts);
      playComboChime(3);
      onWin();
    } else if (nextGuesses.length >= 6) {
      setStatus("lost");
      playErrorBuzz();
    } else {
      playComboChime(1);
      onScore(nextGuesses.length * 15);
    }
  }, [current, entry.word, guesses, onScore, onWin, status]);

  const pressKey = useCallback(
    (key: string) => {
      if (status !== "playing") return;
      if (key === "ENTER") {
        submitGuess();
      } else if (key === "DEL" || key === "BACKSPACE") {
        setCurrent((c) => c.slice(0, -1));
        playTileFlip();
      } else if (/^[A-Z]$/.test(key) && current.length < 5) {
        setCurrent((c) => c + key);
        playTileFlip();
      }
    },
    [current.length, status, submitGuess],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toUpperCase();
      if (k === "ENTER" || k === "BACKSPACE" || /^[A-Z]$/.test(k)) {
        e.preventDefault();
        pressKey(k);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pressKey]);

  const keyStates = useMemo(() => {
    const rank: Record<LetterState, number> = { empty: 0, absent: 1, present: 2, correct: 3 };
    const map: Record<string, LetterState> = {};
    for (const g of guesses) {
      const evals = evaluateGuess(g, entry.word);
      for (let i = 0; i < 5; i++) {
        const ch = g[i];
        const st = evals[i];
        if (!map[ch] || rank[st] > rank[map[ch]]) map[ch] = st;
      }
    }
    return map;
  }, [entry.word, guesses]);

  return (
    <div className="flex flex-col items-center gap-3">
      <div className="flex w-full max-w-[340px] items-center justify-between gap-2 rounded-xl border border-cyan-400/25 bg-cyan-500/[0.08] px-3 py-2 text-xs">
        <span className="text-cyan-200">
          Gợi ý: <strong>{entry.hint}</strong>
        </span>
        <Button size="sm" variant="secondary" onClick={reset}>
          <RotateCcw className="h-3.5 w-3.5" />
          Từ khác
        </Button>
      </div>

      {/* 6x5 Wordle Grid */}
      <div className="grid grid-rows-6 gap-1.5">
        {Array.from({ length: 6 }, (_, row) => {
          const committed = row < guesses.length;
          const word = committed ? guesses[row] : row === guesses.length ? current : "";
          const evals = committed ? evaluateGuess(word, entry.word) : Array<LetterState>(5).fill("empty");
          return (
            <div
              key={row}
              className={cn("grid grid-cols-5 gap-1.5", shakeRow === row && "ch-animate-shake")}
            >
              {Array.from({ length: 5 }, (_, col) => {
                const ch = word[col] ?? "";
                const st = evals[col];
                return (
                  <div
                    key={`${col}-${committed ? "c" : ch}`}
                    style={committed ? { animationDelay: `${col * 95}ms` } : undefined}
                    className={cn(
                      "flex h-11 w-11 items-center justify-center rounded-xl border font-mono text-lg font-extrabold transition-colors",
                      committed && "ch-animate-wordle-flip",
                      !committed && ch && "ch-animate-tile-pop",
                      st === "correct"
                        ? "border-emerald-300 bg-emerald-500 text-slate-950 shadow-md shadow-emerald-500/30"
                        : st === "present"
                          ? "border-amber-300 bg-amber-500 text-slate-950 shadow-md shadow-amber-500/25"
                          : st === "absent"
                            ? "border-slate-700 bg-slate-800/90 text-slate-400"
                            : ch
                              ? "border-cyan-400/60 bg-slate-900 text-white"
                              : "border-white/10 bg-slate-950/70 text-transparent",
                    )}
                  >
                    {ch}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {shakeMsg && <div className="text-xs font-medium text-amber-300">{shakeMsg}</div>}
      {status === "lost" && (
        <div className="rounded-xl border border-rose-500/35 bg-rose-500/12 px-4 py-2 text-xs font-semibold text-rose-200">
          Hết lượt! Đáp án là <strong className="font-mono text-white">{entry.word}</strong> — bấm <strong>Từ khác</strong> để thử lại!
        </div>
      )}

      {/* Touch QWERTY Keyboard */}
      <div className="w-full max-w-[390px] space-y-1.5 pt-1 select-none">
        {KB_ROWS.map((row, rIdx) => (
          <div key={rIdx} className="flex justify-center gap-1">
            {row.map((k) => {
              const st = keyStates[k];
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => pressKey(k)}
                  className={cn(
                    "flex h-9 items-center justify-center rounded-lg border font-mono text-xs font-bold transition cursor-pointer",
                    k.length > 1 ? "px-2.5 text-xs" : "w-8 sm:w-9",
                    st === "correct"
                      ? "border-emerald-400/60 bg-emerald-500 text-slate-950"
                      : st === "present"
                        ? "border-amber-400/60 bg-amber-500 text-slate-950"
                        : st === "absent"
                          ? "border-slate-800 bg-slate-900/70 text-slate-500"
                          : "border-white/12 bg-white/[0.08] text-white hover:bg-cyan-500/20",
                  )}
                >
                  {k === "DEL" ? <Delete className="h-3.5 w-3.5" /> : k}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}
