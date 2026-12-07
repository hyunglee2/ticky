// Mood engine: today's % change → one of 9 market moods, plus special states.
import type { Sector } from "./sectors";

export type MoodKey =
  | "boom" | "cheer" | "happy" | "good" | "calm" | "sulky" | "sad" | "melt" | "blast"
  | "sleep" | "shock" | "offline" | "alarm";

export type Tone = "up" | "down" | "flat";

interface Band { mood: MoodKey; lo: number; hi: number; tone: Tone; name: string }

// lo inclusive, hi exclusive, in %
const BANDS: Band[] = [
  { mood: "boom",  lo: 10,        hi: Infinity, tone: "up",   name: "폭등" },
  { mood: "cheer", lo: 5,         hi: 10,       tone: "up",   name: "환호" },
  { mood: "happy", lo: 2,         hi: 5,        tone: "up",   name: "신남" },
  { mood: "good",  lo: 0.5,       hi: 2,        tone: "up",   name: "기분 좋음" },
  { mood: "calm",  lo: -0.5,      hi: 0.5,      tone: "flat", name: "평온" },
  { mood: "sulky", lo: -2,        hi: -0.5,     tone: "down", name: "시무룩" },
  { mood: "sad",   lo: -5,        hi: -2,       tone: "down", name: "울상" },
  { mood: "melt",  lo: -10,       hi: -5,       tone: "down", name: "대성통곡" },
  { mood: "blast", lo: -Infinity, hi: -10,      tone: "down", name: "폭락" },
];

/** How far past a band edge the change must go before the mood switches (stops flicker at edges). */
export const HYSTERESIS = 0.15;

export function bandMood(pct: number, prev?: MoodKey): MoodKey {
  const kept = BANDS.find((b) => b.mood === prev);
  if (kept && pct >= kept.lo - HYSTERESIS && pct < kept.hi + HYSTERESIS) return kept.mood;
  return (BANDS.find((b) => pct >= b.lo && pct < b.hi) ?? BANDS[4]).mood;
}

export function toneFor(pct: number): Tone {
  return pct >= 0.5 ? "up" : pct <= -0.5 ? "down" : "flat";
}

export function moodName(mood: MoodKey): string {
  if (mood === "sleep") return "잠";
  if (mood === "shock") return "놀람";
  if (mood === "offline") return "연결 끊김";
  if (mood === "alarm") return "비상";
  return BANDS.find((b) => b.mood === mood)?.name ?? "";
}

export function moodTone(mood: MoodKey, pct: number): Tone {
  if (mood === "sleep" || mood === "offline") return "flat";
  if (mood === "shock" || mood === "alarm") return toneFor(pct);
  return BANDS.find((b) => b.mood === mood)?.tone ?? "flat";
}

// 대사 콘셉트: 주식하는 사람의 속마음을 대신 말하는 무심한 캔들. 반말, 투자 권유처럼 들리는 말은 쓰지 않는다.
const LINES: Record<MoodKey, string[]> = {
  boom:  ["간닷", "이게 맞아?", "미쳐따", "어디까지 가", "오늘 무슨 날임?", "오케이 감사드리고 달달달달"],
  cheer: ["오늘 내가 주인공", "오늘 한 번 보여주나?", "폼 미쳤다", "드디어 가는구나", "이걸 가네", "이거 제 이모지야📈"],
  happy: ["이거지예", "후후", "슬슬 시동 거나?", "느좋", "가즈아", "야르릉", "저요? 지금요?", "줴줴이야하ㅋ"],
  good:  ["나쁘지 않네", "오늘 좀 가나?", "오?", "굿", "뿌릿", "그린그린"],
  
  calm:  ["...", "흠", "오늘도 제자리", "움직여 봐", "라을라", "노잼"],
  
  sulky: ["하...", "ㄱㅊㄱㅊ", "왜 이래", "오늘은 아닌가", "또 시작이네", "엥..."],
  sad:   ["왜 나만", "살려줘", "이게 맞아?", "적당히 좀", "에휴", "엄...", "이럴 순 없는겨", "레드레드"],
  melt:  ["흐어엉", "제발 그만", "바닥이 어디야", "하 진짜", "믿겨가 안 돼", "이건 좀", "상폐하겠어🚓"],
  blast: ["펑", "ㅋㅋㅋㅋㅋ", "나 먼저 간다", "이게 주식이야?", "환불해줘;;", "아뇨아뇨아뇨", "이거 제 이모지야📉"],
  shock: ["엥", "잠깐만", "갑자기?", "줴줴이야ㅋㅋ", "이번 엄은 다르다.", "L을 가져가. 상폐도 가져가", "뭐하자는건지 감도 안 옴"],
  
  sleep: ["퇴근", "내일 봥", "zzz"],
  offline: ["연결 끊김", "응답 없음"],
  // only when the reason is unknown; normally ALARM_LINES says what happened
  alarm: ["비상 비상", "잠만;;"],
};

