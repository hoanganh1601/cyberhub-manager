export type MiniGameCode =
  | "2048"
  | "snake"
  | "memory"
  | "suika"
  | "aim"
  | "wordle"
  | "flappy"
  | "mines"
  | "bubble"
  | "candy";

export interface MiniGameMeta {
  code: MiniGameCode;
  name: string;
  icon: string;
  help: string;
  goalLabel: string;
  accentClass: string;
  badge?: string;
}

export const PLAYABLE_MINI_GAMES: Record<MiniGameCode, MiniGameMeta> = {
  suika: {
    code: "suika",
    name: "Suika Merge",
    icon: "🍉",
    help: "Di chuyển chuột/chạm để thả trái cây giống nhau ghép lên cấp lớn hơn. Đạt 200 điểm để mở thưởng!",
    goalLabel: "Mục tiêu: 200 điểm",
    accentClass: "from-rose-500/20 to-emerald-500/20 border-rose-400/35",
    badge: "HOT",
  },
  aim: {
    code: "aim",
    name: "Aim Lab Pro",
    icon: "🎯",
    help: "Luyện phản xạ Gridshot chuẩn Esports: bắn trúng 25 mục tiêu neon trong 25 giây!",
    goalLabel: "Mục tiêu: 25 mục tiêu / 25s",
    accentClass: "from-cyan-500/20 to-fuchsia-500/20 border-cyan-400/35",
    badge: "ESPORTS",
  },
  wordle: {
    code: "wordle",
    name: "Cyber Wordle",
    icon: "🔤",
    help: "Đoán từ tiếng Anh 5 chữ cái chủ đề Gaming/Tech trong tối đa 6 lượt theo gợi ý màu.",
    goalLabel: "Mục tiêu: Giải trong 6 lượt",
    accentClass: "from-indigo-500/20 to-emerald-500/20 border-indigo-400/35",
    badge: "TREND",
  },
  flappy: {
    code: "flappy",
    name: "Flappy Cyber",
    icon: "🚀",
    help: "Chạm màn hình hoặc nhấn Space/↑ điều khiển Drone Neon lách qua 8 cổng laser!",
    goalLabel: "Mục tiêu: 8 cổng laser",
    accentClass: "from-sky-500/20 to-fuchsia-500/20 border-sky-400/35",
    badge: "ARCADE",
  },
  mines: {
    code: "mines",
    name: "Neon Mines",
    icon: "💎",
    help: "Lật mở 8 ô kim cương an toàn trong két sắt 5×5 (tránh 4 quả mìn plasma) để mở thưởng!",
    goalLabel: "Mục tiêu: 8 ô an toàn",
    accentClass: "from-emerald-500/20 to-amber-500/20 border-emerald-400/35",
    badge: "TREND",
  },
  "2048": {
    code: "2048",
    name: "Cyber 2048",
    icon: "🔢",
    help: "Dùng phím mũi tên / WASD hoặc vuốt để ghép ô. Đạt ô 128 để mở khóa thưởng.",
    goalLabel: "Mục tiêu: Ô 128",
    accentClass: "from-violet-500/20 to-cyan-500/20 border-violet-400/35",
  },
  snake: {
    code: "snake",
    name: "Snake Arena",
    icon: "🐍",
    help: "Điều khiển rắn bằng phím mũi tên / WASD hoặc nút bên dưới ăn 5 mục tiêu.",
    goalLabel: "Mục tiêu: 5 điểm",
    accentClass: "from-emerald-500/20 to-teal-500/20 border-emerald-400/35",
  },
  memory: {
    code: "memory",
    name: "Puzzle ký ức",
    icon: "🧩",
    help: "Lật và ghép đủ 6 cặp biểu tượng CyberHub trong số lượt ít nhất.",
    goalLabel: "Mục tiêu: 6/6 cặp",
    accentClass: "from-amber-500/20 to-orange-500/20 border-amber-400/35",
  },
  bubble: {
    code: "bubble",
    name: "Bubble Blast",
    icon: "🫧",
    help: "Chạm nổ cụm ≥ 2 bong bóng plasma cùng màu để ghi combo lớn. Đạt 200 điểm trong 15 lượt!",
    goalLabel: "Mục tiêu: 200 điểm / 15 lượt",
    accentClass: "from-cyan-500/20 to-violet-500/20 border-cyan-400/35",
    badge: "NEW",
  },
  candy: {
    code: "candy",
    name: "Candy Match",
    icon: "🍬",
    help: "Hoán đổi 2 viên kẹo liền kề ghép hàng 3+ tạo chuỗi combo. Đạt 180 điểm trong 15 lượt!",
    goalLabel: "Mục tiêu: 180 điểm / 15 lượt",
    accentClass: "from-pink-500/20 to-amber-500/20 border-pink-400/35",
    badge: "NEW",
  },
};