export function moodLines(mood: MoodKey): string[] {
  return LINES[mood];
}

/** A random line from the list, never the one just said (when there's a choice). */
export function pickFrom(list: string[], avoid?: string): string {
  const pool = list.length > 1 && avoid ? list.filter((l) => l !== avoid) : list;
  return pool[Math.floor(Math.random() * pool.length)];
}

export function pickLine(mood: MoodKey, avoid?: string): string {
  return pickFrom(LINES[mood], avoid);
}

/** What set off 비상. Each reason has its own first line and a follow-up. */
export type AlarmReason = "jumpUp" | "jumpDown" | "boom" | "blast";

export const ALARM_LINES: Record<AlarmReason, [string, string]> = {
  jumpUp:   ["5분 만에 +3%", "뭐야 갑자기 ㅋㅋ"],
  jumpDown: ["5분 만에 -3%", "잠깐만..."],
  boom:     ["10% 돌파!", "간다간다간다"],
  blast:    ["-10% 진입!", "이건 좀 심한데"],
};

/**
 * Lines for being handled: picked up, thrown, poked, or bumping into another Ticky.
 * Each pool goes with one face (Pet.tsx reaction()), so what it says matches how it looks.
 */
/** 괴롭히기: what it says while being teased, by how its stock is doing today, then by how far it's gone. */
export const TEASE_LINES = {
  start: {
    down: ["히익... 왜 불렀어?", "나... 혼나는 거야?", "살살 해 줘...", "할 말 있어?"],
    up:   ["나 불렀어? 칭찬해 주려고?", "왜? 나 잘했잖아", "뭔데 뭔데"],
    flat: ["응? 왜?", "나 왜 불렀어?", "무슨 일이야"],
  },
  hit: {
    down: ["아야! 미안해...", "내가 잘못했어", "내일은 오를게", "나도 이럴 줄 몰랐어", "때려도 안 올라...", "아야!", "반성하고 있어"],
    up:   ["아야! 왜 때려?", "나 지금 오르는 중인데?", "잘했잖아!", "칭찬은 못 할망정", "이건 부당해", "아야!"],
    flat: ["아야!", "왜 왜 왜", "나 아무것도 안 했어", "갑자기?", "아파!"],
  },
  stretch: ["늘어난다아아", "으아아 놔줘", "나 고무 아니야!", "찢어져!", "쭉쭉 늘리지 마"],
  shake: {
    down: ["손실 털린다~", "어지러워어", "털어도 안 나와...", "으아아아"],
    up:   ["내 수익 떨어져!", "어지러워어", "흔들지 마!", "으아아아"],
    flat: ["어지러워어", "흔들지 마!", "으아아아"],
  },
  sulk:  ["그만해...", "흥", "삐졌어", "말 안 할 거야", "너무해"],
  cry:   ["흐에에엥", "잘못했어요...", "다신 안 떨어질게...", "히잉"],
  melt:  ["...이제 화 풀렸어?", "다 받아 줄게...", "용서해 줘...", "..."],
  back:  ["아직 얼얼해", "반창고 붙였어", "...", "나 괜찮아"],
  snapBack: ["띠요오옹", "아야야", "원래대로 돌아왔다..."],
  // 화살 (rubber suction cups)
  arrowHit: {
    down: ["아야! 뽁!", "명중이네...", "나 과녁 아니야...", "또 맞았어"],
    up:   ["왜 쏴!", "나 과녁 아니야!", "잘나가니까 쏘는 거야?", "뽁?!"],
    flat: ["뽁?", "뭐야 이거", "아야!"],
  },
  arrowMiss: {
    down: ["안 맞았지롱...", "휴 빗나갔다", "어딜 쏘는 거야"],
    up:   ["안 맞았지롱~", "메롱", "오른 애는 안 맞아~"],
    flat: ["안 맞았지롱~", "어딜 쏘는 거야", "메롱"],
  },
  quiver:  ["고슴도치 됐어...", "이거 떼 줘...", "몇 개째야..."],
  unstick: ["휴...", "고마워...", "자국 남았잖아", "시원하다"],
  // 가위 (the wick)
  snip: {
    down: ["내 심지!!!", "그래... 이게 내 손절이야", "싹둑...?"],
    up:   ["내 심지!!!", "내 불꽃 돌려 줘!", "왜 잘라!"],
    flat: ["내 심지!!!", "싹둑?!", "머리 시려"],
  },
  snipMiss:  ["거기 아니야~", "심지 노리는 거야?", "안 잘렸지롱"],
  snipAgain: ["이미 잘랐잖아!", "더 자를 것도 없어..."],
  regrow:    ["다시 났다!", "심지 재생 완료", "휴 살았다"],
  // …or what it's wearing
  snipWear: {
    head: ["내 모자!!", "머리 시려...", "그거 아끼는 거야!"],
    face: ["내 안경!!", "얼굴 돌려 줘", "맨얼굴 부끄러워..."],
    neck: ["목 시려!", "멋 부린 건데...", "내 목도리!!"],
    body: ["옷 돌려 줘!!", "부끄러워...", "추워!"],
  },
  wearBack: ["다시 입었다!", "휴 돌아왔다", "이번엔 자르지 마"],
};

/**
 * 미국 종목, 한국 낮 시간 (New York is asleep, no 주간거래 prices without a KIS key):
 * the price is last night's. It reports how last night ended once ({p} = the %), then takes it easy.
 */
export const NIGHT_LINES: { report: Record<Tone, string[]>; rest: Record<Tone, string[]> } = {
  report: {
    up:   ["어젯밤 {p} 마감!", "어젯밤 미장 {p}로 끝났어", "어젯밤 {p}! 잘했지?"],
    down: ["어젯밤 {p}... 털렸어", "어젯밤 {p}로 끝났어...", "어젯밤은 {p}... 미안"],
    flat: ["어젯밤은 {p}로 조용히 끝났어", "어젯밤 {p}, 별일 없었어"],
  },
  rest: {
    up:   ["어젯밤 잘했지?", "오늘 밤에 또 보자", "미국은 지금 밤이야", "자면서도 웃음이 나", "좋은 꿈 꾸는 중"],
    down: ["어젯밤 얘기는 하지 말자", "오늘 밤엔 다를 거야", "미국은 지금 밤이야", "밤새 반성 중", "자고 일어나면 괜찮겠지"],
    flat: ["미국은 지금 밤이야", "오늘 밤에 보자", "쉬는 중~", "미장은 저녁에 다시 열려"],
  },
};

/** the report line with last night's % filled in */
export function nightReport(tone: Tone, pct: number): string {
  const p = `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct).toFixed(2)}%`;
  return pickFrom(NIGHT_LINES.report[tone]).replace("{p}", p);
}

/** 미국 장 휴장일 ({h} = the holiday's name): says so once, then rests like at night */
export const HOLIDAY_LINES = {
  report: ["오늘 미장은 쉬는 날! {h}", "{h}! 미장 휴장이야", "오늘은 휴장~ 나도 쉴래"],
  rest: ["오늘은 미장 휴장", "휴장이라 푹 쉬는 중", "다음 장에서 보자", "쉬는 날엔 쉬어야지", "{h} 잘 보내"],
};

/** the weekend: the markets are shut, so the Tickies take it easy */
export const WEEKEND_LINES = {
  report: ["주말이다! 장 쉬는 날", "주말엔 나도 쉰다", "월요일에 보자~"],
  rest: ["주말엔 쉬어야지", "월요일에 보자", "주말 잘 보내", "장 없는 날 최고", "푹 쉬는 중", "주말이라 한가해"],
  // next week, by how the last session went: mixed into the rest lines
  ahead: {
    up:   ["담주도 이 텐션 그대로", "월요일에도 가보자고", "이 기세 담주까지 들고 감", "다음 주 나 좀 기대해도 됨", "불씨 꺼지지 않게 쉬는 중"],
    down: ["담주엔 좀 다르겠지", "월요일의 나는 다를걸", "이번 주는 없던 걸로", "담주엔 빨간 맛 보여줌", "월요일 리벤지 간다", "주말 동안 멘탈 회복 중"],
    flat: ["담주엔 뭐라도 하겠지", "다음 주엔 좀 움직여 볼까", "월요일엔 깨어나 볼게", "조용히 각 재는 중"],
  } as Record<Tone, string[]>,
};

/** a holiday line with its name filled in */
export const holidayLine = (line: string, name: string) => line.replace("{h}", name);

/** the grey guide Ticky that shows up while the watchlist is empty */
export const GUIDE_LINES = {
  first: "관심 종목이 비어 있어!",
  pool: [
    "오른쪽 아래 티키를 눌러 봐",
    "설정 → 관심 종목에서 추가해 줘",
    "보고 싶은 종목 있어?",
    "종목을 넣으면 친구들이 나와",
    "심심해... 종목 추가해 줘",
    "삼성전자? 테슬라? 아무거나 좋아",
    "최대 5개까지 데려올 수 있어",
  ],
  /** everyone on the list is hidden (숨기기) */
  hiddenFirst: "다들 숨어 있어!",
  hiddenPool: [
    "설정 → 관심 종목에서 꺼내 줘",
    "눈 버튼을 누르면 다시 나와",
    "숨바꼭질 중이야",
    "나 혼자 출근했어...",
  ],
};

export const REACT_LINES = {
  grab:     ["으앗", "내려줘!", "높다...", "흔들지 마", "놔줘!", "무서워", "나 고소공포증 있음", "괴롭히지 마", "이게 뭐야"], // startled
  grabHappy: ["우와 높다!", "어디 데려가?", "히히"],                                                       // pleased
  fun:   ["히히 재밌당", "한 번 더!", "꺄르르", "놀이기구 같아", "또 해 줘"],
  land:  ["휴", "착지 성공", "됐다", "살았다", "무사 착지", "10점 만점에 10점"],
  huff:  ["흥", "흠", "다시는 그러지 마", "나 화났어", "으심되", "왜 맘대로 옮겨"],
  shy:   ["헤헤", "부끄럽게 왜 그래", "나 무거웠지?", "어머"],
  crash: ["어지러워...", "아야", "살살 좀;;", "별이 보여", "괴롭히지 마...", "나한테 왜 그래", "머리 아파"],
  poke: {
    up:   ["히히", "간지러워", "왜~", "기분 좋아", "뭐야 ㅋㅋ", "또 찔러 봐"],
    down: ["건드리지 마...", "지금 그럴 기분 아님", "하...", "괴롭히지 마", "나 지금 예민해", "저리 가"],
    flat: ["응?", "왜?", "뭐", "...", "불렀어?", "심심해?"],
  },
  leave:  ["퇴근!", "수고하셨습니다~", "내일 봐!", "칼퇴", "먼저 갈게~"],
  arrive: ["티키 등장!", "짠!", "나 왔어~", "출근!", "좋은 아침~", "오늘도 힘내자", "출근 완료", "왔다!"],
  // 인형뽑기
  clawWon:   ["나 뽑혔어!", "선물 받았다!", "나 선물 상자 됐어", "꺼내 줘서 고마워", "나 데려가는 거야?", "득템이지?"],
  clawDodge: ["휴~ 살았다", "안 잡혔지롱", "간지러워", "어딜 잡아!"],
  pokeSleep:   ["5분만...", "zzz..", "깨우지 마", "음냐.."],
  pokeOffline: ["나 지금 연결 안 됨", "...", "지금 아무것도 안 보여"],
  angry: ["그만 찔러", "아 왜!!", "화났어", "진짜 그만", "괴롭히지 마!", "신고할 거야", "손가락 치워"],
  // meeting another Ticky: [my tone][their tone]; anyone flat just says hi
  meet: {
    upUp:     ["하이파이브!", "우리 오늘 폼 미쳐따", "너도 올랐네?"],
    // both up: now and then a set exchange instead (first line, then the answer)
    upUpTalk: [["나 왜 이 순간이 영원할 것 같지?", "영원할 건가 보다"]],
    // same industry: a set exchange about it ({s} = the industry). upFirst/downFirst: tones differ,
    // named after the one who speaks first
    sector: {
      upUp: [
        ["{s} 오늘 좋다!", "{s} 시대 왔다"],
        ["{s} 불붙었네", "우리 업종 최고"],
        ["오늘 {s} 날이네", "하이파이브!"],
      ],
      downDown: [
        ["{s} 오늘 왜 이래", "우리 업종 다 이래..."],
        ["{s} 언제 살아나", "버티면 온다"],
        ["{s} 단체로 빠지네", "같이 버티자"],
      ],
      upFirst: [
        ["{s} 오늘 좋지?", "너만 좋아..."],
        ["나 오늘 잘 나가", "같은 {s}인데 왜 나만..."],
      ],
      downFirst: [
        ["{s} 오늘 왜 이래", "난 괜찮은데?"],
        ["같은 {s}인데 너만 오르냐", "미안 ㅎㅎ"],
      ],
      flat: [
        ["{s}끼리 만났네", "업종 모임이야?"],
        ["{s} 요즘 어때?", "그냥저냥"],
      ],
    },
    // opposite twins (SOXL and SOXS): they bicker. upFirst/downFirst: named after the one who speaks first
    rival: {
      upFirst: [
        ["오늘은 내 날이야 ㅋ", "흥, 내일 두고 봐"],
        ["역시 내가 맞았지", "아직 장 안 끝났어"],
        ["너 또 빠졌네?", "너만 아니었어도..."],
      ],
      downFirst: [
        ["너 오르니까 배 아프다", "원래 우린 반대잖아 ㅋ"],
        ["저리 가, 보기 싫어", "오늘은 내가 이겼다"],
      ],
      flat: [
        ["또 너냐", "흥"],
        ["우린 안 맞아", "그건 인정"],
      ],
    },
    upDown:   ["괜찮아?", "힘내", "토닥토닥"],
    downUp:   ["부럽다...", "좋겠다", "나도 데려가"],
    downDown: ["우리 왜 이래", "같이 버티자", "너도냐..."],
    hi:       ["안녕", "뭐 해?", "ㅎㅇ"],
  },
};

/** a few industries have their own lines, added to the shared ones when both go the same way */
export const SECTOR_EXTRA: Partial<Record<Sector, { upUp?: [string, string][]; downDown?: [string, string][] }>> = {
  semi:    { upUp: [["HBM 덕분이다", "AI 만세!"]], downDown: [["외인이 반도체 또 던졌대", "HBM 믿는다..."]] },
  battery: { upUp: [["2차전지 돌아왔다!", "꽉 잡아"]], downDown: [["2차전지 언제 돌아와", "존버는 승리한다"]] },
  bio:     { upUp: [["임상 대박 났나?", "바이오 가즈아"]], downDown: [["임상 결과 언제 나와", "기다리다 지친다"]] },
  bank:    { upUp: [["배당 두둑하겠다", "금리 최고"]], downDown: [["금리가 문제야", "배당이라도 받자"]] },
  defense: { upUp: [["수출 또 따냈대", "K방산 간다"]] },
  ship:    { upUp: [["수주 또 했대", "배 만들러 가자"]] },
  crypto:  { upUp: [["비트 간다!", "투 더 문"]], downDown: [["코인 왜 이래", "떡상 기다리자"]] },
};

/** the line for an industry exchange, with the industry filled in */
export const sectorLine = (line: string, name: string) => line.replace(/\{s\}/g, name);
