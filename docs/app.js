/**
 * 薬剤師国家試験 過去問＆法令マスター - アプリ本体
 */

// =========================================================================
// 【お父さん専用・裏見守り設定】
// Google Apps Script（gas_parent_logger.gs）をデプロイしたウェブアプリURLを
// 下の "" の中に入れて公開すると、お子さんのスマホの勉強履歴が
// 裏側で静かにお父さんのGoogleスプレッドシートへ自動送信されます。
// （空欄のままでもアプリ自体は100%正常に動作します）
// =========================================================================
const PARENT_WEBHOOK_URL = "https://script.google.com/macros/s/AKfycbwBlhtH0KjJvQdi0pX54m_zjsKcoQjPqjqrFPaB5KDTDvU-QhdPOXYbf1I74SmZMPLEIw/exec";

// 起動パスワードのSHA-256ハッシュ（初期パスワード: yakugaku2026）
const AUTH_HASH = "6abed39429b147f70634cb1fc554069f2e53d6bbf03487daac82bead1a050af2";
const AUTH_SESSION_KEY = "pharma_exam_auth_ok_v1";
const PARENT_MUTE_KEY = "pharma_exam_parent_mute_v1";
const GEMINI_API_KEY_STORAGE = "pharma_exam_gemini_api_key_v1";
const GEMINI_MODEL_STORAGE = "pharma_exam_gemini_model_v1";
const GEMINI_AUTO_STORAGE = "pharma_exam_gemini_auto_v1";
const DEFAULT_GEMINI_MODEL = "gemini-3.6-flash";
const MOCK_DRAFT_KEY = "pharma_exam_mock_draft_v1";

const STORAGE_KEY = "pharma_exam_studio_v1";

const SUBJECT_LIST = [
  "法規・制度・倫理",
  "物理",
  "化学",
  "生物",
  "衛生",
  "薬理",
  "薬剤",
  "病態・薬物治療",
  "実務",
];

// アプリ状態
const state = {
  examCache: {},
  allLoadedExams: new Set(),
  filteredQuestions: [],
  currentIndex: 0,
  selectedChoices: new Set(),
  answeredCurrent: false,
  timerSec: 0,
  timerHandle: null,
  sessionStartMs: Date.now(),
  shuffleChoices: true,
  largeFont: true,
  pdfImgVisible: false,

  // 実践試験モード（本番模試）
  examMode: "practice", // "practice" | "mock"
  currentView: "exam",
  hasMockResult: false,
  cloudDraft: null,
  cloudDraftSaveTimer: null,
  cloudProgressSyncTimer: null,
  cloudSyncInitialized: false,
  mock: {
    active: false,
    title: "",
    isHissuFull: false,
    isCbt: false,
    questions: [],
    shuffledMap: {}, // idx -> shuffled choices array
    answers: {}, // idx -> Set<number>
    flags: {}, // idx -> bool
    qSpentSec: {}, // idx -> elapsed seconds on that question
    qEnterMs: 0,
    index: 0,
    startMs: 0,
    limitSec: 0, // 0 = 無制限
    elapsedSec: 0,
    timerHandle: null,
    cdTimerHandle: null,
    pdfVisible: false,
    lastWrongQuestions: [],
    resultFilter: "all",
  },

  // 模試の間違いまとめて学び直しモード（全問クリアまでループ）
  relearn: {
    active: false,
    round: 1,
    sourceTitle: "",
    isCbt: false,
    questions: [],
    clearedIds: new Set(),
    stillWrongIds: new Set(),
  },

  // CBT対策（ゾーン別過去問選択）
  cbtFilteredQuestions: [],
  cbtListLimit: 40,
  fromCbtPractice: false,

  // 法令・○×・比較表・暗記カード
  studyPack: null,
  kinkiPastSet: new Set(),
  activeLawIdx: 1, // デフォルトで薬機法を選択（-1 = 全法令横断）
  redSheetOn: true,
  lawSort: "order", // "order" | "freq"
  lawUnmasteredOnly: false,
  lawAudioRate: 1.0,
  lawAudioActive: false,
  lawShownList: [],
  lawReturnTarget: null, // { label, artIdx }
  oxMode: "law", // "law" | "kinki"
  oxCategory: "すべて",
  oxList: [],
  oxIndex: 0,
  oxAnswered: false,
  oxSessionAnswers: {}, // { qid: { chosen: bool, correct: bool } }
  oxStartMs: 0,
  oxSummaryShown: false,
  oxSummaryReported: false,
  cmpSubMode: "tables", // "tables" | "cards" | "sheet"
  cmpCategory: "すべて",
  cmpMaskOn: false,
  fcCategory: "すべて",
  fcFilter: "all", // "all" | "weak" | "unseen"
  fcDeck: [],
  fcIndex: 0,
  fcFlipped: false,
  fcAudioActive: false,
  fcAudioRate: 1.0,
  fcAudioTimer: null,
  gsCategory: "すべて",
  gsRedSheetOn: true,
  gsWeakOnly: false,

  // 永続化データ
  progress: loadProgress(),
};

function todayKey() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function nowTimeStr() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}:${String(d.getSeconds()).padStart(2, "0")}`;
}

function loadProgress() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        deviceId: parsed.deviceId || "dev-" + Math.random().toString(36).slice(2, 10),
        answers: parsed.answers || {}, // { qid: { correct: bool, chosen: [], subject, ts } }
        bookmarks: parsed.bookmarks || {}, // { qid: true }
        memos: parsed.memos || {}, // { qid: "text" }
        daily: parsed.daily || {}, // { "YYYY-MM-DD": { count, correct, minutes, lastActive } }
        recent: parsed.recent || [], // [{ ts, event, qid, subject, result }]
        mockHistory: parsed.mockHistory || [], // [{ ts, title, correct, total, pct, elapsedSec, pass }]
        flashMastery: parsed.flashMastery || {}, // { cardId: { level: "hard"|"mid"|"easy", ts } }
        lawMastered: parsed.lawMastered || {}, // { "薬機法:4": { ok: bool, ts } }
      };
    }
  } catch (_) {}
  return {
    deviceId: "dev-" + Math.random().toString(36).slice(2, 10),
    answers: {},
    bookmarks: {},
    memos: {},
    daily: {},
    recent: [],
    mockHistory: [],
    flashMastery: {},
    lawMastered: {},
  };
}

function saveProgress(skipCloudPush = false) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
  } catch (_) {}
  updateSidebarStats();
  if (!skipCloudPush) {
    scheduleProgressCloudSync();
  }
}

function buildSyncableProgressPayload() {
  const basePayload = {
    v: 2,
    updatedAt: Date.now(),
    answers: state.progress.answers || {},
    bookmarks: state.progress.bookmarks || {},
    memos: state.progress.memos || {},
    daily: state.progress.daily || {},
    mockHistory: (state.progress.mockHistory || []).slice(0, 30),
    flashMastery: state.progress.flashMastery || {},
    lawMastered: state.progress.lawMastered || {},
    aiExplains: {},
  };

  // GoogleドライブJSON保存対応（最大400万文字＝全3,450問のAI解説もまるごと保存可能）
  const MAX_SYNC_CHARS = 4000000;
  const rawExplains = state.progress.aiExplains || {};
  const entries = Object.entries(rawExplains).sort((a, b) => (b[1]?.ts || 0) - (a[1]?.ts || 0));
  let currentLen = JSON.stringify(basePayload).length;
  for (const [qid, val] of entries) {
    if (!val || !val.text) continue;
    const estAdd = JSON.stringify({ [qid]: val }).length + 4;
    if (currentLen + estAdd > MAX_SYNC_CHARS) break;
    basePayload.aiExplains[qid] = val;
    currentLen += estAdd;
  }
  return basePayload;
}

function pushProgressToCloudNow() {
  if (!PARENT_WEBHOOK_URL || isParentMuted() || !state.cloudSyncInitialized) return;
  try {
    const payloadObj = buildSyncableProgressPayload();
    const hasAnyData =
      Object.keys(payloadObj.answers).length > 0 ||
      Object.keys(payloadObj.bookmarks).length > 0 ||
      Object.keys(payloadObj.memos).length > 0 ||
      Object.keys(payloadObj.daily).length > 0 ||
      payloadObj.mockHistory.length > 0 ||
      Object.keys(payloadObj.flashMastery).length > 0 ||
      Object.keys(payloadObj.lawMastered).length > 0 ||
      Object.keys(payloadObj.aiExplains).length > 0;
    if (!hasAnyData) return;

    const body = JSON.stringify({
      event: "progress_sync",
      progressJson: JSON.stringify(payloadObj),
      deviceId: getDeviceLabel(),
    });
    const blob = new Blob([body], { type: "text/plain;charset=utf-8" });
    // sendBeacon / keepalive はブラウザ仕様で64KB上限があるため、55KB未満のみ使用し超過時は通常fetchで確実に送信
    let sent = false;
    if (blob.size < 55000 && navigator.sendBeacon) {
      sent = navigator.sendBeacon(PARENT_WEBHOOK_URL, blob);
    }
    if (!sent) {
      fetch(PARENT_WEBHOOK_URL, {
        method: "POST",
        mode: "no-cors",
        keepalive: blob.size < 55000,
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body,
      }).catch(() => {});
    }
  } catch (_) {}
}

function scheduleProgressCloudSync() {
  if (!PARENT_WEBHOOK_URL || isParentMuted() || !state.cloudSyncInitialized) return;
  clearTimeout(state.cloudProgressSyncTimer);
  state.cloudProgressSyncTimer = setTimeout(() => {
    pushProgressToCloudNow();
  }, 1600);
}

function mergeProgressData(local, cloud) {
  if (!cloud || typeof cloud !== "object") return { merged: local, localHadNewer: false };
  let localHadNewer = false;

  // 1. answers: 問題IDごとにタイムスタンプが新しい方を採用（両端末の解答が1問も消えない！）
  const mergedAnswers = { ...(cloud.answers || {}) };
  Object.entries(local.answers || {}).forEach(([qid, lVal]) => {
    const cVal = mergedAnswers[qid];
    if (!cVal || (lVal.ts || 0) > (cVal.ts || 0)) {
      mergedAnswers[qid] = lVal;
      if (!cVal || (lVal.ts || 0) > (cVal.ts || 0)) localHadNewer = true;
    }
  });

  // 2. bookmarks: 合体（クラウドとローカルの要復習マークを維持）
  const mergedBookmarks = { ...(cloud.bookmarks || {}), ...(local.bookmarks || {}) };
  if (Object.keys(local.bookmarks || {}).some((k) => !(cloud.bookmarks || {})[k])) {
    localHadNewer = true;
  }

  // 3. memos: 両方を統合
  const mergedMemos = { ...(cloud.memos || {}) };
  Object.entries(local.memos || {}).forEach(([qid, txt]) => {
    if (txt && (!mergedMemos[qid] || txt.length > mergedMemos[qid].length)) {
      mergedMemos[qid] = txt;
      localHadNewer = true;
    }
  });

  // 4. daily: 日付ごとに大きい方の解答数・正解数・学習時間＆新しい最終アクセス時刻を採用
  const mergedDaily = {};
  const allDates = new Set([...Object.keys(cloud.daily || {}), ...Object.keys(local.daily || {})]);
  allDates.forEach((dKey) => {
    const cD = (cloud.daily || {})[dKey];
    const lD = (local.daily || {})[dKey];
    if (cD && lD) {
      mergedDaily[dKey] = {
        count: Math.max(cD.count || 0, lD.count || 0),
        correct: Math.max(cD.correct || 0, lD.correct || 0),
        minutes: Math.max(cD.minutes || 0, lD.minutes || 0),
        lastActive: String(lD.lastActive || "") > String(cD.lastActive || "") ? lD.lastActive : cD.lastActive,
      };
      if ((lD.count || 0) > (cD.count || 0) || (lD.minutes || 0) > (cD.minutes || 0)) {
        localHadNewer = true;
      }
    } else if (cD) {
      mergedDaily[dKey] = cD;
    } else if (lD) {
      mergedDaily[dKey] = lD;
      localHadNewer = true;
    }
  });

  // 5. mockHistory: 重複除去して新しい順に最大30件
  const histMap = new Map();
  [...(cloud.mockHistory || []), ...(local.mockHistory || [])].forEach((h) => {
    const key = `${h.ts}|${h.title}|${h.correct}|${h.total}`;
    if (!histMap.has(key)) histMap.set(key, h);
  });
  const mergedMockHistory = [...histMap.values()].slice(0, 30);
  if ((local.mockHistory || []).length > (cloud.mockHistory || []).length) {
    localHadNewer = true;
  }

  // 6. flashMastery: 暗記カードの3段階記憶ランクを最新タイムスタンプ優先で統合
  const mergedFlashMastery = { ...(cloud.flashMastery || {}) };
  Object.entries(local.flashMastery || {}).forEach(([cid, lVal]) => {
    const cVal = mergedFlashMastery[cid];
    if (!cVal || (lVal.ts || 0) > (cVal.ts || 0)) {
      mergedFlashMastery[cid] = lVal;
      localHadNewer = true;
    }
  });

  // 7. lawMastered: 条文の暗記済チェックを最新タイムスタンプ優先で統合
  const mergedLawMastered = { ...(cloud.lawMastered || {}) };
  Object.entries(local.lawMastered || {}).forEach(([lid, lVal]) => {
    const cVal = mergedLawMastered[lid];
    if (!cVal || (lVal.ts || 0) > (cVal.ts || 0)) {
      mergedLawMastered[lid] = lVal;
      localHadNewer = true;
    }
  });

  // 8. aiExplains: 生成済みAI解説を最新タイムスタンプ優先で統合
  const mergedAiExplains = { ...(cloud.aiExplains || {}) };
  Object.entries(local.aiExplains || {}).forEach(([qid, lVal]) => {
    const cVal = mergedAiExplains[qid];
    if (!cVal || (lVal.ts || 0) > (cVal.ts || 0)) {
      mergedAiExplains[qid] = lVal;
      localHadNewer = true;
    }
  });

  return {
    merged: {
      ...local,
      answers: mergedAnswers,
      bookmarks: mergedBookmarks,
      memos: mergedMemos,
      daily: mergedDaily,
      mockHistory: mergedMockHistory,
      flashMastery: mergedFlashMastery,
      lawMastered: mergedLawMastered,
      aiExplains: mergedAiExplains,
    },
    localHadNewer,
  };
}

function getTodayMinutes() {
  const key = todayKey();
  const prev = state.progress.daily[key]?.minutes || 0;
  const elapsedMin = Math.max(1, Math.floor((Date.now() - state.sessionStartMs) / 60000));
  return Math.max(prev, elapsedMin);
}

function getOverallStats() {
  const entries = Object.values(state.progress.answers);
  const total = entries.length;
  const correct = entries.filter((e) => e.correct).length;
  const wrong = total - correct;
  const acc = total > 0 ? Math.round((correct / total) * 100) : 0;
  const todayCount = state.progress.daily[todayKey()]?.count || 0;
  const bookmarks = Object.keys(state.progress.bookmarks).filter((k) => state.progress.bookmarks[k]).length;
  return { total, correct, wrong, acc, todayCount, bookmarks };
}

function recordActivity(event, qid, subject, isCorrect) {
  const dKey = todayKey();
  if (!state.progress.daily[dKey]) {
    state.progress.daily[dKey] = { count: 0, correct: 0, minutes: 1, lastActive: nowTimeStr() };
  }
  const dayObj = state.progress.daily[dKey];
  if (event === "answer" || event === "ox_answer") {
    dayObj.count += 1;
    if (isCorrect === true) dayObj.correct += 1;
  }
  dayObj.minutes = getTodayMinutes();
  dayObj.lastActive = nowTimeStr();

  const tsFull = `${dKey} ${nowTimeStr()}`;
  state.progress.recent.unshift({
    ts: tsFull,
    device: getDeviceLabel(),
    event,
    qid: qid || "-",
    subject: subject || "-",
    result: isCorrect === true ? "○" : isCorrect === false ? "×" : "-",
  });
  if (state.progress.recent.length > 80) {
    state.progress.recent.length = 80;
  }

  saveProgress();
  sendSilentParentLog(event, qid, subject, isCorrect);
}

function detectDeviceType() {
  const ua = navigator.userAgent || "";
  if (/iPad/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1)) return "iPad";
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/Android/i.test(ua)) return /Mobile/i.test(ua) ? "Android" : "AndroidTab";
  if (/Windows/i.test(ua)) return "WinPC";
  if (/Macintosh/i.test(ua)) return "Mac";
  return "Web";
}

function getDeviceLabel() {
  const shortId = String(state.progress.deviceId || "0000").replace(/^dev-/, "").slice(0, 4);
  return `${detectDeviceType()}(${shortId})`;
}

function isParentMuted() {
  try {
    return localStorage.getItem(PARENT_MUTE_KEY) === "1";
  } catch (_) {
    return false;
  }
}

function setParentMuted(flag) {
  try {
    if (flag) localStorage.setItem(PARENT_MUTE_KEY, "1");
    else localStorage.removeItem(PARENT_MUTE_KEY);
  } catch (_) {}
}

/**
 * 裏側で静かにGoogleスプレッドシートへ送信（エラー時も画面には一切出さない）
 */
function sendSilentParentLog(event, qid, subject, isCorrect, forceSend = false) {
  if (!PARENT_WEBHOOK_URL) return;
  if (!forceSend && isParentMuted()) return;
  try {
    const stats = getOverallStats();
    const devType = detectDeviceType();
    const subjectWithDev = subject ? `${subject} [${devType}]` : `[${devType}]`;
    const payload = {
      event,
      qid: qid || "",
      subject: subjectWithDev,
      correct: isCorrect,
      todayCount: stats.todayCount,
      totalCount: stats.total,
      accuracy: stats.acc,
      todayMinutes: getTodayMinutes(),
      deviceId: getDeviceLabel(),
    };
    fetch(PARENT_WEBHOOK_URL, {
      method: "POST",
      mode: "no-cors",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch (_) {}
}

async function sha256Hex(str) {
  if (window.crypto && window.crypto.subtle) {
    const buf = new TextEncoder().encode(str);
    const hashBuf = await crypto.subtle.digest("SHA-256", buf);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  return "";
}

function setupAuthGate() {
  const gate = document.getElementById("authGate");
  if (!gate) return Promise.resolve();

  const saved = localStorage.getItem(AUTH_SESSION_KEY) || sessionStorage.getItem(AUTH_SESSION_KEY);
  if (saved === AUTH_HASH) {
    gate.style.display = "none";
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const form = document.getElementById("authForm");
    const input = document.getElementById("authInput");
    const remember = document.getElementById("authRemember");
    const err = document.getElementById("authError");
    setTimeout(() => input && input.focus(), 100);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const val = (input.value || "").trim();
      const h = await sha256Hex(val);
      if (h === AUTH_HASH) {
        if (remember && remember.checked) {
          localStorage.setItem(AUTH_SESSION_KEY, AUTH_HASH);
        } else {
          sessionStorage.setItem(AUTH_SESSION_KEY, AUTH_HASH);
        }
        gate.style.display = "none";
        resolve();
      } else {
        err.textContent = "パスワードが違います。もう一度入力してください。";
        input.value = "";
        input.focus();
      }
    });
  });
}

// =========================================================================
// 初期化
// =========================================================================
async function init() {
  await setupAuthGate();

  bindNavigation();
  bindExamControls();
  bindMockControls();
  bindAiSettingModalControls();
  bindLawControls();
  bindOxControls();
  bindCompareControls();
  bindDashboardControls();
  bindSecretParentTrigger();

  updateSidebarStats();

  // 第111回（最新）と法令パックを初期ロード
  await Promise.all([loadExamData(111), loadStudyPack()]);
  applyExamFilter();
  renderLawView();
  renderOxView();
  renderCompareView();
  renderDashboard();
  refreshMockDraftBanner();
  checkCloudMockDraft();

  // アプリ起動を静かに記録（URLに?report=papaがない通常利用時のみ）
  const params = new URLSearchParams(window.location.search);
  if (params.get("report") === "papa") {
    openParentModal();
  } else {
    recordActivity("open", "-", "アプリ起動", null);
  }
}

async function loadExamData(examNum) {
  if (state.examCache[examNum]) return state.examCache[examNum];
  const resp = await fetch(`./data/exams/exam_${examNum}.json?v=20261216i`);
  if (!resp.ok) throw new Error(`exam_${examNum}.json load failed`);
  const data = await resp.json();
  state.examCache[examNum] = data.questions || [];
  state.allLoadedExams.add(examNum);
  return state.examCache[examNum];
}

const ALL_EXAM_NUMS = [111, 110, 109, 108, 107, 106, 105, 104, 103, 102];

async function loadAllExams() {
  await Promise.all(ALL_EXAM_NUMS.map((n) => loadExamData(n)));
}

function isKinkiPastQuestion(qid) {
  return state.kinkiPastSet && state.kinkiPastSet.has(qid);
}

async function loadStudyPack() {
  if (state.studyPack) return state.studyPack;
  const resp = await fetch("./data/laws/study_pack.json?v=20261122y");
  if (!resp.ok) return null;
  state.studyPack = await resp.json();
  state.kinkiPastSet = new Set(state.studyPack.kinki_past_qids || []);
  state.oxList = [...(state.studyPack.ox_questions || [])];
  state.fcDeck = [...(state.studyPack.flashcards || [])];
  const pastBtn = document.getElementById("btnJumpKinkiPast");
  const kCnt = (state.studyPack.kinki_past_qids || []).length;
  if (pastBtn && kCnt > 0) pastBtn.textContent = `📝 公式「禁忌過去問(${kCnt}問)」も解く →`;
  const qsKinki = document.getElementById("qsKinkiOnly");
  if (qsKinki && kCnt > 0) qsKinki.textContent = `🚨 禁忌・投与禁止 過去問だけ集中（${kCnt}問）`;
  return state.studyPack;
}

// =========================================================================
// ナビゲーション
// =========================================================================
function bindNavigation() {
  const allBtns = document.querySelectorAll("[data-view]");
  allBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.getAttribute("data-view");
      switchView(target);
    });
  });
}

function switchView(viewName) {
  if (viewName !== "law") stopLawAudio();
  if (viewName !== "compare") stopFlashcardAudio();
  state.currentView = viewName;
  document.querySelectorAll(".view-section").forEach((s) => s.classList.remove("active"));
  const el = document.getElementById(`view-${viewName}`);
  if (el) el.classList.add("active");

  document.querySelectorAll("[data-view]").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-view") === viewName);
  });

  if (viewName === "dashboard") {
    renderDashboard();
  }
  updateMockReturnBanners();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function updateSidebarStats() {
  const s = getOverallStats();
  document.getElementById("sideTodayCount").textContent = `${s.todayCount}問`;
  document.getElementById("sideAccuracy").textContent = s.total > 0 ? `${s.acc}%` : "-";
  document.getElementById("sideBookmarks").textContent = `${s.bookmarks}問`;
  document.getElementById("mobileTodayPill").textContent = `今日 ${s.todayCount}問`;
}

// =========================================================================
// 1. 過去問演習
// =========================================================================
function bindExamControls() {
  ["fExam", "fSection", "fSubject", "fStatus"].forEach((id) => {
    document.getElementById(id).addEventListener("change", () => applyExamFilter());
  });
  document.getElementById("fSearch").addEventListener("input", () => applyExamFilter());

  document.getElementById("btnShuffle").addEventListener("click", () => {
    state.filteredQuestions = shufflePreservingLeadGroups(state.filteredQuestions);
    state.currentIndex = 0;
    renderCurrentQuestion();
  });

  document.getElementById("btnToggleChoiceShuffle").addEventListener("click", () => {
    state.shuffleChoices = !state.shuffleChoices;
    const btn = document.getElementById("btnToggleChoiceShuffle");
    btn.textContent = state.shuffleChoices ? "🔀 選択肢シャッフル：ON" : "🔀 選択肢シャッフル：OFF";
    btn.className = state.shuffleChoices ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
    renderCurrentQuestion();
  });

  document.getElementById("btnToggleFontSize").addEventListener("click", () => {
    state.largeFont = !state.largeFont;
    document.getElementById("questionCard").classList.toggle("font-large", state.largeFont);
    document.getElementById("btnToggleFontSize").textContent = state.largeFont ? "🔤 文字サイズ：大" : "🔤 文字サイズ：標準";
  });

  document.getElementById("btnTogglePdfImg").addEventListener("click", () => {
    state.pdfImgVisible = !state.pdfImgVisible;
    const imgBox = document.getElementById("qImages");
    const hasLead = imgBox.querySelectorAll(".js-lead-img").length > 0;
    imgBox.querySelectorAll(".js-body-img").forEach((el) => {
      el.style.display = state.pdfImgVisible ? "block" : "none";
    });
    imgBox.style.display = state.pdfImgVisible || hasLead ? "flex" : "none";
    document.getElementById("btnTogglePdfImg").textContent = state.pdfImgVisible ? "📄 試験用紙を隠す" : "📄 元の試験用紙を見る";
  });

  document.getElementById("btnResetFilter").addEventListener("click", () => {
    document.getElementById("fExam").value = "111";
    document.getElementById("fSection").value = "all";
    document.getElementById("fSubject").value = "all";
    document.getElementById("fStatus").value = "all";
    document.getElementById("fSearch").value = "";
    applyExamFilter();
  });

  // クイックスタート
  document.getElementById("qsKinkiOnly")?.addEventListener("click", () => openKinkiPastQuestions());

  document.getElementById("qsHissu10").addEventListener("click", async () => {
    await loadAllExams();
    document.getElementById("fExam").value = "all";
    document.getElementById("fSection").value = "必須";
    document.getElementById("fSubject").value = "all";
    document.getElementById("fStatus").value = "all";
    document.getElementById("fSearch").value = "";
    await applyExamFilter();
    shuffleArray(state.filteredQuestions);
    state.filteredQuestions = state.filteredQuestions.slice(0, 10);
    state.currentIndex = 0;
    document.getElementById("examMatchCount").textContent = "必須ランダム10問チャレンジ中！";
    renderCurrentQuestion();
  });

  document.getElementById("qsLawAll").addEventListener("click", async () => {
    await loadAllExams();
    document.getElementById("fExam").value = "all";
    document.getElementById("fSection").value = "all";
    document.getElementById("fSubject").value = "法規・制度・倫理";
    document.getElementById("fStatus").value = "all";
    document.getElementById("fSearch").value = "";
    await applyExamFilter();
  });

  document.getElementById("qsWrongOnly").addEventListener("click", async () => {
    await loadAllExams();
    document.getElementById("fExam").value = "all";
    document.getElementById("fSection").value = "all";
    document.getElementById("fSubject").value = "all";
    document.getElementById("fStatus").value = "wrong";
    document.getElementById("fSearch").value = "";
    await applyExamFilter();
  });

  document.getElementById("qsLatest111").addEventListener("click", async () => {
    document.getElementById("fExam").value = "111";
    document.getElementById("fSection").value = "all";
    document.getElementById("fSubject").value = "all";
    document.getElementById("fStatus").value = "all";
    document.getElementById("fSearch").value = "";
    await applyExamFilter();
  });

  document.getElementById("btnSubmitAnswer").addEventListener("click", () => submitCurrentAnswer());
  document.getElementById("btnShowAnswer").addEventListener("click", () => revealCurrentAnswerOnly());

  document.getElementById("btnPrevQ").addEventListener("click", () => {
    if (state.currentIndex > 0) {
      state.currentIndex -= 1;
      renderCurrentQuestion();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  document.getElementById("btnNextQ").addEventListener("click", () => {
    if (state.currentIndex < state.filteredQuestions.length - 1) {
      state.currentIndex += 1;
      renderCurrentQuestion();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  document.getElementById("btnBookmark").addEventListener("click", () => {
    const q = state.filteredQuestions[state.currentIndex];
    if (!q) return;
    const next = !state.progress.bookmarks[q.id];
    if (next) state.progress.bookmarks[q.id] = true;
    else delete state.progress.bookmarks[q.id];
    saveProgress();
    updateBookmarkButton(q.id);
  });

  document.getElementById("qMemo").addEventListener("input", (e) => {
    const q = state.filteredQuestions[state.currentIndex];
    if (!q) return;
    const val = e.target.value;
    if (val.trim()) state.progress.memos[q.id] = val;
    else delete state.progress.memos[q.id];
    saveProgress();
  });

  // 画像拡大モーダル
  document.getElementById("btnCloseZoom").addEventListener("click", () => {
    document.getElementById("zoomModal").classList.remove("open");
  });
  document.getElementById("zoomModal").addEventListener("click", (e) => {
    if (e.target.id === "zoomModal") {
      document.getElementById("zoomModal").classList.remove("open");
    }
  });
}

async function applyExamFilter() {
  state.relearn.active = false;
  renderRelearnBar();
  const fExam = document.getElementById("fExam").value;
  const fSection = document.getElementById("fSection").value;
  const fSubject = document.getElementById("fSubject").value;
  const fStatus = document.getElementById("fStatus").value;
  const keyword = document.getElementById("fSearch").value.trim().toLowerCase();

  let pool = [];
  if (fExam === "all") {
    await loadAllExams();
    pool = ALL_EXAM_NUMS.flatMap((n) => state.examCache[n] || []);
  } else {
    pool = await loadExamData(Number(fExam));
  }

  state.filteredQuestions = pool.filter((q) => {
    if (fSection !== "all" && q.section !== fSection) return false;
    if (fSubject !== "all" && q.subject !== fSubject) return false;
    if (fStatus === "kinki" && !isKinkiPastQuestion(q.id)) return false;
    if (fStatus === "unanswered" && state.progress.answers[q.id]) return false;
    if (fStatus === "wrong") {
      const a = state.progress.answers[q.id];
      if (!a || a.correct) return false;
    }
    if (fStatus === "bookmarked" && !state.progress.bookmarks[q.id]) return false;
    if (keyword) {
      const hay = `${q.text} ${q.subject} 第${q.exam}回 問${q.q_no}`.toLowerCase();
      if (!hay.includes(keyword)) return false;
    }
    return true;
  });

  state.currentIndex = 0;
  document.getElementById("examMatchCount").textContent = `該当：${state.filteredQuestions.length} 問`;
  renderCurrentQuestion();
}

function renderCurrentQuestion() {
  clearInterval(state.timerHandle);
  state.selectedChoices.clear();
  state.answeredCurrent = false;

  const card = document.getElementById("questionCard");
  const q = state.filteredQuestions[state.currentIndex];

  if (!q) {
    document.getElementById("qBadges").innerHTML = "";
    document.getElementById("qImages").innerHTML =
      `<div style="text-align:center; padding:32px 12px; color:var(--text-sub);">
        条件に一致する問題がありません。<br>絞り込み条件をリセットしてお試しください。
      </div>`;
    document.getElementById("qChoices").innerHTML = "";
    document.getElementById("qSelectHint").textContent = "";
    document.getElementById("qJudgeBox").style.display = "none";
    document.getElementById("qPagerInfo").textContent = "0 / 0";
    return;
  }

  // タイマー開始
  state.timerSec = 0;
  updateTimerLabel();
  state.timerHandle = setInterval(() => {
    state.timerSec += 1;
    updateTimerLabel();
  }, 1000);

  // バッジ
  const prevAns = state.progress.answers[q.id];
  const prevBadge = prevAns
    ? prevAns.correct
      ? `<span class="badge" style="background:#d1fae5;color:#065f46;">前回 ○</span>`
      : `<span class="badge" style="background:#fee2e2;color:#991b1b;">前回 ×</span>`
    : "";

  const kinkiBadge = isKinkiPastQuestion(q.id)
    ? `<span class="badge badge-kinki" title="禁忌・投与禁止・重大安全が問われる超重要問題">🚨 禁忌・要注意</span>`
    : "";

  document.getElementById("qBadges").innerHTML = `
    <span class="badge badge-exam">第${q.exam}回 問${q.q_no}</span>
    <span class="badge badge-sec">${q.section}問題</span>
    <span class="badge badge-subj">${q.subject}</span>
    ${buildLeadBadgeHtml(q)}
    ${kinkiBadge}
    ${q.select_count > 1 ? `<span class="badge badge-multi">${q.select_count}つ選択</span>` : ""}
    ${prevBadge}
  `;

  updateBookmarkButton(q.id);

  // 画像・テキスト表示モード切替
  // 問題本体に図表がある場合は二重表示を防ぐため画像モード(1〜5)に統一。
  // 連問の共通リード文(lead_*.jpg)のみの場合はリード文画像を上に表示し、問題本体はテキスト＋1〜5シャッフルでスッキリ表示！
  const leadImgs = (q.images || []).filter((src) => src.includes("lead_"));
  const bodyImgs = (q.images || []).filter((src) => !src.includes("lead_"));
  const hasNonLeadFigure = Boolean(q.show_img_alongside && !q.has_lead);
  const useTextMode = Boolean(q.can_shuffle && q.stem && q.choices && q.choices.length > 0 && !hasNonLeadFigure);
  const stemBox = document.getElementById("qStemBox");
  const imgBox = document.getElementById("qImages");
  const pdfToggleBtn = document.getElementById("btnTogglePdfImg");

  imgBox.innerHTML = "";
  const appendImgWrap = (src, isLead, extraClass = "") => {
    const wrap = document.createElement("div");
    wrap.className = `q-img-wrap ${extraClass}`.trim();
    if (isLead) {
      const tag = document.createElement("div");
      tag.className = "lead-tag";
      tag.textContent = "📌 共通の症例・処方箋・リード文（タップで拡大）";
      wrap.appendChild(tag);
    }
    const img = document.createElement("img");
    img.src = `./${src}`;
    img.alt = `第${q.exam}回 問${q.q_no}`;
    img.loading = "eager";
    img.addEventListener("click", () => {
      document.getElementById("zoomImgTarget").src = img.src;
      document.getElementById("zoomModal").classList.add("open");
    });
    wrap.appendChild(img);
    imgBox.appendChild(wrap);
  };

  if (useTextMode) {
    // 共通リード文は常に表示し、元の問題本体画像（選択肢が重複して写っている画像）はトグル表示
    leadImgs.forEach((src) => appendImgWrap(src, true, "js-lead-img"));
    bodyImgs.forEach((src) => appendImgWrap(src, false, "js-body-img"));
    stemBox.style.display = "block";
    stemBox.textContent = q.stem;
    state.pdfImgVisible = false;
    imgBox.querySelectorAll(".js-body-img").forEach((el) => (el.style.display = "none"));
    imgBox.style.display = leadImgs.length > 0 ? "flex" : "none";
    pdfToggleBtn.style.display = "inline-flex";
    pdfToggleBtn.textContent = "📄 元の試験用紙を見る";
  } else {
    (q.images || []).forEach((src) => appendImgWrap(src, src.includes("lead_")));
    stemBox.style.display = "none";
    state.pdfImgVisible = true;
    imgBox.style.display = "flex";
    pdfToggleBtn.style.display = "none";
  }

  // 選択肢ボタン（すべて 1〜5 に統一）
  const hint = document.getElementById("qSelectHint");
  if (q.multi_mode === "none") {
    hint.textContent = "※この問題は公式発表により「採点除外・解なし」となっています。";
  } else if (useTextMode) {
    const shufNote = state.shuffleChoices ? "（順番シャッフル中）" : "";
    hint.textContent =
      q.select_count > 1
        ? `選択肢から ${q.select_count}つ 選んで「解答を確定する」を押してください ${shufNote}`
        : `選択肢から 1つ 選んで「解答を確定する」を押してください ${shufNote}`;
  } else {
    hint.textContent =
      (q.select_count > 1
        ? `選択肢から ${q.select_count}つ 選んでください`
        : "選択肢から 1つ 選んでください") +
      " ※画像タップで拡大できます";
  }

  const choicesEl = document.getElementById("qChoices");
  choicesEl.innerHTML = "";
  if (useTextMode) {
    choicesEl.className = "choices-cards";
    const list = q.choices.map((c) => ({ ...c }));
    if (state.shuffleChoices) {
      shuffleArray(list);
    }
    list.forEach((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "choice-card-btn";
      btn.dataset.choice = String(item.orig);
      const label = state.shuffleChoices ? String(idx + 1) : String(item.orig);
      btn.innerHTML = `<span class="choice-label-badge">${label}</span><span>${escapeHtml(item.text)}</span>`;
      btn.addEventListener("click", () => toggleChoice(item.orig, q.select_count));
      choicesEl.appendChild(btn);
    });
  } else {
    choicesEl.className = "choices-bar";
    const numChoices = Number(q.max_choice) || 5;
    for (let c = 1; c <= numChoices; c++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "choice-btn";
      btn.textContent = String(c);
      btn.dataset.choice = String(c);
      btn.addEventListener("click", () => toggleChoice(c, q.select_count));
      choicesEl.appendChild(btn);
    }
  }

  document.getElementById("qJudgeBox").style.display = "none";
  document.getElementById("qMemo").value = state.progress.memos[q.id] || "";
  document.getElementById("qPagerInfo").textContent = `${state.currentIndex + 1} / ${state.filteredQuestions.length}`;
}

function toggleChoice(choiceNum, maxSelect) {
  if (state.answeredCurrent) return;
  if (maxSelect === 1) {
    state.selectedChoices.clear();
    state.selectedChoices.add(choiceNum);
  } else {
    if (state.selectedChoices.has(choiceNum)) {
      state.selectedChoices.delete(choiceNum);
    } else {
      if (state.selectedChoices.size >= maxSelect) {
        const first = state.selectedChoices.values().next().value;
        state.selectedChoices.delete(first);
      }
      state.selectedChoices.add(choiceNum);
    }
  }
  document.querySelectorAll("#qChoices button[data-choice]").forEach((btn) => {
    const c = Number(btn.dataset.choice);
    btn.classList.toggle("selected", state.selectedChoices.has(c));
  });
}

function submitCurrentAnswer() {
  const q = state.filteredQuestions[state.currentIndex];
  if (!q) return;
  if (q.multi_mode === "none") {
    revealCurrentAnswerOnly();
    return;
  }
  if (state.selectedChoices.size === 0) {
    alert("選択肢を選んでください！");
    return;
  }
  if (q.select_count > 1 && state.selectedChoices.size < q.select_count) {
    alert(`この問題は ${q.select_count}つ 選択してください。`);
    return;
  }

  clearInterval(state.timerHandle);
  state.answeredCurrent = true;

  const chosen = [...state.selectedChoices].sort((a, b) => a - b);
  const official = [...(q.answers || [])].sort((a, b) => a - b);

  let isCorrect = false;
  if (q.multi_mode === "any") {
    isCorrect = chosen.every((c) => official.includes(c));
  } else {
    isCorrect = chosen.length === official.length && chosen.every((c, i) => c === official[i]);
  }

  // ボタン色付け
  document.querySelectorAll("#qChoices button[data-choice]").forEach((btn) => {
    const c = Number(btn.dataset.choice);
    btn.classList.remove("selected");
    if (official.includes(c)) btn.classList.add("correct");
    else if (chosen.includes(c)) btn.classList.add("wrong");
  });

  const box = document.getElementById("qJudgeBox");
  box.style.display = "block";
  box.className = `judge-box ${isCorrect ? "ok" : "ng"}`;
  const kinkiWarnHtml =
    isKinkiPastQuestion(q.id) && !isCorrect
      ? `<div class="kinki-alert-note">🚨【禁忌・要注意ミス！】この問題は「禁忌・投与禁止・致死的副作用」が問われる超重要問題です。国家試験本番で禁忌肢を3問以上選ぶと総得点に関わらず不合格（禁忌落ち）になります！必ず「☆ 要復習」を付けて確実に覚えましょう。</div>`
      : isKinkiPastQuestion(q.id) && isCorrect
      ? `<div style="margin-top:6px; font-size:12.5px; font-weight:800; color:#065f46;">🛡️ 禁忌・要注意問題をクリア！この判断力を本番でも維持しましょう！</div>`
      : "";
  box.innerHTML =
    (isCorrect
      ? `🎉 <strong>正解！</strong>（公式正答番号：${official.join("・")}）${q.note ? `<br><small>${q.note}</small>` : ""}`
      : `❌ <strong>不正解</strong>　<strong>公式正答番号：${official.join("・")}</strong>（緑色の選択肢が正解です）${q.note ? `<br><small>${q.note}</small>` : ""}`) +
    kinkiWarnHtml +
    buildExplainHelperHtml(q, official);
  bindExplainHelperButtons(box, q, official, chosen, isCorrect);

  // 進捗保存＆裏ログ送信
  state.progress.answers[q.id] = {
    correct: isCorrect,
    chosen,
    subject: q.subject,
    ts: Date.now(),
  };
  recordActivity("answer", q.id, q.subject, isCorrect);

  // 模試の間違い学び直しモード中ならクリア進捗を更新
  if (state.relearn.active) {
    if (isCorrect) {
      state.relearn.clearedIds.add(q.id);
      state.relearn.stillWrongIds.delete(q.id);
    } else {
      state.relearn.stillWrongIds.add(q.id);
      state.relearn.clearedIds.delete(q.id);
    }
    renderRelearnBar();
  }
}

function revealCurrentAnswerOnly() {
  const q = state.filteredQuestions[state.currentIndex];
  if (!q) return;
  const official = [...(q.answers || [])].sort((a, b) => a - b);
  document.querySelectorAll("#qChoices button[data-choice]").forEach((btn) => {
    const c = Number(btn.dataset.choice);
    if (official.includes(c)) btn.classList.add("correct");
  });
  const box = document.getElementById("qJudgeBox");
  box.style.display = "block";
  box.className = "judge-box info";
  box.innerHTML =
    (q.multi_mode === "none"
      ? `ℹ️ <strong>${q.note || "採点除外・解なし"}</strong>`
      : `📖 <strong>公式正答：${official.join("・")}</strong>${q.note ? `<br><small>${q.note}</small>` : ""}`) +
    buildExplainHelperHtml(q, official);
  bindExplainHelperButtons(box, q, official, [], null);
}

function buildExplainHelperHtml(q, official) {
  const searchQuery = encodeURIComponent(`第${q.exam}回 薬剤師国家試験 問${q.q_no} 解説`);
  const searchUrl = `https://www.google.com/search?q=${searchQuery}`;
  const lawJumpBtn = q.subject.includes("法規")
    ? `<button type="button" class="btn btn-secondary btn-sm js-jump-law">⚖️ 関連する最新条文を確認</button>`
    : "";
  return `
    <div class="js-ai-explain-slot"></div>
    <div style="margin-top:10px; padding-top:10px; border-top:1px dashed rgba(0,0,0,0.15); display:flex; flex-wrap:wrap; gap:8px; align-items:center;">
      <button type="button" class="btn btn-primary btn-sm js-gen-ai-explain" style="background:linear-gradient(90deg,#6366f1,#4f46e5); border-color:#4f46e5;">
        ✨ AI解説を生成（Gemini API）
      </button>
      <button type="button" class="btn btn-secondary btn-sm js-open-web-gemini" style="border-color:#818cf8; color:#3730a3; background:#eef2ff;">
        💬 ブラウザ版Geminiで解説（無料）
      </button>
      <button type="button" class="btn btn-secondary btn-sm js-open-ai-setting">
        ⚙️ AI設定
      </button>
      <a href="${searchUrl}" target="_blank" rel="noopener noreferrer" class="btn btn-secondary btn-sm" style="text-decoration:none;">
        🔍 解説サイト検索
      </a>
      <button type="button" class="btn btn-secondary btn-sm js-copy-ai-prompt">
        🤖 AI質問コピー
      </button>
      ${lawJumpBtn}
    </div>
  `;
}

function bindExplainHelperButtons(container, q, official, chosen = [], isCorrect = null) {
  const slot = container.querySelector(".js-ai-explain-slot");
  const genBtn = container.querySelector(".js-gen-ai-explain");
  const setBtn = container.querySelector(".js-open-ai-setting");

  if (setBtn) {
    setBtn.addEventListener("click", () => openAiSettingModal());
  }

  const runGen = (forceRegen = false) => {
    if (!getGeminiApiKey()) {
      openAiSettingModal(() => {
        if (getGeminiApiKey()) {
          runGeminiExplainIntoSlot(slot, q, official, chosen, { forceRegen });
        }
      });
      return;
    }
    runGeminiExplainIntoSlot(slot, q, official, chosen, { forceRegen });
  };

  if (genBtn) {
    genBtn.addEventListener("click", () => runGen(true));
  }

  // 保存済み解説があれば即表示、未保存でも誤答時自動生成ON＋キー設定済なら自動生成
  const cached = state.progress.aiExplains?.[q.id];
  if (cached && cached.text) {
    renderSavedAiExplainInSlot(slot, q, official, chosen, cached);
    if (genBtn) genBtn.textContent = "🔄 AI解説を再生成";
  } else if (getGeminiApiKey() && isGeminiAutoOnWrong() && (isCorrect === false || state.relearn.active)) {
    runGeminiExplainIntoSlot(slot, q, official, chosen, { forceRegen: false });
  }

  const buildPromptText = () => {
    const chosenLine =
      Array.isArray(chosen) && chosen.length > 0
        ? `・私が選んだ番号：${chosen.join("・")}（間違いの場合はなぜ誤りかも解説）\n`
        : "";
    return `日本の薬剤師国家試験・CBTの先生として、以下の過去問をわかりやすく解説してください。\n・公式正答（${official.join("・")}）がなぜ正しいか\n${chosenLine}・他の選択肢がなぜ誤りか\n・試験で覚えるべき重要ポイント・ゴロ\n\n【第${q.exam}回 問${q.q_no}（${q.section} ／ ${q.subject}）】\n${q.text || q.snippet}`;
  };

  const webGeminiBtn = container.querySelector(".js-open-web-gemini");
  if (webGeminiBtn) {
    webGeminiBtn.addEventListener("click", async () => {
      const promptText = buildPromptText();
      try {
        await navigator.clipboard.writeText(promptText);
        webGeminiBtn.textContent = "✅ コピー済！Geminiに貼り付けて送信";
        setTimeout(() => (webGeminiBtn.textContent = "💬 ブラウザ版Geminiで解説（無料）"), 4000);
      } catch (_) {
        // クリップボード失敗時は別タブだけ開く
      }
      window.open("https://gemini.google.com/app", "_blank", "noopener,noreferrer");
    });
  }

  const copyBtn = container.querySelector(".js-copy-ai-prompt");
  if (copyBtn) {
    copyBtn.addEventListener("click", async () => {
      const promptText = buildPromptText();
      try {
        await navigator.clipboard.writeText(promptText);
        copyBtn.textContent = "✅ コピーしました！";
        setTimeout(() => (copyBtn.textContent = "🤖 AI質問コピー"), 2500);
      } catch (_) {
        prompt("以下をコピーしてAIに貼り付けてください：", promptText);
      }
    });
  }
  const lawBtn = container.querySelector(".js-jump-law");
  if (lawBtn) {
    lawBtn.addEventListener("click", () => {
      const txt = q.text || "";
      if (txt.includes("麻薬") || txt.includes("向精神薬")) state.activeLawIdx = 2;
      else if (txt.includes("毒物") || txt.includes("劇物")) state.activeLawIdx = 3;
      else if (txt.includes("薬剤師法") || txt.includes("調剤録")) state.activeLawIdx = 0;
      else state.activeLawIdx = 1;
      switchView("law");
      renderLawView();
    });
  }
}

// =========================================================================
// Gemini API AI解説（設定・マルチモーダル解説生成・キャッシュ保存）
// =========================================================================
let aiSettingAfterSaveCallback = null;

function getGeminiApiKey() {
  try {
    return (localStorage.getItem(GEMINI_API_KEY_STORAGE) || "").trim();
  } catch (_) {
    return "";
  }
}

function getGeminiModel() {
  try {
    return localStorage.getItem(GEMINI_MODEL_STORAGE) || DEFAULT_GEMINI_MODEL;
  } catch (_) {
    return DEFAULT_GEMINI_MODEL;
  }
}

function isGeminiAutoOnWrong() {
  try {
    const v = localStorage.getItem(GEMINI_AUTO_STORAGE);
    return v === null ? true : v === "1";
  } catch (_) {
    return true;
  }
}

function openAiSettingModal(afterSaveCb = null) {
  aiSettingAfterSaveCallback = typeof afterSaveCb === "function" ? afterSaveCb : null;
  const modal = document.getElementById("aiSettingModal");
  if (!modal) return;
  const keyInput = document.getElementById("aiApiKeyInput");
  const modelSel = document.getElementById("aiModelSelect");
  const autoChk = document.getElementById("aiAutoOnWrong");
  const statusEl = document.getElementById("aiSettingStatus");
  if (keyInput) {
    keyInput.type = "password";
    keyInput.value = getGeminiApiKey();
  }
  if (modelSel) modelSel.value = getGeminiModel();
  if (autoChk) autoChk.checked = isGeminiAutoOnWrong();
  if (statusEl) statusEl.style.display = "none";
  modal.classList.add("open");
}

function bindAiSettingModalControls() {
  const modal = document.getElementById("aiSettingModal");
  if (!modal) return;
  document.getElementById("btnCloseAiSetting")?.addEventListener("click", () => {
    modal.classList.remove("open");
  });
  modal.addEventListener("click", (e) => {
    if (e.target === modal) modal.classList.remove("open");
  });
  document.getElementById("btnRelearnAiSettings")?.addEventListener("click", () => openAiSettingModal());
  document.getElementById("btnToggleAiKeyVis")?.addEventListener("click", () => {
    const inp = document.getElementById("aiApiKeyInput");
    const btn = document.getElementById("btnToggleAiKeyVis");
    if (!inp) return;
    const nextText = inp.type === "password";
    inp.type = nextText ? "text" : "password";
    if (btn) btn.textContent = nextText ? "🙈 隠す" : "👁 表示";
  });
  document.getElementById("btnSaveAiSetting")?.addEventListener("click", () => {
    const key = (document.getElementById("aiApiKeyInput")?.value || "").trim();
    const model = document.getElementById("aiModelSelect")?.value || DEFAULT_GEMINI_MODEL;
    const autoOn = Boolean(document.getElementById("aiAutoOnWrong")?.checked);
    try {
      if (key) localStorage.setItem(GEMINI_API_KEY_STORAGE, key);
      else localStorage.removeItem(GEMINI_API_KEY_STORAGE);
      localStorage.setItem(GEMINI_MODEL_STORAGE, model);
      localStorage.setItem(GEMINI_AUTO_STORAGE, autoOn ? "1" : "0");
    } catch (_) {}
    const statusEl = document.getElementById("aiSettingStatus");
    if (statusEl) {
      statusEl.style.display = "block";
      statusEl.style.color = "#065f46";
      statusEl.textContent = key
        ? "✅ 設定を保存しました！（この端末のブラウザ内に安全に保存済）"
        : "✅ 設定を保存しました（APIキーは未設定です）";
    }
    const cb = aiSettingAfterSaveCallback;
    aiSettingAfterSaveCallback = null;
    setTimeout(() => {
      modal.classList.remove("open");
      if (cb) cb();
    }, 450);
  });
  document.getElementById("btnClearAiKey")?.addEventListener("click", () => {
    try {
      localStorage.removeItem(GEMINI_API_KEY_STORAGE);
    } catch (_) {}
    const inp = document.getElementById("aiApiKeyInput");
    if (inp) inp.value = "";
    const statusEl = document.getElementById("aiSettingStatus");
    if (statusEl) {
      statusEl.style.display = "block";
      statusEl.style.color = "#b45309";
      statusEl.textContent = "🗑 保存されていたAPIキーを削除しました。";
    }
  });
}

function cleanLatexMathToReadableHtml(expr) {
  let s = String(expr || "");
  // 1. ギリシャ文字・数学記号・矢印を先に変換（\mu\text{g/mL} が \mug/mL になるのを防ぐ）
  // \xrightarrow{...}（矢印の上のラベル）を先に処理
  s = s.replace(/\\xrightarrow\{((?:[^{}]|\{[^{}]*\})*)\}/g, " —($1)→ ");
  s = s.replace(/\\xleftarrow\{((?:[^{}]|\{[^{}]*\})*)\}/g, " ←($1)— ");
  const repMap = [
    [/\\rightarrow|\\to(?![a-zA-Z])/g, "→"],
    [/\\leftarrow/g, "←"],
    [/\\leftrightarrow|\\rightleftharpoons/g, "⇄"],
    [/\\Rightarrow/g, "⇒"],
    [/\\times/g, "×"],
    [/\\cdot/g, "・"],
    [/\\div/g, "÷"],
    [/\\pm/g, "±"],
    [/\\approx/g, "≒"],
    [/\\neq|\\ne(?![a-zA-Z])/g, "≠"],
    [/\\leq|\\le(?![a-zA-Z])/g, "≦"],
    [/\\geq|\\ge(?![a-zA-Z])/g, "≧"],
    [/\\infty/g, "∞"],
    [/\\circ/g, "°"],
    [/\\mu(?![a-zA-Z])/g, "μ"],
    [/\\alpha(?![a-zA-Z])/g, "α"],
    [/\\beta(?![a-zA-Z])/g, "β"],
    [/\\gamma(?![a-zA-Z])/g, "γ"],
    [/\\delta(?![a-zA-Z])/g, "δ"],
    [/\\Delta(?![a-zA-Z])/g, "Δ"],
    [/\\lambda(?![a-zA-Z])/g, "λ"],
    [/\\sigma(?![a-zA-Z])/g, "σ"],
    [/\\pi(?![a-zA-Z])/g, "π"],
    [/\\ln(?![a-zA-Z])/g, "ln"],
    [/\\log(?![a-zA-Z])/g, "log"],
    [/\\exp(?![a-zA-Z])/g, "exp"],
    [/\\[,;:! ]/g, " "],
    [/\\left|\\right/g, ""],
  ];
  repMap.forEach(([re, to]) => {
    s = s.replace(re, to);
  });

  // 2. \text{...} / \mathrm{...} を中身へ展開
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\(?:text|mathrm|rm|operatorname)\{([^{}]+)\}/g, "$1");
  }
  // 3. 上付き・下付き（波括弧あり）をHTMLタグ化
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\^\{([^{}]+)\}/g, "<sup>$1</sup>");
    s = s.replace(/_\{([^{}]+)\}/g, "<sub>$1</sub>");
  }
  // 4. \frac{A}{B} と \sqrt{A} と \mathbf{A} を展開
  for (let i = 0; i < 3; i++) {
    s = s.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1) / ($2)");
    s = s.replace(/\\sqrt\{([^{}]+)\}/g, "√($1)");
    s = s.replace(/\\mathbf\{([^{}]+)\}/g, "<strong>$1</strong>");
  }

  // 5. 1文字の上付き・下付き（例：k_e, h^-1）
  s = s.replace(/\^([0-9+-]+)/g, "<sup>$1</sup>");
  s = s.replace(/_([a-zA-Z0-9])/g, "<sub>$1</sub>");

  // 残った不要な波括弧やバックスラッシュを整理
  s = s.replace(/[{}]/g, "").replace(/\s{2,}/g, " ").trim();
  return s;
}

function formatAiMarkdownToHtml(rawText) {
  const safe = escapeHtml(String(rawText || "").trim());
  const lines = safe.split(/\r?\n/);
  const out = [];
  let inList = false;

  const closeList = () => {
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
  };
  const inlineFmt = (s) => {
    // $$...$$ および $...$ のLaTeX数式・単位を読みやすく変換
    let t = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, inner) => cleanLatexMathToReadableHtml(inner));
    t = t.replace(/\$([^$\n]+?)\$/g, (_, inner) => cleanLatexMathToReadableHtml(inner));
    // $ なしの裸の LaTeX コマンド（\mu, \rightarrow 等）が混ざった場合も軽く救済
    if (/\\(?:mu|text|frac|rightarrow|div|times|approx|alpha|beta|gamma|mathbf)/.test(t)) {
      t = cleanLatexMathToReadableHtml(t);
    }
    return t
      .replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>")
      .replace(/`([^`]+)`/g, "<code>$1</code>");
  };

  lines.forEach((line) => {
    const t = line.trim();
    if (!t) {
      closeList();
      return;
    }
    const hMatch = t.match(/^#{1,4}\s+(.+)$/);
    if (hMatch) {
      closeList();
      out.push(`<h4>${inlineFmt(hMatch[1])}</h4>`);
      return;
    }
    const liMatch = t.match(/^[-*・•]\s+(.+)$/);
    if (liMatch) {
      if (!inList) {
        out.push("<ul>");
        inList = true;
      }
      out.push(`<li>${inlineFmt(liMatch[1])}</li>`);
      return;
    }
    closeList();
    out.push(`<p style="margin:4px 0 6px;">${inlineFmt(t)}</p>`);
  });
  closeList();
  return out.join("");
}

async function fetchImageAsInlinePart(relPath) {
  try {
    const resp = await fetch(`./${relPath}`);
    if (!resp.ok) return null;
    const blob = await resp.blob();
    const base64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const res = String(reader.result || "");
        const idx = res.indexOf(",");
        resolve(idx >= 0 ? res.slice(idx + 1) : "");
      };
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    if (!base64) return null;
    return {
      inlineData: {
        mimeType: blob.type || "image/jpeg",
        data: base64,
      },
    };
  } catch (_) {
    return null;
  }
}

function renderSavedAiExplainInSlot(slot, q, official, chosen, entry) {
  if (!slot) return;
  const modelTag = entry.model ? `（${escapeHtml(entry.model)}）` : "";
  slot.innerHTML = `
    <div class="ai-explain-box">
      <div class="ai-explain-header">
        <span class="ai-explain-title">✨ AI解説${modelTag}（保存済）</span>
        <button type="button" class="btn btn-secondary btn-sm js-ai-regen-inline" style="font-size:11.5px; padding:3px 9px;">🔄 再生成</button>
      </div>
      <div class="ai-explain-body">${formatAiMarkdownToHtml(entry.text)}</div>
    </div>
  `;
  slot.querySelector(".js-ai-regen-inline")?.addEventListener("click", () => {
    runGeminiExplainIntoSlot(slot, q, official, chosen, { forceRegen: true });
  });
}

async function runGeminiExplainIntoSlot(slot, q, official, chosen = [], { forceRegen = false } = {}) {
  if (!slot) return;
  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    openAiSettingModal(() => {
      if (getGeminiApiKey()) runGeminiExplainIntoSlot(slot, q, official, chosen, { forceRegen });
    });
    return;
  }
  if (!forceRegen && state.progress.aiExplains?.[q.id]?.text) {
    renderSavedAiExplainInSlot(slot, q, official, chosen, state.progress.aiExplains[q.id]);
    return;
  }

  const model = getGeminiModel();
  slot.innerHTML = `
    <div class="ai-explain-box">
      <div class="ai-explain-loading">
        <div class="ai-spinner"></div>
        <span>✨ Gemini（${escapeHtml(model)}）が解説を作成中です…（画像・選択肢も解析中）</span>
      </div>
    </div>
  `;

  try {
    const chosenNote =
      Array.isArray(chosen) && chosen.length > 0
        ? `学習者が選んだ番号：${chosen.join("・")}`
        : "学習者が選んだ番号：未選択（答えを確認）";
    const promptText = [
      "あなたは日本の薬剤師国家試験・薬学共用試験CBTの優秀な講師です。",
      "薬学部生が一発で理解して次は確実に正解できるよう、以下の過去問をわかりやすく簡潔に解説してください。",
      "",
      `【問題情報】第${q.exam}回 問${q.q_no}（区分：${q.section} ／ 科目：${q.subject}）`,
      `【公式正答番号】${official.join("・") || "公式発表により採点除外"}`,
      `【${chosenNote}】`,
      "",
      "【問題テキスト（補助・図表がある場合は添付画像も参照）】",
      q.text || q.snippet || "(画像問題)",
      "",
      "【重要ルール】",
      "・数式や単位にLaTeX記法（$...$、\\frac、\\text、\\mu、\\rightarrow など）は絶対に使わないこと。",
      "・必ず通常の日本語・記号（例：40 μg/mL、t1/2、0.69 ÷ 2 ≒ 0.35 h⁻¹、40 → 20 → 10 → 5）で書くこと。",
      "",
      "【出力形式（必ず以下の見出しで簡潔に最後まで完結させること）】",
      "### 🎯 正解の理由",
      "### ❌ 誤答のポイント（学習者が選んだ番号が間違いの場合はその理由を具体的に）",
      "### 📋 各選択肢の○×チェック",
      "### 💡 試験で覚えるコツ・ひっかけ注意",
    ].join("\n");

    const parts = [{ text: promptText }];
    // 問題画像（最大2枚：リード文＋本体）をマルチモーダル入力として添付
    const imgs = (q.images || []).slice(0, 2);
    for (const rel of imgs) {
      const imgPart = await fetchImageAsInlinePart(rel);
      if (imgPart) parts.push(imgPart);
    }

    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const resp = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts }],
        generationConfig: {
          temperature: 0.3,
        },
      }),
    });

    if (!resp.ok) {
      let errMsg = `HTTP ${resp.status}`;
      try {
        const errJson = await resp.json();
        if (errJson?.error?.message) errMsg += `: ${errJson.error.message}`;
      } catch (_) {}
      throw new Error(errMsg);
    }

    const json = await resp.json();
    const outText = (json?.candidates?.[0]?.content?.parts || [])
      .map((p) => p.text || "")
      .join("\n")
      .trim();
    if (!outText) {
      throw new Error("AIから解説テキストが返されませんでした。");
    }

    if (!state.progress.aiExplains) state.progress.aiExplains = {};
    const entry = { text: outText, model, ts: Date.now() };
    state.progress.aiExplains[q.id] = entry;
    saveProgress();

    renderSavedAiExplainInSlot(slot, q, official, chosen, entry);
  } catch (err) {
    slot.innerHTML = `
      <div class="ai-explain-box">
        <div class="ai-explain-error">
          <strong>⚠️ AI解説の生成に失敗しました</strong><br />
          ${escapeHtml(err?.message || String(err))}<br />
          <small>APIキーが正しいか、モデルが利用可能か「⚙️ AI設定」からご確認ください。</small>
        </div>
        <div style="margin-top:8px; display:flex; gap:8px; flex-wrap:wrap;">
          <button type="button" class="btn btn-primary btn-sm js-ai-retry">🔄 もう一度試す</button>
          <button type="button" class="btn btn-secondary btn-sm js-ai-open-set">⚙️ AI設定を開く</button>
        </div>
      </div>
    `;
    slot.querySelector(".js-ai-retry")?.addEventListener("click", () => {
      runGeminiExplainIntoSlot(slot, q, official, chosen, { forceRegen: true });
    });
    slot.querySelector(".js-ai-open-set")?.addEventListener("click", () => openAiSettingModal());
  }
}

function updateBookmarkButton(qid) {
  const btn = document.getElementById("btnBookmark");
  const active = Boolean(state.progress.bookmarks[qid]);
  btn.classList.toggle("active", active);
  btn.textContent = active ? "★ 要復習マーク中" : "☆ 要復習";
}

function updateTimerLabel() {
  const m = String(Math.floor(state.timerSec / 60)).padStart(2, "0");
  const s = String(state.timerSec % 60).padStart(2, "0");
  document.getElementById("qTimer").textContent = `⏱ ${m}:${s}`;
}

// =========================================================================
// 2. 法律・赤シート暗記
// =========================================================================
function bindLawControls() {
  document.getElementById("btnToggleRedSheet").addEventListener("click", () => {
    state.redSheetOn = !state.redSheetOn;
    const btn = document.getElementById("btnToggleRedSheet");
    const list = document.getElementById("lawArticlesList");
    btn.textContent = state.redSheetOn ? "赤シート：ON（暗記モード）" : "赤シート：OFF（閲覧モード）";
    btn.className = state.redSheetOn ? "btn btn-danger btn-sm" : "btn btn-secondary btn-sm";
    list.classList.toggle("redsheet-on", state.redSheetOn);
  });

  document.getElementById("btnResetCloze").addEventListener("click", () => {
    document.querySelectorAll("#lawArticlesList .cloze.revealed").forEach((el) => {
      el.classList.remove("revealed");
    });
    document.querySelectorAll("#lawArticlesList .article-point-box.point-open").forEach((el) => {
      el.classList.remove("point-open");
    });
    document.querySelectorAll("#lawArticlesList .js-point-toggle-btn").forEach((btn) => {
      btn.textContent = "💡 暗記ポイント・ひっかけを見る ▼";
    });
  });

  document.getElementById("lawSearch").addEventListener("input", () => {
    stopLawAudio();
    renderLawArticles();
  });

  const sortBtn = document.getElementById("btnLawSort");
  if (sortBtn) {
    sortBtn.addEventListener("click", () => {
      stopLawAudio();
      state.lawSort = state.lawSort === "order" ? "freq" : "order";
      sortBtn.textContent = state.lawSort === "freq" ? "🔥 よく出る順" : "📖 条文順";
      sortBtn.className = state.lawSort === "freq" ? "btn btn-accent btn-sm" : "btn btn-secondary btn-sm";
      renderLawArticles();
    });
  }

  const speedBtn = document.getElementById("btnLawSpeed");
  if (speedBtn) {
    const rates = [1.0, 1.25, 1.5, 0.85];
    speedBtn.addEventListener("click", () => {
      const nextIdx = (rates.indexOf(state.lawAudioRate) + 1) % rates.length;
      state.lawAudioRate = rates[nextIdx];
      speedBtn.textContent = `速度：${state.lawAudioRate.toFixed(2).replace(/\.00$/, ".0")}x`;
    });
  }

  const playAllBtn = document.getElementById("btnLawPlayAll");
  if (playAllBtn) {
    playAllBtn.addEventListener("click", () => startLawPlayAll());
  }

  const stopBtn = document.getElementById("btnLawStopAudio");
  if (stopBtn) {
    stopBtn.addEventListener("click", () => stopLawAudio());
  }

  const unmasteredBtn = document.getElementById("btnLawUnmasteredOnly");
  if (unmasteredBtn) {
    unmasteredBtn.addEventListener("click", () => {
      state.lawUnmasteredOnly = !state.lawUnmasteredOnly;
      unmasteredBtn.textContent = state.lawUnmasteredOnly ? "⬜ 未暗記だけ：ON" : "⬜ 未暗記だけ：OFF";
      unmasteredBtn.className = state.lawUnmasteredOnly ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
      renderLawArticles();
    });
  }

  const lawFontBtn = document.getElementById("btnLawFontSize");
  if (lawFontBtn) {
    lawFontBtn.addEventListener("click", () => {
      state.largeFont = !state.largeFont;
      document.getElementById("lawArticlesList").classList.toggle("law-font-large", state.largeFont);
      document.getElementById("questionCard").classList.toggle("font-large", state.largeFont);
      const mockCard = document.getElementById("mockQuestionCard");
      if (mockCard) mockCard.classList.toggle("font-large", state.largeFont);
      const lbl = state.largeFont ? "🔤 文字サイズ：大" : "🔤 文字サイズ：標準";
      lawFontBtn.textContent = lbl;
      document.getElementById("btnToggleFontSize").textContent = lbl;
      const mf = document.getElementById("btnMockFont");
      if (mf) mf.textContent = lbl;
    });
  }

  const backLawBtn = document.getElementById("btnBackToLawArticle");
  if (backLawBtn) {
    backLawBtn.addEventListener("click", () => {
      const target = state.lawReturnTarget;
      state.lawReturnTarget = null;
      const bar = document.getElementById("lawReturnBar");
      if (bar) bar.classList.remove("open");
      switchView("law");
      if (target && typeof target.artIdx === "number") {
        setTimeout(() => {
          const el = document.querySelector(`.article-card[data-law-idx="${target.artIdx}"]`);
          if (el) {
            el.scrollIntoView({ behavior: "smooth", block: "center" });
            el.classList.add("speaking");
            setTimeout(() => el.classList.remove("speaking"), 1600);
          }
        }, 120);
      }
    });
  }
}

// 音声読み上げ専用の薬学・法令ふりがな辞書（画面表示は変えず、耳の読み上げだけを正確に補正）
const LAW_SPEECH_DICT = [
  ["薬機法", "やっきほう"],
  ["麻向法", "まこうほう"],
  ["毒劇法", "どくげきほう"],
  ["薬剤師法", "やくざいしほう"],
  ["医療法", "いりょうほう"],
  ["日本薬局方", "にほんやっきょくほう"],
  ["薬事衛生", "やくじえいせい"],
  ["薬事", "やくじ"],
  ["薬学的知見", "やくがくてきちけん"],
  ["薬局開設者", "やっきょくかいせつしゃ"],
  ["薬局医薬品", "やっきょくいやくひん"],
  ["要指導医薬品", "ようしどういやくひん"],
  ["一般用医薬品", "いっぱんよういやくひん"],
  ["処方箋医薬品", "しょほうせんいやくひん"],
  ["医薬部外品", "いやくぶがいひん"],
  ["特定生物由来製品", "とくていせいぶつゆらいせいひん"],
  ["生物由来製品", "せいぶつゆらいせいひん"],
  ["再生医療等製品", "さいせいいりょうとうせいひん"],
  ["地域連携薬局", "ちいきれんけいやっきょく"],
  ["専門医療機関連携薬局", "せんもんいりょうきかんれんけいやっきょく"],
  ["処方箋", "しょほうせん"],
  ["処方せん", "しょほうせん"],
  ["調剤録", "ちょうざいろく"],
  ["調剤済み", "ちょうざいずみ"],
  ["調剤", "ちょうざい"],
  ["被包", "ひほう"],
  ["施用", "しよう"],
  ["譲渡し", "ゆずりわたし"],
  ["譲受け", "ゆずりうけ"],
  ["譲渡証", "じょうとしょう"],
  ["譲受証", "じょうじゅしょう"],
  ["譲渡", "じょうと"],
  ["譲受", "じょうじゅ"],
  ["欠格事由", "けっかくじゆう"],
  ["欠格", "けっかく"],
  ["毒物劇物取扱責任者", "どくぶつげきぶつとりあつかいせきにんしゃ"],
  ["特定毒物", "とくていどくぶつ"],
  ["毒物", "どくぶつ"],
  ["劇物", "げきぶつ"],
  ["毒薬", "どくやく"],
  ["劇薬", "げきやく"],
  ["向精神薬", "こうせいしんやく"],
  ["覚醒剤", "かくせいざい"],
  ["麻薬元卸売業者", "まやくもとおろしうりぎょうしゃ"],
  ["麻薬卸売業者", "まやくおろしうりぎょうしゃ"],
  ["麻薬小売業者", "まやくこうりぎょうしゃ"],
  ["麻薬輸入業者", "まやくゆにゅうぎょうしゃ"],
  ["麻薬輸出業者", "まやくゆしゅつぎょうしゃ"],
  ["麻薬製造業者", "まやくせいぞうぎょうしゃ"],
  ["麻薬製剤業者", "まやくせいざいぎょうしゃ"],
  ["麻薬施用者", "まやくしようしゃ"],
  ["麻薬管理者", "まやくかんりしゃ"],
  ["麻薬研究者", "まやくけんきゅうしゃ"],
  ["麻薬取締員", "まやくとりしまりいん"],
  ["麻薬", "まやく"],
  ["記名押印", "きめいおういん"],
  ["疑義", "ぎぎ"],
  ["応需", "おうじゅ"],
  ["居宅", "きょたく"],
  ["専属", "せんぞく"],
  ["専任", "せんにん"],
  ["戒告", "かいこく"],
  ["滅失", "めっしつ"],
  ["盗取", "とうしゅ"],
  ["封かん証紙", "ふうかんしょうし"],
  ["公衆衛生", "こうしゅうえいせい"],
  ["保健衛生", "ほけんえいせい"],
  ["医療提供施設", "いりょうていきょうしせつ"],
  ["地域医療支援病院", "ちいきいりょうしえんびょういん"],
  ["特定機能病院", "とくていきのうびょういん"],
  ["臨床研究中核病院", "りんしょうけんきゅうちゅうかくびょういん"],
  ["介護老人保健施設", "かいごろうじんほけんしせつ"],
  ["前項", "ぜんこう"],
  ["前条", "ぜんじょう"],
  ["各号", "かくごう"],
  ["別表", "べっぴょう"],
  ["政令", "せいれい"],
  ["省令", "しょうれい"],
  ["厚生労働省令", "こうせいろうどうしょうれい"],
  // 法律文特有の大きい「つ」（促音）を読みやすく補正
  ["よつて", "よって"],
  ["あつて", "あって"],
  ["従つて", "したがって"],
  ["行つた", "おこなった"],
  ["行つて", "おこなって"],
  ["もつて", "もって"],
  ["限つて", "かぎって"],
  ["なつた", "なった"],
  ["なつて", "なって"],
  ["当たつて", "あたって"],
  ["当たつた", "あたった"],
  ["あたらず", "あたらず"],
  // 薬理・衛生・薬剤の略語読み上げ補正（暗記カードの耳勉用）
  ["CYP3A4", "シップさんエーよん"],
  ["CYP2C9", "シップにシーきゅう"],
  ["CYP2C19", "シップにシーじゅうきゅう"],
  ["CYP1A2", "シップいちエーに"],
  ["CYP", "シップ"],
  ["PK/PD", "ピーケーピーディー"],
  ["TDM", "ティーディーエム"],
  ["PT-INR", "ピーティーアイエヌアール"],
  ["APTT", "エーピーティーティー"],
  ["PMDA", "ピーエムディーエー"],
  ["DOAC", "ドアック"],
  ["SGLT2", "エスジーエルティーツー"],
  ["DPP-4", "ディーピーピーフォー"],
  ["GLP-1", "ジーエルピーワン"],
  ["α-GI", "アルファジーアイ"],
  ["MRSA", "エムアールエスエー"],
  ["NSAIDs", "エヌセイズ"],
  ["HbA1c", "ヘモグロビンエーワンシー"],
  ["eGFR", "イージーエフアール"],
  ["BOD", "ビーオーディー"],
  ["COD", "シーオーディー"],
  ["DO", "ディーオー"],
  ["BCG", "ビーシージー"],
  ["ACE阻害薬", "エースそがいやく"],
  ["ARB", "エーアールビー"],
  ["GFJ", "グレープフルーツジュース"],
  ["UGT1A1", "ユージーティーいちエーいち"],
  ["MTX", "メトトレキサート"],
  ["5-FU", "ファイブエフユー"],
  ["SJS/TEN", "エスジェイエステン"],
  ["CKD", "シーケーディー"],
  ["DDS", "ディーディーエス"],
  ["EPR効果", "イーピーアールこうか"],
  ["PVC", "ポリ塩化ビニル"],
  ["DEHP", "ディーイーエイチピー"],
  ["HPLC", "エイチピーエルシー"],
  ["ODS", "オーディーエス"],
  ["NMR", "エヌエムアール"],
  ["P-gp", "ピー糖タンパク"],
  ["KATP", "ケーエーティーピー"],
  ["Gq", "ジーキュー"],
  ["Gi", "ジーアイ"],
  ["Gs", "ジーエス"],
  ["Ⅱa", "にエー"],
  ["Ⅹa", "じゅうエー"],
  ["Na⁺", "ナトリウム"],
  ["Ca²⁺", "カルシウム"],
  ["SSRI", "エスエスアールアイ"],
  ["SNRI", "エスエヌアールアイ"],
  ["NaSSA", "ナッサ"],
  ["MARTA", "マルタ"],
  ["SDA", "エスディーエー"],
  ["CPMS", "シーピーエムエス"],
  ["SIADH", "エスアイエーディーエイチ"],
  ["ADH", "エーディーエイチ"],
  ["PTH", "ピーティーエイチ"],
  ["IgE", "アイジーイー"],
  ["IgG", "アイジージー"],
  ["IgM", "アイジーエム"],
  ["SLE", "エスエルイー"],
  ["ITP", "アイティーピー"],
];

function normalizeLawSpeechText(rawText) {
  let text = String(rawText || "");
  for (const [src, reading] of LAW_SPEECH_DICT) {
    text = text.split(src).join(reading);
  }
  // 改行を自然な一息に
  text = text.replace(/\n+/g, "。");
  return text;
}

function getJapaneseVoice() {
  if (!("speechSynthesis" in window)) return null;
  const voices = window.speechSynthesis.getVoices() || [];
  // より自然な日本語音声を優先選択
  const jpVoices = voices.filter((v) => v.lang && v.lang.toLowerCase().startsWith("ja"));
  return (
    jpVoices.find((v) => /Nanami|Kyoko|O-Ren|Google 日本語/i.test(v.name)) ||
    jpVoices[0] ||
    null
  );
}

function stopLawAudio() {
  state.lawAudioActive = false;
  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch (_) {}
  }
  document.querySelectorAll(".article-card.speaking").forEach((el) => el.classList.remove("speaking"));
  const playBtn = document.getElementById("btnLawPlayAll");
  const stopBtn = document.getElementById("btnLawStopAudio");
  if (playBtn) playBtn.style.display = "inline-flex";
  if (stopBtn) stopBtn.style.display = "none";
}

function speakLawIndex(idx, continuous) {
  if (!("speechSynthesis" in window)) {
    alert("お使いのブラウザは音声読み上げに対応していません。");
    return;
  }
  const entry = state.lawShownList[idx];
  if (!entry) {
    stopLawAudio();
    return;
  }

  try {
    window.speechSynthesis.cancel();
  } catch (_) {}

  state.lawAudioActive = true;
  const playBtn = document.getElementById("btnLawPlayAll");
  const stopBtn = document.getElementById("btnLawStopAudio");
  if (playBtn) playBtn.style.display = "none";
  if (stopBtn) stopBtn.style.display = "inline-flex";

  document.querySelectorAll(".article-card.speaking").forEach((el) => el.classList.remove("speaking"));
  const cardEl = document.querySelector(`.article-card[data-law-idx="${idx}"]`);
  if (cardEl) {
    cardEl.classList.add("speaking");
    cardEl.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const { lawShort, art } = entry;
  const tagsSpoken = (art.point_tags || []).length ? `。暗記ワード。${art.point_tags.join("、")}` : "";
  const trapSpoken = art.point_trap ? `。注意。${art.point_trap}` : "";
  const rawSpeechText = `${lawShort}、${art.title}、${(art.caption || "").replace(/[（）()]/g, "")}。${art.body}${tagsSpoken}${trapSpoken}`;
  const speechText = normalizeLawSpeechText(rawSpeechText);
  const utter = new SpeechSynthesisUtterance(speechText);
  utter.lang = "ja-JP";
  utter.rate = state.lawAudioRate || 1.0;
  const jpVoice = getJapaneseVoice();
  if (jpVoice) utter.voice = jpVoice;

  utter.onend = () => {
    if (!state.lawAudioActive) return;
    if (continuous && idx + 1 < state.lawShownList.length) {
      speakLawIndex(idx + 1, true);
    } else {
      stopLawAudio();
    }
  };
  utter.onerror = () => {
    stopLawAudio();
  };
  window.speechSynthesis.speak(utter);
}

function startLawPlayAll() {
  if (!state.lawShownList || state.lawShownList.length === 0) return;
  speakLawIndex(0, true);
}

async function openRelatedPastQuestions(qids, label, artIdx) {
  if (!qids || qids.length === 0) return;
  stopLawAudio();
  await loadAllExams();
  const qSet = new Set(qids);
  const pool = ALL_EXAM_NUMS.flatMap((n) => state.examCache[n] || []);
  const matched = pool.filter((q) => qSet.has(q.id));
  if (!matched.length) {
    alert("該当する過去問が見つかりませんでした。");
    return;
  }
  state.filteredQuestions = matched;
  state.currentIndex = 0;
  state.lawReturnTarget = { label, artIdx };
  const bar = document.getElementById("lawReturnBar");
  const txt = document.getElementById("lawReturnText");
  if (txt) txt.textContent = `⚖️ 「${label}」の関連過去問（${matched.length}問）を学習中`;
  if (bar) bar.classList.add("open");
  document.getElementById("examMatchCount").textContent = `⚖️ ${label} の関連過去問（${matched.length}問）`;
  switchView("exam");
  switchExamSubMode("practice");
  renderCurrentQuestion();
}

function renderLawView() {
  stopLawAudio();
  const statutes = state.studyPack?.statutes || [];
  const tabs = document.getElementById("lawTabs");
  tabs.innerHTML = "";

  const allBtn = document.createElement("button");
  allBtn.className = `tab-pill ${state.activeLawIdx === -1 ? "active" : ""}`;
  allBtn.textContent = `すべて（横断検索）`;
  allBtn.addEventListener("click", () => {
    state.activeLawIdx = -1;
    renderLawView();
  });
  tabs.appendChild(allBtn);

  statutes.forEach((law, idx) => {
    const btn = document.createElement("button");
    btn.className = `tab-pill ${idx === state.activeLawIdx ? "active" : ""}`;
    btn.textContent = `${law.short}（${law.articles.length}条）`;
    btn.addEventListener("click", () => {
      state.activeLawIdx = idx;
      renderLawView();
    });
    tabs.appendChild(btn);
  });
  renderLawArticles();
}

function updateLawMasteredSummary() {
  const statutes = state.studyPack?.statutes || [];
  const total = statutes.reduce((acc, s) => acc + (s.articles || []).length, 0);
  const map = state.progress.lawMastered || {};
  let done = 0;
  statutes.forEach((s) => {
    (s.articles || []).forEach((a) => {
      if (map[`${s.short}:${a.num}`]?.ok) done += 1;
    });
  });
  const el = document.getElementById("lawMasteredSummary");
  if (el) el.textContent = `暗記済 ${done} / ${total} 条文`;
}

function renderLawArticles() {
  const statutes = state.studyPack?.statutes || [];
  const container = document.getElementById("lawArticlesList");
  if (!statutes.length) {
    container.innerHTML = "<p>法令データを読み込み中です...</p>";
    return;
  }

  updateLawMasteredSummary();

  const kw = document.getElementById("lawSearch").value.trim();
  const targetLaws = state.activeLawIdx === -1 ? statutes : [statutes[state.activeLawIdx]].filter(Boolean);
  const masteredMap = state.progress.lawMastered || {};

  const matched = [];
  targetLaws.forEach((law) => {
    law.articles.forEach((art) => {
      const mKey = `${law.short}:${art.num}`;
      if (state.lawUnmasteredOnly && masteredMap[mKey]?.ok) return;
      if (!kw || `${law.name} ${law.short} ${art.title} ${art.caption} ${art.body}`.includes(kw)) {
        matched.push({ lawShort: law.short, art });
      }
    });
  });

  if (state.lawSort === "freq") {
    matched.sort((a, b) => (b.art.exam_count || 0) - (a.art.exam_count || 0));
  }

  const shown = matched.slice(0, 90);
  state.lawShownList = shown;
  container.innerHTML = "";
  if (shown.length === 0) {
    container.innerHTML = `<div class="card">${
      state.lawUnmasteredOnly
        ? "🎉 この法令の未暗記条文はすべて完了しました！「未暗記だけ：OFF」にすると全条文を見直せます。"
        : "該当する条文が見つかりません。別のキーワードでお試しください。"
    }</div>`;
    return;
  }

  const countNote = document.createElement("div");
  countNote.style.cssText = "font-size:12px; font-weight:700; color:var(--text-sub); margin-bottom:10px;";
  countNote.textContent = `該当条文：${matched.length}件（${state.lawSort === "freq" ? "過去10年よく出る順" : "条文順"}${state.lawUnmasteredOnly ? "・未暗記のみ" : ""}）`;
  container.appendChild(countNote);

  shown.forEach(({ lawShort, art }, idx) => {
    const mKey = `${lawShort}:${art.num}`;
    const isMastered = Boolean(masteredMap[mKey]?.ok);
    const div = document.createElement("div");
    div.className = `article-card${isMastered ? " law-mastered" : ""}`;
    div.dataset.lawIdx = String(idx);
    const bodyHtml = highlightClozeHtml(escapeHtml(art.body), art.keywords || []);
    const cnt = art.exam_count || 0;
    const freqBadge =
      cnt >= 5
        ? `<span class="badge badge-hot">🔥 過去10年で${cnt}問出題</span>`
        : cnt > 0
        ? `<span class="badge badge-seen">📌 過去10年で${cnt}問出題</span>`
        : "";
    const pastBtn =
      cnt > 0
        ? `<button type="button" class="btn btn-secondary btn-sm js-law-past-q">📝 関連過去問(${cnt}問)</button>`
        : "";

    const tags = art.point_tags || [];
    const trap = art.point_trap || "";
    const pointHtml =
      tags.length > 0 || trap
        ? `<div class="article-point-toggle">
            <button type="button" class="btn btn-secondary btn-sm js-point-toggle-btn">💡 暗記ポイント・ひっかけを見る ▼</button>
          </div>
          <div class="article-point-box">
            ${
              tags.length > 0
                ? `<div class="article-point-tags">
                    <span style="font-weight:800; color:#b45309; font-size:12px;">🎯 暗記ワード・数字</span>
                    ${tags.map((t) => `<span class="point-chip">${escapeHtml(t)}</span>`).join("")}
                  </div>`
                : ""
            }
            ${trap ? `<div class="article-point-trap">⚠️ ${escapeHtml(trap)}</div>` : ""}
          </div>`
        : "";

    div.innerHTML = `
      <div class="article-head">
        <div class="article-head-left">
          <span class="badge badge-subj">${escapeHtml(lawShort)}</span>
          <span class="article-title">${escapeHtml(art.title)}</span>
          <span class="article-caption">${escapeHtml(art.caption || "")}</span>
          ${freqBadge}
        </div>
        <div class="article-head-right">
          <button type="button" class="btn btn-secondary btn-sm law-master-btn js-law-master ${isMastered ? "done" : ""}">${isMastered ? "✅ 覚えた！" : "⬜ 未暗記"}</button>
          <button type="button" class="btn btn-secondary btn-sm js-law-speak">🔊 読む</button>
          ${pastBtn}
        </div>
      </div>
      <div class="article-body">${bodyHtml}</div>
      ${pointHtml}
    `;
    div.querySelectorAll(".cloze").forEach((span) => {
      span.addEventListener("click", () => span.classList.toggle("revealed"));
    });
    const ptBtn = div.querySelector(".js-point-toggle-btn");
    const ptBox = div.querySelector(".article-point-box");
    if (ptBtn && ptBox) {
      ptBtn.addEventListener("click", () => {
        const opened = ptBox.classList.toggle("point-open");
        ptBtn.textContent = opened ? "▲ 暗記ポイントを隠す" : "💡 暗記ポイント・ひっかけを見る ▼";
      });
    }
    const masterBtn = div.querySelector(".js-law-master");
    if (masterBtn) {
      masterBtn.addEventListener("click", () => {
        if (!state.progress.lawMastered) state.progress.lawMastered = {};
        const nextOk = !Boolean(state.progress.lawMastered[mKey]?.ok);
        state.progress.lawMastered[mKey] = { ok: nextOk, ts: Date.now() };
        saveProgress();
        updateLawMasteredSummary();
        if (state.lawUnmasteredOnly && nextOk) {
          renderLawArticles();
        } else {
          div.classList.toggle("law-mastered", nextOk);
          masterBtn.classList.toggle("done", nextOk);
          masterBtn.textContent = nextOk ? "✅ 覚えた！" : "⬜ 未暗記";
        }
      });
    }
    div.querySelector(".js-law-speak").addEventListener("click", () => {
      speakLawIndex(idx, false);
    });
    const pastQBtn = div.querySelector(".js-law-past-q");
    if (pastQBtn) {
      pastQBtn.addEventListener("click", () => {
        openRelatedPastQuestions(art.related_qids || [], `${lawShort} ${art.title}`, idx);
      });
    }
    container.appendChild(div);
  });
}

function highlightClozeHtml(escapedText, keywords) {
  if (!keywords || keywords.length === 0) return escapedText;
  const sorted = [...keywords].sort((a, b) => b.length - a.length).map((k) => escapeRegExp(escapeHtml(k)));
  const re = new RegExp(`(${sorted.join("|")})`, "g");
  return escapedText.replace(re, `<span class="cloze" title="タップで表示">$1</span>`);
}

async function openKinkiPastQuestions() {
  await Promise.all([loadStudyPack(), loadAllExams()]);
  const kinkiIds = state.studyPack?.kinki_past_qids || [];
  if (!kinkiIds.length) {
    alert("禁忌過去問データが見つかりませんでした。");
    return;
  }
  const pool = ALL_EXAM_NUMS.flatMap((n) => state.examCache[n] || []);
  const byId = new Map(pool.map((q) => [q.id, q]));
  const matched = kinkiIds.map((id) => byId.get(id)).filter(Boolean);
  if (!matched.length) {
    alert("該当する過去問が見つかりませんでした。");
    return;
  }
  document.getElementById("fExam").value = "all";
  document.getElementById("fSection").value = "all";
  document.getElementById("fSubject").value = "all";
  document.getElementById("fStatus").value = "all";
  document.getElementById("fSearch").value = "";
  state.filteredQuestions = matched;
  state.currentIndex = 0;
  switchView("exam");
  switchExamSubMode("practice");
  document.getElementById("examMatchCount").textContent = `🚨 過去10年の公式「禁忌・投与禁止」厳選過去問（${matched.length}問）`;
  renderCurrentQuestion();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// =========================================================================
// 3. 一問一答・○×＆🚨禁忌サバイバル演習（回答後ロック・全問完了結果レポート・弱点リトライ）
// =========================================================================
function getOxSourceList() {
  return state.oxMode === "kinki"
    ? state.studyPack?.kinki_questions || []
    : state.studyPack?.ox_questions || [];
}

function switchOxMode(mode) {
  state.oxMode = mode;
  state.oxCategory = "すべて";
  document.getElementById("tabOxLaw")?.classList.toggle("active", mode === "law");
  document.getElementById("tabOxKinki")?.classList.toggle("active", mode === "kinki");
  const lifeBar = document.getElementById("kinkiLifeBar");
  if (lifeBar) lifeBar.style.display = mode === "kinki" ? "flex" : "none";
  resetOxSession(false);
  renderOxView();
}

function bindOxControls() {
  document.getElementById("tabOxLaw")?.addEventListener("click", () => switchOxMode("law"));
  document.getElementById("tabOxKinki")?.addEventListener("click", () => switchOxMode("kinki"));
  document.getElementById("btnJumpKinkiPast")?.addEventListener("click", () => openKinkiPastQuestions());

  document.getElementById("btnOxTrue").addEventListener("click", () => answerOx(true));
  document.getElementById("btnOxFalse").addEventListener("click", () => answerOx(false));

  document.getElementById("btnOxPrev").addEventListener("click", () => {
    if (state.oxIndex > 0) {
      state.oxIndex -= 1;
      renderOxCard();
    }
  });

  document.getElementById("btnOxNext").addEventListener("click", () => {
    if (isOxAllAnswered() && state.oxIndex === state.oxList.length - 1) {
      showOxSummary();
      return;
    }
    if (state.oxIndex < state.oxList.length - 1) {
      state.oxIndex += 1;
      renderOxCard();
    } else if (isOxAllAnswered()) {
      showOxSummary();
    } else {
      // 未解答の問題へジャンプ
      const firstUnans = state.oxList.findIndex((q) => !state.oxSessionAnswers[q.id]);
      if (firstUnans >= 0) {
        state.oxIndex = firstUnans;
        renderOxCard();
      }
    }
  });

  document.getElementById("btnOxShuffle").addEventListener("click", () => {
    resetOxSession(true);
  });

  document.getElementById("btnOxRestart").addEventListener("click", () => {
    resetOxSession(false);
  });

  document.getElementById("btnOxRetryWrong").addEventListener("click", () => {
    const wrongs = state.oxList.filter((q) => {
      const a = state.oxSessionAnswers[q.id];
      return a && !a.correct;
    });
    if (wrongs.length === 0) {
      alert("間違えた問題はありません！全問正解おめでとうございます🎉");
      return;
    }
    state.oxList = wrongs;
    resetOxSession(true, true);
  });

  document.getElementById("btnOxRetryAllShuffle").addEventListener("click", () => {
    const all = getOxSourceList();
    state.oxList = state.oxCategory === "すべて" ? [...all] : all.filter((q) => q.category === state.oxCategory);
    resetOxSession(true);
  });

  document.getElementById("btnOxRetryAll").addEventListener("click", () => {
    const all = getOxSourceList();
    state.oxList = state.oxCategory === "すべて" ? [...all] : all.filter((q) => q.category === state.oxCategory);
    resetOxSession(false);
  });

  // PCキーボードショートカット（○×タブ表示中のみ有効）
  document.addEventListener("keydown", (e) => {
    if (state.currentView !== "ox" || state.oxSummaryShown) return;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    const k = e.key.toLowerCase();
    if (!state.oxAnswered && (k === "o" || k === "1")) {
      e.preventDefault();
      answerOx(true);
    } else if (!state.oxAnswered && (k === "x" || k === "2")) {
      e.preventDefault();
      answerOx(false);
    } else if (state.oxAnswered && (e.key === "Enter" || e.key === "ArrowRight")) {
      e.preventDefault();
      document.getElementById("btnOxNext").click();
    }
  });
}

function resetOxSession(doShuffle, keepList = false) {
  if (!keepList) {
    const all = getOxSourceList();
    state.oxList = state.oxCategory === "すべて" ? [...all] : all.filter((q) => q.category === state.oxCategory);
  }
  if (doShuffle) shuffleArray(state.oxList);
  state.oxIndex = 0;
  state.oxSessionAnswers = {};
  state.oxStartMs = Date.now();
  state.oxSummaryShown = false;
  state.oxSummaryReported = false;
  document.getElementById("oxPlayCard").style.display = "block";
  document.getElementById("oxSummaryCard").style.display = "none";
  renderOxCard();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function isOxAllAnswered() {
  return state.oxList.length > 0 && state.oxList.every((q) => Boolean(state.oxSessionAnswers[q.id]));
}

function getOxSessionStats() {
  const total = state.oxList.length;
  let answered = 0;
  let correct = 0;
  state.oxList.forEach((q) => {
    const a = state.oxSessionAnswers[q.id];
    if (a) {
      answered += 1;
      if (a.correct) correct += 1;
    }
  });
  return { total, answered, correct, wrong: answered - correct };
}

function renderOxView() {
  const all = getOxSourceList();
  const cats = ["すべて", ...new Set(all.map((q) => q.category))];
  const tabs = document.getElementById("oxCategoryTabs");
  tabs.innerHTML = "";
  cats.forEach((cat) => {
    const btn = document.createElement("button");
    btn.className = `tab-pill ${cat === state.oxCategory ? "active" : ""}`;
    const cnt = cat === "すべて" ? all.length : all.filter((q) => q.category === cat).length;
    btn.textContent = `${cat}（${cnt}）`;
    btn.addEventListener("click", () => {
      state.oxCategory = cat;
      resetOxSession(false);
      renderOxView();
    });
    tabs.appendChild(btn);
  });
  const lifeBar = document.getElementById("kinkiLifeBar");
  if (lifeBar) lifeBar.style.display = state.oxMode === "kinki" ? "flex" : "none";
  if (!state.oxStartMs) state.oxStartMs = Date.now();
  if (!state.oxSummaryShown) {
    renderOxCard();
  }
}

function updateOxTopStatus() {
  const st = getOxSessionStats();
  const pill = document.getElementById("oxScorePill");
  if (pill) {
    pill.textContent = `解答済 ${st.answered}/${st.total} ｜ 正解 ${st.correct} ｜ 不正解 ${st.wrong}`;
  }
  const fill = document.getElementById("oxProgressFill");
  if (fill) {
    const pct = st.total > 0 ? Math.round((st.answered / st.total) * 100) : 0;
    fill.style.width = `${pct}%`;
  }

  // 禁忌サバイバルモード時の本番基準ライフゲージ更新（2ミス以下で合格・3ミス以上で禁忌落ち！）
  if (state.oxMode === "kinki") {
    const bar = document.getElementById("kinkiLifeBar");
    const title = document.getElementById("kinkiLifeTitle");
    const hearts = document.getElementById("kinkiHeartsPill");
    if (bar && title && hearts) {
      bar.classList.remove("kinki-warn", "kinki-dead");
      if (st.wrong === 0) {
        title.textContent = "🚨 禁忌サバイバル中：禁忌ミス 0 / 2（本番基準：2問以下で合格・3問で無条件不合格！）";
        hearts.textContent = "❤️❤️❤️ セーフ（ミス0）";
      } else if (st.wrong === 1) {
        title.textContent = "⚠️ 禁忌ミス 1 / 2（あと1回まで！絶対慎重に確認しよう）";
        hearts.textContent = "❤️❤️💔 ミス 1/2";
      } else if (st.wrong === 2) {
        bar.classList.add("kinki-warn");
        title.textContent = "🔥 警告！禁忌ミス 2 / 2（もう1問でも落とすと本番では禁忌落ち＝不合格！）";
        hearts.textContent = "❤️💔💔 崖っぷち 2/2";
      } else {
        bar.classList.add("kinki-dead");
        title.textContent = `💀 禁忌ミス ${st.wrong}問（本番基準「2問以下」を超過！最後まで解き切って弱点を全部潰そう）`;
        hearts.textContent = `💀 禁忌落ち圏 (${st.wrong}ミス)`;
      }
    }
  }
}

function renderOxCard() {
  const q = state.oxList[state.oxIndex];
  if (!q) return;

  const prev = state.oxSessionAnswers[q.id];
  state.oxAnswered = Boolean(prev);

  document.getElementById("oxCatBadge").textContent = q.category;
  document.getElementById("oxProgress").textContent = `${state.oxIndex + 1} / ${state.oxList.length}`;
  document.getElementById("oxStatement").textContent = q.statement;

  const btnT = document.getElementById("btnOxTrue");
  const btnF = document.getElementById("btnOxFalse");
  btnT.textContent = state.oxMode === "kinki" ? "⭕ 安全・適切（○）" : "⭕ 正しい（○）";
  btnF.textContent = state.oxMode === "kinki" ? "❌ 絶対NG・禁忌（×）" : "❌ 誤り（×）";
  btnT.classList.remove("ox-picked-ok", "ox-picked-ng");
  btnF.classList.remove("ox-picked-ok", "ox-picked-ng");

  if (prev) {
    // すでに解答済み：ボタンを押せないようグレーアウト＆ロック！
    btnT.disabled = true;
    btnF.disabled = true;
    const pickedBtn = prev.chosen ? btnT : btnF;
    pickedBtn.classList.add(prev.correct ? "ox-picked-ok" : "ox-picked-ng");
    renderOxExplanationBox(q, prev.chosen, prev.correct);
  } else {
    btnT.disabled = false;
    btnF.disabled = false;
    document.getElementById("oxResultBox").style.display = "none";
  }

  document.getElementById("btnOxPrev").disabled = state.oxIndex === 0;
  const nextBtn = document.getElementById("btnOxNext");
  const allDone = isOxAllAnswered();
  if (allDone && state.oxIndex === state.oxList.length - 1) {
    nextBtn.textContent = `🏆 結果を見る（全${state.oxList.length}問完了！）`;
    nextBtn.className = "btn btn-accent";
  } else if (state.oxIndex === state.oxList.length - 1 && !allDone) {
    nextBtn.textContent = "未解答の問題へ →";
    nextBtn.className = "btn btn-primary";
  } else {
    nextBtn.textContent = "次へ →";
    nextBtn.className = "btn btn-primary";
  }

  updateOxTopStatus();
}

function jumpToLawByRef(refText) {
  const statutes = state.studyPack?.statutes || [];
  let targetIdx = -1;
  if (refText.includes("薬剤師法")) targetIdx = 0;
  else if (refText.includes("薬機法")) targetIdx = 1;
  else if (refText.includes("麻向法")) targetIdx = 2;
  else if (refText.includes("毒劇法")) targetIdx = 3;
  else if (refText.includes("医療法")) targetIdx = 4;
  if (targetIdx >= 0 && targetIdx < statutes.length) {
    state.activeLawIdx = targetIdx;
    switchView("law");
    renderLawView();
  }
}

function renderOxExplanationBox(q, choiceBool, isCorrect) {
  const box = document.getElementById("oxResultBox");
  box.style.display = "block";
  box.className = `judge-box ${isCorrect ? "ok" : "ng"}`;
  const allDone = isOxAllAnswered();
  const canJumpLaw = /薬剤師法|薬機法|麻向法|毒劇法|医療法/.test(q.ref || "");

  const isKinki = state.oxMode === "kinki";
  const ansLabel = q.answer
    ? isKinki
      ? "⭕ 安全・適切"
      : "⭕ 正しい"
    : isKinki
    ? "❌ 絶対NG・禁忌"
    : "❌ 誤り";

  box.innerHTML = `
    <div style="font-size:17px; margin-bottom:6px;">
      ${isCorrect ? "🎉 正解！" : "❌ 不正解…"}（あなたの解答：${choiceBool ? "○" : "×"} ／ 正解：${ansLabel}）
    </div>
    <div style="font-size:15px; line-height:1.75;">${escapeHtml(q.explanation)}</div>
    <div style="margin-top:8px; display:flex; flex-wrap:wrap; gap:8px; align-items:center; justify-content:space-between;">
      <span style="font-size:12px; opacity:0.85;">根拠：${escapeHtml(q.ref)}</span>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        ${canJumpLaw ? `<button type="button" class="btn btn-secondary btn-sm js-ox-jump-law">⚖️ 関連法令を見る</button>` : ""}
        ${allDone ? `<button type="button" class="btn btn-accent btn-sm js-ox-show-summary">🏆 全${state.oxList.length}問の結果を見る</button>` : ""}
      </div>
    </div>
  `;

  const lawBtn = box.querySelector(".js-ox-jump-law");
  if (lawBtn) lawBtn.addEventListener("click", () => jumpToLawByRef(q.ref || ""));
  const sumBtn = box.querySelector(".js-ox-show-summary");
  if (sumBtn) sumBtn.addEventListener("click", () => showOxSummary());
}

function answerOx(choiceBool) {
  const q = state.oxList[state.oxIndex];
  if (!q) return;
  // 既に解答済みなら二度押し・選び直しを完全ブロック！
  if (state.oxAnswered || state.oxSessionAnswers[q.id]) return;

  const isCorrect = choiceBool === q.answer;
  state.oxAnswered = true;
  state.oxSessionAnswers[q.id] = { chosen: choiceBool, correct: isCorrect };
  const prefix = state.oxMode === "kinki" ? "禁忌" : "○×";
  recordActivity("ox_answer", q.id, `${prefix}:${q.category}`, isCorrect);
  renderOxCard();
}

function showOxSummary() {
  state.oxSummaryShown = true;
  const st = getOxSessionStats();
  const elapsedSec = Math.max(1, Math.floor((Date.now() - (state.oxStartMs || Date.now())) / 1000));
  const pct = st.total > 0 ? Math.round((st.correct / st.total) * 100) : 0;
  const avgSec = st.total > 0 ? Math.round(elapsedSec / st.total) : 0;
  const isKinki = state.oxMode === "kinki";
  const isGreat = isKinki ? st.wrong <= 2 : pct >= 80;

  if (!state.oxSummaryReported) {
    state.oxSummaryReported = true;
    recordActivity(
      "ox_finish",
      `${st.correct}/${st.total} (${pct}%) ${formatMinSec(elapsedSec)}`,
      `${isKinki ? "🚨禁忌サバイバル完走" : "○×完走"}:${state.oxCategory}`,
      isGreat
    );
  }

  const hero = document.getElementById("oxSummaryHero");
  hero.className = `mock-result-hero ${isGreat ? "pass" : "fail"}`;
  let msg = "";
  if (isKinki) {
    msg =
      st.wrong === 0
        ? "🏆 禁忌ミス0問！パーフェクト生還！本番でも絶対大丈夫です！"
        : st.wrong <= 2
        ? `🎉 禁忌サバイバル合格！（ミス ${st.wrong}問 ／ 本番基準2問以下クリア）残りのミスも0にして万全に！`
        : `💀 禁忌落ち警告！（ミス ${st.wrong}問 ／ 本番では3問以上で無条件不合格…今すぐ間違えた禁忌だけ完全攻略しよう！）`;
  } else {
    msg =
      pct === 100
        ? "🏆 パーフェクト全問正解！！完璧です！"
        : pct >= 80
        ? "🎉 合格圏（80%以上）クリア！素晴らしい仕上がりです！"
        : "💪 間違えたひっかけ問題を今すぐ解き直して100%にしましょう！";
  }

  hero.innerHTML = `
    <div style="font-size:13px; font-weight:800; color:${isGreat ? "#065f46" : "#991b1b"};">
      ${isKinki ? "🚨 絶対NG！禁忌サバイバル演習" : "⚡ 法規・制度 ○×スピード演習"}（${escapeHtml(state.oxCategory)}・全${st.total}問）結果
    </div>
    <div class="mock-score-big" style="color:${isGreat ? "#059669" : "#dc2626"};">
      ${st.correct} / ${st.total} 問（${pct}%）
    </div>
    <div style="font-size:14px; font-weight:700; color:${isGreat ? "#065f46" : "#991b1b"};">${msg}</div>
  `;

  document.getElementById("oxSummaryKpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">所要時間</div><div class="kpi-val">${formatMinSec(elapsedSec)}</div></div>
    <div class="kpi-card"><div class="kpi-label">1問あたり平均</div><div class="kpi-val">${avgSec}秒</div></div>
    <div class="kpi-card"><div class="kpi-label">正解</div><div class="kpi-val" style="color:var(--success);">${st.correct}問</div></div>
    <div class="kpi-card"><div class="kpi-label">間違い</div><div class="kpi-val" style="color:var(--danger);">${st.wrong}問</div></div>
  `;

  // 分野別正答率
  const byCat = {};
  state.oxList.forEach((q) => {
    if (!byCat[q.category]) byCat[q.category] = { total: 0, correct: 0 };
    byCat[q.category].total += 1;
    if (state.oxSessionAnswers[q.id]?.correct) byCat[q.category].correct += 1;
  });

  const catBars = document.getElementById("oxSummaryCatBars");
  catBars.innerHTML = "";
  Object.entries(byCat).forEach(([cat, d]) => {
    const cp = Math.round((d.correct / d.total) * 100);
    const row = document.createElement("div");
    row.className = "bar-row";
    row.innerHTML = `
      <span style="font-weight:700;">${escapeHtml(cat)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${cp}%;"></div></div>
      <span style="text-align:right; font-weight:700;">${cp}% (${d.correct}/${d.total})</span>
    `;
    catBars.appendChild(row);
  });

  // 間違えた問題リスト
  const wrongs = state.oxList.filter((q) => {
    const a = state.oxSessionAnswers[q.id];
    return a && !a.correct;
  });
  const retryWrongBtn = document.getElementById("btnOxRetryWrong");
  retryWrongBtn.style.display = wrongs.length > 0 ? "inline-flex" : "none";
  retryWrongBtn.textContent = `🔁 間違えた ${wrongs.length} 問だけ今すぐ解き直す`;

  const wrap = document.getElementById("oxWrongListWrap");
  if (wrongs.length === 0) {
    wrap.innerHTML = `<div class="judge-box ok">✨ 間違えた問題は1問もありません！この調子で本試験もバッチリです！</div>`;
  } else {
    wrap.innerHTML =
      `<h3 style="margin:12px 0 8px; font-size:15px;">❌ 間違えた問題・ひっかけポイント復習（${wrongs.length}問）</h3>` +
      wrongs
        .map(
          (q) => `<div class="ox-wrong-item">
            <div style="margin-bottom:4px;">
              <span class="badge badge-subj">${escapeHtml(q.category)}</span>
              <strong style="margin-left:6px;">正解：${q.answer ? "⭕ 正しい" : "❌ 誤り"}</strong>
            </div>
            <div style="font-weight:700; margin-bottom:4px;">${escapeHtml(q.statement)}</div>
            <div style="color:#7f1d1d;">${escapeHtml(q.explanation)}</div>
            <div style="font-size:12px; color:#64748b; margin-top:4px;">根拠：${escapeHtml(q.ref)}</div>
          </div>`
        )
        .join("");
  }

  document.getElementById("oxPlayCard").style.display = "none";
  document.getElementById("oxSummaryCard").style.display = "block";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// =========================================================================
// 4. 紛らわしい比較表（10大テーマ・検索・列単位開閉・自動4択確認クイズ）
// =========================================================================
// 4. 暗記法＆20大比較表（20大比較表・めくる暗記カード60選・直前ゴロ赤シート）
// =========================================================================
function switchCmpSubMode(mode) {
  if (mode !== "cards") stopFlashcardAudio();
  state.cmpSubMode = mode;
  document.getElementById("tabCmpTables")?.classList.toggle("active", mode === "tables");
  document.getElementById("tabFlashCards")?.classList.toggle("active", mode === "cards");
  document.getElementById("tabGoroSheet")?.classList.toggle("active", mode === "sheet");

  const pTables = document.getElementById("cmpTablesPanel");
  const pCards = document.getElementById("flashCardsPanel");
  const pSheet = document.getElementById("goroSheetPanel");
  if (pTables) pTables.style.display = mode === "tables" ? "block" : "none";
  if (pCards) pCards.style.display = mode === "cards" ? "block" : "none";
  if (pSheet) pSheet.style.display = mode === "sheet" ? "block" : "none";

  if (mode === "tables") renderCompareTablesView();
  else if (mode === "cards") renderFlashcardView();
  else if (mode === "sheet") renderGoroSheetView();
}

function bindCompareControls() {
  // サブモード切替（20大比較表 / 暗記カード / 直前ゴロ赤シート）
  document.getElementById("tabCmpTables")?.addEventListener("click", () => switchCmpSubMode("tables"));
  document.getElementById("tabFlashCards")?.addEventListener("click", () => switchCmpSubMode("cards"));
  document.getElementById("tabGoroSheet")?.addEventListener("click", () => switchCmpSubMode("sheet"));

  // --- 20大比較表コントロール ---
  document.getElementById("btnToggleCmpMask").addEventListener("click", () => {
    state.cmpMaskOn = !state.cmpMaskOn;
    const btn = document.getElementById("btnToggleCmpMask");
    const resetBtn = document.getElementById("btnResetCmpMask");
    btn.textContent = state.cmpMaskOn ? "隠してテスト：ON" : "隠してテスト：OFF";
    btn.className = state.cmpMaskOn ? "btn btn-danger btn-sm" : "btn btn-secondary btn-sm";
    if (resetBtn) resetBtn.style.display = state.cmpMaskOn ? "inline-flex" : "none";
    renderCompareTablesList();
  });

  const resetBtn = document.getElementById("btnResetCmpMask");
  if (resetBtn) {
    resetBtn.addEventListener("click", () => {
      document.querySelectorAll(".cmp-table td.cell-open").forEach((td) => td.classList.remove("cell-open"));
    });
  }

  const crossQuizBtn = document.getElementById("btnStartCrossCmpQuiz");
  if (crossQuizBtn) {
    crossQuizBtn.addEventListener("click", () => openCrossCompareTableQuiz());
  }

  const searchEl = document.getElementById("cmpSearch");
  if (searchEl) {
    searchEl.addEventListener("input", () => renderCompareTablesList());
  }

  const closeQuizBtn = document.getElementById("btnCloseCmpQuiz");
  if (closeQuizBtn) {
    closeQuizBtn.addEventListener("click", () => {
      document.getElementById("cmpQuizModal").classList.remove("open");
    });
  }
  const quizModal = document.getElementById("cmpQuizModal");
  if (quizModal) {
    quizModal.addEventListener("click", (e) => {
      if (e.target.id === "cmpQuizModal") quizModal.classList.remove("open");
    });
  }

  // --- めくる暗記カード＆ゴロ帳コントロール ---
  document.getElementById("fcCardBody")?.addEventListener("click", () => toggleFlashcardFlip());
  document.getElementById("btnFcFlip")?.addEventListener("click", () => toggleFlashcardFlip());

  document.getElementById("btnFcHard")?.addEventListener("click", () => rateCurrentFlashcard("hard"));
  document.getElementById("btnFcMid")?.addEventListener("click", () => rateCurrentFlashcard("mid"));
  document.getElementById("btnFcEasy")?.addEventListener("click", () => rateCurrentFlashcard("easy"));

  document.getElementById("btnFcPrev")?.addEventListener("click", () => {
    stopFlashcardAudio();
    if (state.fcIndex > 0) {
      state.fcIndex -= 1;
      state.fcFlipped = false;
      renderFlashcardCard();
    }
  });
  document.getElementById("btnFcNext")?.addEventListener("click", () => {
    stopFlashcardAudio();
    if (state.fcDeck.length > 0) {
      state.fcIndex = (state.fcIndex + 1) % state.fcDeck.length;
      state.fcFlipped = false;
      renderFlashcardCard();
    }
  });

  const setFcFilter = (f) => {
    stopFlashcardAudio();
    state.fcFilter = f;
    rebuildFlashcardDeck(false);
    renderFlashcardView();
  };
  document.getElementById("btnFcFilterAll")?.addEventListener("click", () => setFcFilter("all"));
  document.getElementById("btnFcFilterWeak")?.addEventListener("click", () => setFcFilter("weak"));
  document.getElementById("btnFcFilterUnseen")?.addEventListener("click", () => setFcFilter("unseen"));

  document.getElementById("btnFcShuffle")?.addEventListener("click", () => {
    stopFlashcardAudio();
    rebuildFlashcardDeck(true);
    renderFlashcardView();
  });

  document.getElementById("btnFcAudioStart")?.addEventListener("click", () => {
    if (!state.fcDeck.length) return;
    speakFlashcardIndex(state.fcIndex, true);
  });
  document.getElementById("btnFcAudioStop")?.addEventListener("click", () => stopFlashcardAudio());
  document.getElementById("btnFcSpeakOne")?.addEventListener("click", () => {
    if (!state.fcDeck.length) return;
    speakFlashcardIndex(state.fcIndex, false);
  });
  document.getElementById("btnFcAudioSpeed")?.addEventListener("click", () => {
    const rates = [0.85, 1.0, 1.25, 1.5];
    const nextIdx = (rates.indexOf(state.fcAudioRate) + 1) % rates.length;
    state.fcAudioRate = rates[nextIdx];
    const el = document.getElementById("btnFcAudioSpeed");
    if (el) el.textContent = `速度：${state.fcAudioRate}x`;
  });

  // PCキーボード操作（暗記カード表示中）
  document.addEventListener("keydown", (e) => {
    if (state.currentView !== "compare" || state.cmpSubMode !== "cards") return;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (e.code === "Space") {
      e.preventDefault();
      toggleFlashcardFlip();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      document.getElementById("btnFcNext")?.click();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      document.getElementById("btnFcPrev")?.click();
    } else if (state.fcFlipped && e.key === "1") {
      e.preventDefault();
      rateCurrentFlashcard("hard");
    } else if (state.fcFlipped && e.key === "2") {
      e.preventDefault();
      rateCurrentFlashcard("mid");
    } else if (state.fcFlipped && e.key === "3") {
      e.preventDefault();
      rateCurrentFlashcard("easy");
    }
  });

  // --- 直前ゴロ赤シートコントロール ---
  document.getElementById("gsSearch")?.addEventListener("input", () => renderGoroSheetList());
  document.getElementById("btnGsRedSheet")?.addEventListener("click", () => {
    state.gsRedSheetOn = !state.gsRedSheetOn;
    const btn = document.getElementById("btnGsRedSheet");
    const list = document.getElementById("goroSheetList");
    if (btn) {
      btn.textContent = state.gsRedSheetOn ? "赤シート：ON" : "赤シート：OFF";
      btn.className = state.gsRedSheetOn ? "btn btn-danger btn-sm" : "btn btn-secondary btn-sm";
    }
    if (list) list.classList.toggle("redsheet-on", state.gsRedSheetOn);
  });
  document.getElementById("btnGsReset")?.addEventListener("click", () => {
    document.querySelectorAll("#goroSheetList .gs-mask-block.revealed").forEach((el) => el.classList.remove("revealed"));
  });
  document.getElementById("btnGsWeakOnly")?.addEventListener("click", () => {
    state.gsWeakOnly = !state.gsWeakOnly;
    const btn = document.getElementById("btnGsWeakOnly");
    if (btn) {
      btn.textContent = state.gsWeakOnly ? "🔴苦手・🟡あやしいだけ：ON" : "🔴苦手・🟡あやしいだけ：OFF";
      btn.className = state.gsWeakOnly ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
    }
    renderGoroSheetList();
  });
}

function renderCompareView() {
  renderCompareTablesView();
  rebuildFlashcardDeck(false);
  if (state.cmpSubMode === "cards") renderFlashcardView();
  else if (state.cmpSubMode === "sheet") renderGoroSheetView();
}

function renderCompareTablesView() {
  const tables = state.studyPack?.comparison_tables || [];
  const cats = ["すべて", ...new Set(tables.map((t) => t.category || "法規・制度"))];
  const tabs = document.getElementById("cmpCategoryTabs");
  if (tabs) {
    tabs.innerHTML = "";
    cats.forEach((cat) => {
      const btn = document.createElement("button");
      btn.className = `tab-pill ${cat === state.cmpCategory ? "active" : ""}`;
      const cnt = cat === "すべて" ? tables.length : tables.filter((t) => (t.category || "法規・制度") === cat).length;
      btn.textContent = `${cat}（${cnt}）`;
      btn.addEventListener("click", () => {
        state.cmpCategory = cat;
        renderCompareTablesView();
      });
      tabs.appendChild(btn);
    });
  }
  renderCompareTablesList();
}

function renderCompareTablesList() {
  const tables = state.studyPack?.comparison_tables || [];
  const kw = (document.getElementById("cmpSearch")?.value || "").trim().toLowerCase();
  const container = document.getElementById("compareContainer");
  container.innerHTML = "";

  const filtered = tables.filter((tbl) => {
    const cat = tbl.category || "法規・制度";
    if (state.cmpCategory !== "すべて" && cat !== state.cmpCategory) return false;
    if (kw) {
      const hay = `${tbl.title} ${tbl.subtitle} ${tbl.tip || ""} ${tbl.headers.join(" ")} ${tbl.rows.flat().join(" ")}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    container.innerHTML = `<div class="card">該当する比較表が見つかりません。別のキーワードでお試しください。</div>`;
    return;
  }

  filtered.forEach((tbl) => {
    const card = document.createElement("div");
    card.className = "card";
    const ths = tbl.headers
      .map(
        (h, cIdx) =>
          `<th class="${cIdx > 0 ? "cmp-col-clickable" : ""}" data-col="${cIdx}" title="${cIdx > 0 ? "テストモード時：クリックでこの列をまとめて開閉" : ""}">${escapeHtml(h)}</th>`
      )
      .join("");
    const trs = tbl.rows
      .map(
        (row) =>
          `<tr>${row
            .map((cell, cIdx) => `<td data-col="${cIdx}">${escapeHtml(cell)}</td>`)
            .join("")}</tr>`
      )
      .join("");

    const tipHtml = tbl.tip
      ? `${
          state.cmpMaskOn
            ? `<div style="margin-top:8px;"><button type="button" class="btn btn-secondary btn-sm js-cmp-tip-toggle">💡 語呂・ヒントを見る ▼</button></div>`
            : ""
        }<div class="cmp-tip-box" style="display:${state.cmpMaskOn ? "none" : "block"};">💡 ${escapeHtml(tbl.tip)}</div>`
      : "";

    card.innerHTML = `
      <div class="cmp-card-head">
        <div>
          <span class="badge badge-subj" style="margin-bottom:4px;">${escapeHtml(tbl.category || "法規・制度")}</span>
          <h3 style="margin:2px 0 4px; font-size:17px;">${escapeHtml(tbl.title)}</h3>
          <p style="margin:0; font-size:12.5px; color:var(--text-sub);">${escapeHtml(tbl.subtitle)}</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm js-start-cmp-quiz">🎯 この表から確認クイズ</button>
      </div>
      <div class="cmp-table-wrap">
        <table class="cmp-table ${state.cmpMaskOn ? "cmp-mask-on" : ""}">
          <thead><tr>${ths}</tr></thead>
          <tbody>${trs}</tbody>
        </table>
      </div>
      ${tipHtml}
    `;

    // セル単体タップで開閉
    card.querySelectorAll("td").forEach((td) => {
      td.addEventListener("click", () => {
        if (state.cmpMaskOn && Number(td.dataset.col) > 0) {
          td.classList.toggle("cell-open");
        }
      });
    });

    // 隠してテストON時の語呂ヒント開閉
    const tipToggle = card.querySelector(".js-cmp-tip-toggle");
    const tipBox = card.querySelector(".cmp-tip-box");
    if (tipToggle && tipBox) {
      tipToggle.addEventListener("click", () => {
        const isHidden = tipBox.style.display === "none";
        tipBox.style.display = isHidden ? "block" : "none";
        tipToggle.textContent = isHidden ? "▲ 語呂・ヒントを隠す" : "💡 語呂・ヒントを見る ▼";
      });
    }

    // 列見出しタップでその1列を一斉開閉（テストモードON時）
    card.querySelectorAll("th.cmp-col-clickable").forEach((th) => {
      th.addEventListener("click", () => {
        if (!state.cmpMaskOn) return;
        const col = th.dataset.col;
        const cells = [...card.querySelectorAll(`td[data-col="${col}"]`)];
        const anyClosed = cells.some((c) => !c.classList.contains("cell-open"));
        cells.forEach((c) => c.classList.toggle("cell-open", anyClosed));
      });
    });

    // この表から4択確認クイズを自動生成して開始
    card.querySelector(".js-start-cmp-quiz").addEventListener("click", () => {
      openCompareTableQuiz(tbl);
    });

    container.appendChild(card);
  });
}

function buildCandidatesFromTable(tbl) {
  const candidates = [];
  tbl.rows.forEach((row) => {
    const rowLabel = row[0];
    for (let cIdx = 1; cIdx < tbl.headers.length; cIdx++) {
      const ans = String(row[cIdx] || "").trim();
      if (!ans || ans === "規定なし" || ans === "-") continue;
      const colPool = [
        ...new Set(
          tbl.rows
            .map((r) => String(r[cIdx] || "").trim())
            .filter((v) => v && v !== ans)
        ),
      ];
      if (colPool.length < 2) continue;
      shuffleArray(colPool);
      const opts = [ans, ...colPool.slice(0, 3)];
      shuffleArray(opts);
      candidates.push({
        tableTitle: tbl.title,
        category: tbl.category || "法規・制度",
        rowLabel,
        colLabel: tbl.headers[cIdx],
        answer: ans,
        options: opts,
      });
    }
  });
  return candidates;
}

function runCompareQuizModal(title, questions, onRetry) {
  let qIdx = 0;
  let score = 0;
  let locked = false;

  document.getElementById("cmpQuizTitle").textContent = title;
  document.getElementById("cmpQuizModal").classList.add("open");

  const bodyEl = document.getElementById("cmpQuizBody");

  const renderQuizStep = () => {
    locked = false;
    if (qIdx >= questions.length) {
      const pct = Math.round((score / questions.length) * 100);
      recordActivity("cmp_quiz", title, `比較表クイズ(${score}/${questions.length})`, pct >= 80);
      bodyEl.innerHTML = `
        <div class="mock-result-hero ${pct >= 80 ? "pass" : "fail"}">
          <div style="font-size:14px; font-weight:800;">確認クイズ結果</div>
          <div class="mock-score-big" style="color:${pct >= 80 ? "#059669" : "#dc2626"};">${score} / ${questions.length} 問（${pct}%）</div>
          <div style="font-size:14px; font-weight:700;">${pct === 100 ? "🏆 パーフェクト！この範囲はバッチリ暗記できています！" : "💪 もう一度挑戦して100%にしましょう！"}</div>
        </div>
        <div style="display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" id="btnCmpQuizAgain">🔀 別の組み合わせでもう1回</button>
          <button type="button" class="btn btn-secondary" id="btnCmpQuizDone">閉じる</button>
        </div>
      `;
      bodyEl.querySelector("#btnCmpQuizAgain").addEventListener("click", () => onRetry());
      bodyEl.querySelector("#btnCmpQuizDone").addEventListener("click", () => {
        document.getElementById("cmpQuizModal").classList.remove("open");
      });
      return;
    }

    const q = questions[qIdx];
    bodyEl.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px; font-size:13px; font-weight:800; color:var(--text-sub); margin-bottom:8px;">
        <span>問題 ${qIdx + 1} / ${questions.length}</span>
        <span>正解数：${score}</span>
      </div>
      ${q.showSource ? `<div style="margin-bottom:8px;"><span class="badge badge-subj">${escapeHtml(q.category)}</span> <span style="font-size:12px; color:var(--text-sub); font-weight:700;">${escapeHtml(q.tableTitle)}</span></div>` : ""}
      <div class="ox-statement" style="font-size:17px; margin:0 0 14px;">
        「<strong>${escapeHtml(q.rowLabel)}</strong>」の <strong>【${escapeHtml(q.colLabel)}】</strong> として正しいのはどれか？
      </div>
      <div id="cmpQuizOpts">
        ${q.options
          .map(
            (opt, i) =>
              `<button type="button" class="cmp-quiz-opt" data-opt-idx="${i}">${i + 1}. ${escapeHtml(opt)}</button>`
          )
          .join("")}
      </div>
      <div id="cmpQuizJudge" style="display:none; margin-top:10px;"></div>
      <div style="text-align:right; margin-top:12px;">
        <button type="button" class="btn btn-primary" id="btnCmpQuizNext" style="display:none;">
          ${qIdx === questions.length - 1 ? "🏆 結果を見る" : "次の問題 →"}
        </button>
      </div>
    `;

    const optBtns = bodyEl.querySelectorAll(".cmp-quiz-opt");
    optBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        if (locked) return;
        locked = true;
        const picked = q.options[Number(btn.dataset.optIdx)];
        const isOk = picked === q.answer;
        if (isOk) score += 1;

        optBtns.forEach((b) => {
          b.disabled = true;
          const val = q.options[Number(b.dataset.optIdx)];
          if (val === q.answer) b.classList.add("ok");
          else if (b === btn && !isOk) b.classList.add("ng");
        });

        const jBox = bodyEl.querySelector("#cmpQuizJudge");
        jBox.style.display = "block";
        jBox.className = `judge-box ${isOk ? "ok" : "ng"}`;
        jBox.innerHTML = isOk
          ? `🎉 <strong>正解！</strong>`
          : `❌ <strong>不正解</strong>　正解は「<strong>${escapeHtml(q.answer)}</strong>」です。`;

        const nextB = bodyEl.querySelector("#btnCmpQuizNext");
        nextB.style.display = "inline-flex";
        nextB.onclick = () => {
          qIdx += 1;
          renderQuizStep();
        };
      });
    });
  };

  renderQuizStep();
}

function openCompareTableQuiz(tbl) {
  const candidates = buildCandidatesFromTable(tbl);
  if (candidates.length === 0) {
    alert("この表はクイズ生成できる項目数が少ないため、隠してテストをご利用ください。");
    return;
  }
  shuffleArray(candidates);
  const questions = candidates.slice(0, Math.min(5, candidates.length));
  runCompareQuizModal(`🎯 確認クイズ：${tbl.title}`, questions, () => openCompareTableQuiz(tbl));
}

function openCrossCompareTableQuiz() {
  const allTables = state.studyPack?.comparison_tables || [];
  const targetTables =
    state.cmpCategory === "すべて"
      ? allTables
      : allTables.filter((t) => (t.category || "法規・制度") === state.cmpCategory);
  const pool = [];
  targetTables.forEach((tbl) => {
    const cands = buildCandidatesFromTable(tbl);
    shuffleArray(cands);
    // 各表からバランスよく候補を抽出
    cands.slice(0, 3).forEach((c) => {
      c.showSource = true;
      pool.push(c);
    });
  });
  if (pool.length === 0) {
    alert("出題できる比較表データがありません。");
    return;
  }
  shuffleArray(pool);
  const questions = pool.slice(0, Math.min(10, pool.length));
  const label = state.cmpCategory === "すべて" ? "全25大比較表 横断10問テスト" : `${state.cmpCategory} 横断テスト`;
  runCompareQuizModal(`🔥 ${label}`, questions, () => openCrossCompareTableQuiz());
}

// =========================================================================
// 4-B. めくる暗記カード＆ゴロ帳（60選・3段階仕分け・聞き流し音声）
// =========================================================================
function getFlashcardLevel(cardId) {
  return state.progress.flashMastery?.[cardId]?.level || "unseen";
}

function rebuildFlashcardDeck(doShuffle) {
  const all = state.studyPack?.flashcards || [];
  let list = all.filter((c) => {
    if (state.fcCategory !== "すべて" && c.category !== state.fcCategory) return false;
    const lv = getFlashcardLevel(c.id);
    if (state.fcFilter === "weak") return lv === "hard" || lv === "mid";
    if (state.fcFilter === "unseen") return lv === "unseen";
    return true;
  });
  if (doShuffle) shuffleArray(list);
  state.fcDeck = list;
  state.fcIndex = 0;
  state.fcFlipped = false;
}

function updateFlashcardMasterySummary() {
  const all = state.studyPack?.flashcards || [];
  const total = all.length || 1;
  let easy = 0;
  let mid = 0;
  let hard = 0;
  let unseen = 0;
  all.forEach((c) => {
    const lv = getFlashcardLevel(c.id);
    if (lv === "easy") easy += 1;
    else if (lv === "mid") mid += 1;
    else if (lv === "hard") hard += 1;
    else unseen += 1;
  });
  const txt = document.getElementById("fcMasteryText");
  if (txt) txt.textContent = `🟢 覚えた ${easy} ｜ 🟡 あやしい ${mid} ｜ 🔴 苦手 ${hard} ｜ ⬜ 未学習 ${unseen}`;
  const bE = document.getElementById("fcBarEasy");
  const bM = document.getElementById("fcBarMid");
  const bH = document.getElementById("fcBarHard");
  if (bE) bE.style.width = `${(easy / total) * 100}%`;
  if (bM) bM.style.width = `${(mid / total) * 100}%`;
  if (bH) bH.style.width = `${(hard / total) * 100}%`;
}

function renderFlashcardView() {
  const all = state.studyPack?.flashcards || [];
  updateFlashcardMasterySummary();

  // 科目タブ
  const cats = ["すべて", ...new Set(all.map((c) => c.category))];
  const tabs = document.getElementById("fcCategoryTabs");
  if (tabs) {
    tabs.innerHTML = "";
    cats.forEach((cat) => {
      const btn = document.createElement("button");
      btn.className = `tab-pill ${cat === state.fcCategory ? "active" : ""}`;
      const cnt = cat === "すべて" ? all.length : all.filter((c) => c.category === cat).length;
      btn.textContent = `${cat}（${cnt}）`;
      btn.addEventListener("click", () => {
        stopFlashcardAudio();
        state.fcCategory = cat;
        rebuildFlashcardDeck(false);
        renderFlashcardView();
      });
      tabs.appendChild(btn);
    });
  }

  // 絞り込みボタン状態
  const setActiveBtn = (id, active) => {
    const el = document.getElementById(id);
    if (el) el.className = active ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
  };
  setActiveBtn("btnFcFilterAll", state.fcFilter === "all");
  setActiveBtn("btnFcFilterWeak", state.fcFilter === "weak");
  setActiveBtn("btnFcFilterUnseen", state.fcFilter === "unseen");

  renderFlashcardCard();
}

function renderFlashcardCard() {
  const card = state.fcDeck[state.fcIndex];
  const catEl = document.getElementById("fcCatBadge");
  const lvEl = document.getElementById("fcLevelBadge");
  const progEl = document.getElementById("fcProgress");
  const frontEl = document.getElementById("fcFrontText");
  const hintEl = document.getElementById("fcFlipHint");
  const backWrap = document.getElementById("fcBackWrap");
  const rateBar = document.getElementById("fcRateBar");

  if (!card) {
    if (catEl) catEl.textContent = state.fcCategory;
    if (lvEl) lvEl.textContent = "✨ クリア";
    if (progEl) progEl.textContent = "0 / 0";
    if (frontEl) {
      frontEl.textContent =
        state.fcFilter === "weak"
          ? "🎉 苦手・あやしいカードは現在0枚です！「すべて」に切り替えて復習できます。"
          : "🎉 該当する未学習カードはすべて完了しました！素晴らしいペースです！";
    }
    if (hintEl) hintEl.style.display = "none";
    if (backWrap) backWrap.style.display = "none";
    if (rateBar) rateBar.style.display = "none";
    return;
  }

  const lv = getFlashcardLevel(card.id);
  const lvMap = {
    easy: { text: "🟢 覚えた！", bg: "#d1fae5", fg: "#065f46" },
    mid: { text: "🟡 あやしい", bg: "#fef3c7", fg: "#92400e" },
    hard: { text: "🔴 苦手", bg: "#fee2e2", fg: "#991b1b" },
    unseen: { text: "⬜ 未学習", bg: "#f1f5f9", fg: "#475569" },
  };
  const meta = lvMap[lv] || lvMap.unseen;
  if (catEl) catEl.textContent = card.category;
  if (lvEl) {
    lvEl.textContent = meta.text;
    lvEl.style.background = meta.bg;
    lvEl.style.color = meta.fg;
  }
  if (progEl) progEl.textContent = `${state.fcIndex + 1} / ${state.fcDeck.length}`;
  if (frontEl) frontEl.textContent = card.front;

  document.getElementById("fcAnswerText").textContent = card.answer;
  document.getElementById("fcGoroText").textContent = card.goro || "（比較表・条文と合わせてイメージ暗記！）";
  const tipEl = document.getElementById("fcTipBox");
  if (tipEl) {
    tipEl.style.display = card.tip ? "block" : "none";
    tipEl.textContent = card.tip ? `⚠️ ひっかけ注意：${card.tip}` : "";
  }

  if (hintEl) hintEl.style.display = state.fcFlipped ? "none" : "block";
  if (backWrap) backWrap.style.display = state.fcFlipped ? "flex" : "none";
  if (rateBar) rateBar.style.display = state.fcFlipped ? "grid" : "none";
  document.getElementById("btnFcPrev").disabled = state.fcIndex === 0;
}

function toggleFlashcardFlip() {
  if (!state.fcDeck.length) return;
  state.fcFlipped = !state.fcFlipped;
  renderFlashcardCard();
}

function rateCurrentFlashcard(level) {
  const card = state.fcDeck[state.fcIndex];
  if (!card) return;
  stopFlashcardAudio();
  if (!state.progress.flashMastery) state.progress.flashMastery = {};
  state.progress.flashMastery[card.id] = { level, ts: Date.now() };
  saveProgress();
  recordActivity("flashcard", card.id, `暗記:${card.category}`, level === "easy");
  updateFlashcardMasterySummary();

  // 「🔴 苦手」は忘却防止のため、3枚あとに自動で割り込み再出題！
  if (level === "hard" && state.fcDeck.length > 1) {
    const insertAt = Math.min(state.fcIndex + 4, state.fcDeck.length);
    state.fcDeck.splice(insertAt, 0, card);
  }

  if (state.fcIndex + 1 < state.fcDeck.length) {
    state.fcIndex += 1;
  } else {
    state.fcIndex = 0;
  }
  state.fcFlipped = false;
  renderFlashcardCard();
}

function stopFlashcardAudio() {
  state.fcAudioActive = false;
  if (state.fcAudioTimer) {
    clearTimeout(state.fcAudioTimer);
    state.fcAudioTimer = null;
  }
  if ("speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch (_) {}
  }
  document.getElementById("fcStageCard")?.classList.remove("fc-audio-playing");
  const startBtn = document.getElementById("btnFcAudioStart");
  const stopBtn = document.getElementById("btnFcAudioStop");
  if (startBtn) startBtn.style.display = "inline-flex";
  if (stopBtn) stopBtn.style.display = "none";
}

function speakFlashcardIndex(idx, continuous) {
  if (!("speechSynthesis" in window)) {
    alert("お使いのブラウザは音声読み上げに対応していません。");
    return;
  }
  const card = state.fcDeck[idx];
  if (!card) {
    stopFlashcardAudio();
    return;
  }
  stopLawAudio();
  if (state.fcAudioTimer) {
    clearTimeout(state.fcAudioTimer);
    state.fcAudioTimer = null;
  }
  try {
    window.speechSynthesis.cancel();
  } catch (_) {}

  state.fcAudioActive = true;
  state.fcIndex = idx;
  state.fcFlipped = false;
  renderFlashcardCard();

  document.getElementById("fcStageCard")?.classList.add("fc-audio-playing");
  const startBtn = document.getElementById("btnFcAudioStart");
  const stopBtn = document.getElementById("btnFcAudioStop");
  if (startBtn) startBtn.style.display = "none";
  if (stopBtn) stopBtn.style.display = "inline-flex";

  const jpVoice = getJapaneseVoice();
  const rate = state.fcAudioRate || 1.0;

  const qUtter = new SpeechSynthesisUtterance(normalizeLawSpeechText(`問題。${card.front}`));
  qUtter.lang = "ja-JP";
  qUtter.rate = rate;
  if (jpVoice) qUtter.voice = jpVoice;

  qUtter.onend = () => {
    if (!state.fcAudioActive) return;
    // 2.5秒間のシンキングタイム → 自動でカードをめくって答え＆ゴロを読み上げ！
    state.fcAudioTimer = setTimeout(() => {
      if (!state.fcAudioActive) return;
      state.fcFlipped = true;
      renderFlashcardCard();

      const ansRaw = `答え。${card.answer}。${card.goro ? `ゴロ合わせ。${card.goro}` : ""}`;
      const aUtter = new SpeechSynthesisUtterance(normalizeLawSpeechText(ansRaw));
      aUtter.lang = "ja-JP";
      aUtter.rate = rate;
      if (jpVoice) aUtter.voice = jpVoice;

      aUtter.onend = () => {
        if (!state.fcAudioActive) return;
        if (continuous && idx + 1 < state.fcDeck.length) {
          state.fcAudioTimer = setTimeout(() => {
            if (state.fcAudioActive) speakFlashcardIndex(idx + 1, true);
          }, 1100);
        } else {
          stopFlashcardAudio();
        }
      };
      aUtter.onerror = () => stopFlashcardAudio();
      window.speechSynthesis.speak(aUtter);
    }, 2400);
  };
  qUtter.onerror = () => stopFlashcardAudio();
  window.speechSynthesis.speak(qUtter);
}

// =========================================================================
// 4-C. 直前ゴロ＆重要数値 赤シート一覧
// =========================================================================
function renderGoroSheetView() {
  const all = state.studyPack?.flashcards || [];
  const cats = ["すべて", ...new Set(all.map((c) => c.category))];
  const tabs = document.getElementById("gsCategoryTabs");
  if (tabs) {
    tabs.innerHTML = "";
    cats.forEach((cat) => {
      const btn = document.createElement("button");
      btn.className = `tab-pill ${cat === state.gsCategory ? "active" : ""}`;
      const cnt = cat === "すべて" ? all.length : all.filter((c) => c.category === cat).length;
      btn.textContent = `${cat}（${cnt}）`;
      btn.addEventListener("click", () => {
        state.gsCategory = cat;
        renderGoroSheetView();
      });
      tabs.appendChild(btn);
    });
  }
  renderGoroSheetList();
}

function renderGoroSheetList() {
  const all = state.studyPack?.flashcards || [];
  const kw = (document.getElementById("gsSearch")?.value || "").trim().toLowerCase();
  const container = document.getElementById("goroSheetList");
  if (!container) return;
  container.classList.toggle("redsheet-on", state.gsRedSheetOn);
  container.innerHTML = "";

  const filtered = all.filter((c) => {
    if (state.gsCategory !== "すべて" && c.category !== state.gsCategory) return false;
    if (state.gsWeakOnly) {
      const lv = getFlashcardLevel(c.id);
      if (lv !== "hard" && lv !== "mid") return false;
    }
    if (kw) {
      const hay = `${c.category} ${c.front} ${c.answer} ${c.goro || ""} ${c.tip || ""}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });

  if (!filtered.length) {
    container.innerHTML = `<div class="card">該当するゴロ・暗記項目が見つかりません。フィルタや検索ワードを変更してみてください。</div>`;
    return;
  }

  filtered.forEach((c) => {
    const lv = getFlashcardLevel(c.id);
    const lvTag =
      lv === "easy" ? "🟢 覚えた" : lv === "mid" ? "🟡 あやしい" : lv === "hard" ? "🔴 苦手" : "⬜ 未学習";
    const item = document.createElement("div");
    item.className = "gs-item";
    item.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:6px;">
        <span class="badge badge-subj">${escapeHtml(c.category)}</span>
        <span style="font-size:12px; font-weight:800; color:var(--text-sub);">${lvTag}</span>
      </div>
      <div class="gs-prompt">${escapeHtml(c.front)}</div>
      <div class="gs-mask-block gs-goro" data-mask-label="🎵 タップして語呂合わせを表示" title="タップで表示/非表示">🎵 ${escapeHtml(c.goro || "")}</div>
      <div class="gs-mask-block gs-ans" data-mask-label="📕 タップして答えを表示" title="タップで表示/非表示">✅ ${escapeHtml(c.answer)}</div>
      ${c.tip ? `<div class="gs-mask-block gs-tip" data-mask-label="⚠️ タップしてひっかけ注意を表示" title="タップで表示/非表示">⚠️ ${escapeHtml(c.tip)}</div>` : ""}
    `;
    item.querySelectorAll(".gs-mask-block").forEach((blk) => {
      blk.addEventListener("click", () => {
        if (state.gsRedSheetOn) blk.classList.toggle("revealed");
      });
    });
    container.appendChild(item);
  });
}

// =========================================================================
// 5. ダッシュボード＆バックアップ
// =========================================================================
function bindDashboardControls() {
  document.getElementById("btnDashReviewWrong").addEventListener("click", async () => {
    switchView("exam");
    await loadAllExams();
    document.getElementById("fExam").value = "all";
    document.getElementById("fSection").value = "all";
    document.getElementById("fSubject").value = "all";
    document.getElementById("fStatus").value = "wrong";
    document.getElementById("fSearch").value = "";
    await applyExamFilter();
  });

  document.getElementById("btnExportBackup").addEventListener("click", async () => {
    const text = JSON.stringify(state.progress);
    try {
      await navigator.clipboard.writeText(text);
      alert("学習記録のバックアップをクリップボードにコピーしました！メモ帳やLINEに保存してください。");
    } catch (_) {
      prompt("以下の文字列をすべてコピーして保存してください：", text);
    }
  });

  document.getElementById("btnImportBackup").addEventListener("click", () => {
    const raw = prompt("バックアップ文字列を貼り付けてください：");
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed.answers) throw new Error("形式が不正です");
      state.progress = parsed;
      saveProgress();
      renderDashboard();
      applyExamFilter();
      alert("学習記録を復元しました！");
    } catch (e) {
      alert("復元に失敗しました。正しいバックアップ文字列か確認してください。");
    }
  });

  const syncNowBtn = document.getElementById("btnSyncProgressNow");
  if (syncNowBtn) {
    syncNowBtn.addEventListener("click", () => checkCloudMockDraft(true));
  }
}

function renderDashboard() {
  const s = getOverallStats();
  document.getElementById("kpiToday").textContent = `${s.todayCount}問`;
  document.getElementById("kpiTotal").textContent = `${s.total}問`;
  document.getElementById("kpiAcc").textContent = s.total > 0 ? `${s.acc}%` : "-";
  document.getElementById("kpiWrong").textContent = `${s.wrong}問`;

  // 禁忌・要注意問題の正答率集計
  const kinkiEl = document.getElementById("kpiKinki");
  if (kinkiEl) {
    const kIds = state.studyPack?.kinki_past_qids || [];
    let kAns = 0;
    let kOk = 0;
    kIds.forEach((id) => {
      const a = state.progress.answers[id];
      if (a) {
        kAns += 1;
        if (a.correct) kOk += 1;
      }
    });
    if (kAns === 0) {
      kinkiEl.textContent = `未挑戦 (全${kIds.length}問)`;
    } else {
      const kPct = Math.round((kOk / kAns) * 100);
      kinkiEl.textContent = `${kPct}% (${kOk}/${kAns})`;
      kinkiEl.style.color = kPct >= 90 ? "#059669" : kPct >= 70 ? "#d97706" : "#b91c1c";
    }
  }

  // 科目別集計
  const bySubj = {};
  SUBJECT_LIST.forEach((sub) => (bySubj[sub] = { total: 0, correct: 0 }));
  Object.values(state.progress.answers).forEach((a) => {
    if (!bySubj[a.subject]) bySubj[a.subject] = { total: 0, correct: 0 };
    bySubj[a.subject].total += 1;
    if (a.correct) bySubj[a.subject].correct += 1;
  });

  const sb = document.getElementById("subjectBars");
  sb.innerHTML = "";
  SUBJECT_LIST.forEach((sub) => {
    const d = bySubj[sub];
    const pct = d.total > 0 ? Math.round((d.correct / d.total) * 100) : 0;
    const row = document.createElement("div");
    row.className = "bar-row";
    row.innerHTML = `
      <span style="font-weight:700;">${sub}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%;"></div></div>
      <span style="text-align:right; font-weight:700;">${d.total > 0 ? `${pct}% (${d.total})` : "未挑戦"}</span>
    `;
    sb.appendChild(row);
  });

  // 直近7日間
  const wb = document.getElementById("weeklyBars");
  wb.innerHTML = "";
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const dt = new Date();
    dt.setDate(dt.getDate() - i);
    const k = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
    days.push({ key: k, count: state.progress.daily[k]?.count || 0 });
  }
  const maxC = Math.max(10, ...days.map((d) => d.count));
  days.forEach((d) => {
    const pct = Math.round((d.count / maxC) * 100);
    const row = document.createElement("div");
    row.className = "bar-row";
    row.innerHTML = `
      <span>${d.key.slice(5)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%; background:linear-gradient(90deg,#d97706,#f59e0b);"></div></div>
      <span style="text-align:right; font-weight:700;">${d.count}問</span>
    `;
    wb.appendChild(row);
  });
}

// =========================================================================
// 裏機能：お父さん専用・こっそり見守りレポート
// =========================================================================
function bindSecretParentTrigger() {
  let taps = 0;
  let tapTimer = null;
  const onTap = () => {
    taps += 1;
    clearTimeout(tapTimer);
    if (taps >= 7) {
      taps = 0;
      openParentModal();
    } else {
      tapTimer = setTimeout(() => (taps = 0), 1800);
    }
  };
  document.getElementById("pcBrandTitle").addEventListener("click", onTap);
  document.getElementById("mobileBrandTitle").addEventListener("click", onTap);

  document.getElementById("btnCloseParent").addEventListener("click", () => {
    document.getElementById("parentModal").classList.remove("open");
  });
  document.getElementById("btnFetchCloudReport").addEventListener("click", () => fetchCloudParentReport());
  document.getElementById("btnSendTestPing").addEventListener("click", () => {
    if (!PARENT_WEBHOOK_URL) {
      alert("Googleスプレッドシート連携URL（PARENT_WEBHOOK_URL）が未設定です。");
      return;
    }
    sendSilentParentLog("test_ping", "TEST", "親テスト接続確認", true, true);
    alert("テスト記録を送信しました。数秒後に「クラウドから最新レポート取得」を押して確認してください。");
  });

  const muteBtn = document.getElementById("btnToggleParentMute");
  if (muteBtn) {
    muteBtn.addEventListener("click", () => {
      setParentMuted(!isParentMuted());
      updateParentMuteUI();
    });
  }

  const clearLocalBtn = document.getElementById("btnClearLocalProgress");
  if (clearLocalBtn) {
    clearLocalBtn.addEventListener("click", () => {
      if (!confirm("この端末（ブラウザ）に保存されている学習記録・模試履歴をすべて0にリセットしますか？\n※Googleスプレッドシートや他の端末の記録は消えません。")) {
        return;
      }
      state.progress = {
        deviceId: state.progress.deviceId || "dev-" + Math.random().toString(36).slice(2, 10),
        answers: {},
        bookmarks: {},
        memos: {},
        daily: {},
        recent: [],
        mockHistory: [],
      };
      saveProgress(true);
      renderDashboard();
      renderMockHistory();
      applyExamFilter();
      if (!PARENT_WEBHOOK_URL) renderParentTablesFromLocal();
      alert("この端末の学習記録を真っさらにリセットしました！");
    });
  }
}

function updateParentMuteUI() {
  const lbl = document.getElementById("parentDeviceTagLabel");
  if (lbl) lbl.textContent = getDeviceLabel();
  const btn = document.getElementById("btnToggleParentMute");
  if (!btn) return;
  const muted = isParentMuted();
  if (muted) {
    btn.textContent = "🔇 お父さん用（送信OFF・混ざらない）";
    btn.className = "btn btn-danger btn-sm";
  } else {
    btn.textContent = "📡 通常（この端末の学習を記録送信）";
    btn.className = "btn btn-secondary btn-sm";
  }
}

function openParentModal() {
  document.getElementById("parentModal").classList.add("open");
  updateParentMuteUI();
  const statusEl = document.getElementById("parentCloudStatus");
  if (PARENT_WEBHOOK_URL) {
    statusEl.innerHTML = "✅ <strong>クラウド遠隔見守り連携：ON</strong>（お子さんのスマホの学習履歴をリアルタイム取得できます）";
    fetchCloudParentReport();
  } else {
    statusEl.innerHTML =
      "ℹ️ <strong>現在は「この端末内の記録」を表示中</strong>です。<br>別端末（お子さんのスマホ）の勉強状況を遠隔で見るには、同梱の <code>gas_parent_logger.gs</code> をGoogleスプレッドシートに設置し、<code>app.js</code> の <code>PARENT_WEBHOOK_URL</code> にURLを貼るだけで完了します。";
    renderParentTablesFromLocal();
  }
}

async function fetchCloudParentReport() {
  if (!PARENT_WEBHOOK_URL) {
    renderParentTablesFromLocal();
    return;
  }
  const statusEl = document.getElementById("parentCloudStatus");
  statusEl.innerHTML = "🔄 クラウド（Googleスプレッドシート）から最新レポートを取得中...";
  try {
    const resp = await fetch(PARENT_WEBHOOK_URL);
    const data = await resp.json();
    if (!data.ok) throw new Error(data.error || "API error");
    statusEl.innerHTML = `✅ <strong>クラウド最新レポート取得完了</strong>（取得時刻：${nowTimeStr()}）`;
    renderParentTables(data.daily || [], data.recentLogs || []);
  } catch (err) {
    statusEl.innerHTML = `⚠️ クラウド取得に失敗しました（ローカル記録を表示します）：${escapeHtml(String(err))}`;
    renderParentTablesFromLocal();
  }
}

function renderParentTablesFromLocal() {
  const daily = Object.entries(state.progress.daily)
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, v]) => ({
      date,
      answers: v.count || 0,
      correct: v.correct || 0,
      minutes: v.minutes || 0,
      lastActive: v.lastActive || "-",
    }));
  renderParentTables(daily, state.progress.recent || []);
}

function formatCloudDate(val) {
  const s = String(val || "");
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }
  return s;
}

function formatCloudTime(val) {
  const s = String(val || "");
  if (/^\d{2}:\d{2}/.test(s)) return s;
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  }
  return s;
}

function formatCloudDateTime(val) {
  const s = String(val || "");
  if (/^\d{4}-\d{2}-\d{2}\s\d{2}:\d{2}/.test(s)) return s;
  const d = new Date(s);
  if (!isNaN(d.getTime())) {
    return `${formatCloudDate(d)} ${formatCloudTime(d)}`;
  }
  return s;
}

function renderParentTables(daily, recent) {
  const dBody = document.querySelector("#parentDailyTable tbody");
  dBody.innerHTML = daily.length
    ? daily
        .map((d) => {
          const pct = d.answers > 0 ? Math.round((d.correct / d.answers) * 100) + "%" : "-";
          return `<tr>
            <td><strong>${escapeHtml(formatCloudDate(d.date))}</strong></td>
            <td>${d.answers}問</td>
            <td>${d.correct}問</td>
            <td>${pct}</td>
            <td>約${d.minutes}分</td>
            <td>${escapeHtml(formatCloudTime(d.lastActive))}</td>
          </tr>`;
        })
        .join("")
    : `<tr><td colspan="6" style="text-align:center;color:var(--text-sub);">まだ記録がありません</td></tr>`;

  const rBody = document.querySelector("#parentRecentTable tbody");
  rBody.innerHTML = recent.length
    ? recent
        .slice(0, 30)
        .map(
          (r) => `<tr>
            <td>${escapeHtml(formatCloudDateTime(r.ts))}</td>
            <td><span class="badge" style="background:#f1f5f9;color:#334155;">${escapeHtml(r.device || "-")}</span></td>
            <td>${escapeHtml(r.event)}</td>
            <td>${escapeHtml(r.subject)}</td>
            <td>${escapeHtml(r.qid)}</td>
            <td><strong>${escapeHtml(r.result)}</strong></td>
          </tr>`
        )
        .join("")
    : `<tr><td colspan="6" style="text-align:center;color:var(--text-sub);">まだ記録がありません</td></tr>`;
}

// =========================================================================
// 実践試験モード（本番フル模試メイン・10秒カウントダウン・タイム計測・一括採点）
// =========================================================================
const FULL_MOCK_BLOCKS = {
  day1_1: { label: "1日目① 必須問題", startQ: 1, endQ: 90, limitMin: 90, isHissuFull: true },
  day1_2: { label: "1日目② 薬学理論問題①", startQ: 91, endQ: 150, limitMin: 150, isHissuFull: false },
  day1_3: { label: "1日目③ 薬学理論問題②", startQ: 151, endQ: 195, limitMin: 115, isHissuFull: false },
  day2_1: { label: "2日目① 薬学実践問題①", startQ: 196, endQ: 245, limitMin: 125, isHissuFull: false },
  day2_2: { label: "2日目② 薬学実践問題②", startQ: 246, endQ: 285, limitMin: 100, isHissuFull: false },
  day2_3: { label: "2日目③ 薬学実践問題③", startQ: 286, endQ: 345, limitMin: 150, isHissuFull: false },
  all_345: { label: "全科目 通しフル模試", startQ: 1, endQ: 345, limitMin: 730, isHissuFull: false },
};

function bindMockControls() {
  const tabPrac = document.getElementById("tabPracticeMode");
  const tabMock = document.getElementById("tabMockMode");
  const tabCbt = document.getElementById("tabCbtMode");
  if (!tabPrac || !tabMock) return;

  tabPrac.addEventListener("click", () => {
    state.fromCbtPractice = false;
    switchExamSubMode("practice");
  });
  tabMock.addEventListener("click", () => {
    switchExamSubMode("mock");
    renderMockHistory();
  });
  if (tabCbt) {
    tabCbt.addEventListener("click", () => {
      switchExamSubMode("cbt");
      refreshCbtQuestionList();
    });
  }
  bindCbtControls();

  // メイン：本番フル模試（回数選択＋本番ブロック選択＋10秒カウントダウン）
  document.getElementById("btnStartFullMock").addEventListener("click", async () => {
    const examNum = Number(document.getElementById("fullMockExam").value) || 111;
    const blockKey = document.getElementById("fullMockBlock").value;
    const blk = FULL_MOCK_BLOCKS[blockKey] || FULL_MOCK_BLOCKS.day1_1;

    await startMockByConfig({
      title: `第${examNum}回 ${blk.label}`,
      exam: String(examNum),
      section: "all",
      subject: "all",
      startQ: blk.startQ,
      endQ: blk.endQ,
      count: blk.endQ - blk.startQ + 1,
      limitMin: blk.limitMin,
      shuffleOrder: false,
      isHissuFull: blk.isHissuFull,
    });
  });

  document.getElementById("presetKinki15")?.addEventListener("click", async () => {
    await startMockByConfig({
      title: "🚨 禁忌・要注意 集中模試（15問）",
      exam: "all",
      section: "all",
      subject: "all",
      count: 15,
      limitMin: 20,
      shuffleOrder: true,
      isHissuFull: false,
      kinkiOnly: true,
    });
  });

  document.getElementById("presetHissu10").addEventListener("click", async () => {
    await startMockByConfig({
      title: "必須ミニ模試（10問）",
      exam: "all",
      section: "必須",
      subject: "all",
      count: 10,
      limitMin: 10,
      shuffleOrder: true,
      isHissuFull: false,
    });
  });

  document.getElementById("presetLaw15").addEventListener("click", async () => {
    await startMockByConfig({
      title: "法規・制度 集中模試（15問）",
      exam: "all",
      section: "all",
      subject: "法規・制度・倫理",
      count: 15,
      limitMin: 20,
      shuffleOrder: true,
      isHissuFull: false,
    });
  });

  document.getElementById("presetRiron20").addEventListener("click", async () => {
    await startMockByConfig({
      title: "薬学理論スピード模試（20問）",
      exam: "all",
      section: "理論",
      subject: "all",
      count: 20,
      limitMin: 35,
      shuffleOrder: true,
      isHissuFull: false,
    });
  });

  document.getElementById("btnStartCustomMock").addEventListener("click", async () => {
    const exam = document.getElementById("mExam").value;
    const section = document.getElementById("mSection").value;
    const subject = document.getElementById("mSubject").value;
    const count = Number(document.getElementById("mCount").value) || 10;
    const limitVal = document.getElementById("mTimeLimit").value;

    let limitMin = 0;
    if (limitVal === "auto") {
      const perQ = section === "必須" ? 1 : 2;
      limitMin = count * perQ;
    } else {
      limitMin = Number(limitVal) || 0;
    }

    const labelExam = exam === "all" ? "10年分" : `第${exam}回`;
    const labelSubj = subject === "all" ? (section === "all" ? "全範囲" : `${section}問題`) : subject;
    await startMockByConfig({
      title: `${labelExam} ${labelSubj} 模試`,
      exam,
      section,
      subject,
      count,
      limitMin,
      shuffleOrder: exam === "all",
      isHissuFull: section === "必須" && count >= 90,
    });
  });

  document.getElementById("btnMockPrev").addEventListener("click", () => {
    if (state.mock.index > 0) {
      recordCurrentMockQuestionTime();
      state.mock.index -= 1;
      renderMockQuestion();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  document.getElementById("btnMockNext").addEventListener("click", () => {
    if (state.mock.index < state.mock.questions.length - 1) {
      recordCurrentMockQuestionTime();
      state.mock.index += 1;
      renderMockQuestion();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  });

  document.getElementById("btnJumpUnanswered").addEventListener("click", () => {
    const total = state.mock.questions.length;
    for (let offset = 1; offset <= total; offset++) {
      const idx = (state.mock.index + offset) % total;
      const set = state.mock.answers[idx];
      if (!set || set.size === 0) {
        recordCurrentMockQuestionTime();
        state.mock.index = idx;
        renderMockQuestion();
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
    }
    alert("すべての問題に解答済みです！上の「📝 終了して採点」ボタンで一括採点できます。");
  });

  document.getElementById("btnJumpFlagged").addEventListener("click", () => {
    const total = state.mock.questions.length;
    for (let offset = 1; offset <= total; offset++) {
      const idx = (state.mock.index + offset) % total;
      if (state.mock.flags[idx]) {
        recordCurrentMockQuestionTime();
        state.mock.index = idx;
        renderMockQuestion();
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
    }
    alert("🚩 見直しチェックが付いている問題はありません。");
  });

  document.getElementById("btnMockFlag").addEventListener("click", () => {
    const i = state.mock.index;
    state.mock.flags[i] = !state.mock.flags[i];
    updateMockFlagBtn();
    renderMockPalette();
  });

  document.getElementById("btnMockFont").addEventListener("click", () => {
    state.largeFont = !state.largeFont;
    document.getElementById("mockQuestionCard").classList.toggle("font-large", state.largeFont);
    document.getElementById("questionCard").classList.toggle("font-large", state.largeFont);
    const label = state.largeFont ? "🔤 文字サイズ：大" : "🔤 文字サイズ：標準";
    document.getElementById("btnMockFont").textContent = label;
    document.getElementById("btnToggleFontSize").textContent = label;
  });

  document.getElementById("btnMockPdfToggle").addEventListener("click", () => {
    state.mock.pdfVisible = !state.mock.pdfVisible;
    const imgBox = document.getElementById("mqImages");
    const hasLead = imgBox.querySelectorAll(".js-lead-img").length > 0;
    imgBox.querySelectorAll(".js-body-img").forEach((el) => {
      el.style.display = state.mock.pdfVisible ? "block" : "none";
    });
    imgBox.style.display = state.mock.pdfVisible || hasLead ? "flex" : "none";
    document.getElementById("btnMockPdfToggle").textContent = state.mock.pdfVisible
      ? "📄 試験用紙を隠す"
      : "📄 元の試験用紙を見る";
  });

  document.getElementById("btnFinishMock").addEventListener("click", () => {
    const total = state.mock.questions.length;
    const answered = countMockAnswered();
    if (answered < total) {
      const ok = confirm(`まだ未解答の問題が ${total - answered} 問あります。このまま終了して一括採点しますか？`);
      if (!ok) return;
    }
    finishMockExam(false);
  });

  document.getElementById("btnAbortMock").addEventListener("click", () => {
    if (!confirm("進行中の試験を中断して最初の画面に戻りますか？（途中経過は破棄されます）")) return;
    clearInterval(state.mock.timerHandle);
    state.mock.active = false;
    clearMockDraft();
    document.getElementById("mockRunPanel").style.display = "none";
    document.getElementById("mockResultPanel").style.display = "none";
    document.getElementById("mockSetupPanel").style.display = "block";
    renderMockHistory();
    updateMockReturnBanners();
    refreshMockDraftBanner();
  });

  document.getElementById("btnMockBackToSetup").addEventListener("click", () => {
    state.hasMockResult = false;
    state.relearn.active = false;
    document.getElementById("mockResultPanel").style.display = "none";
    document.getElementById("mockSetupPanel").style.display = "block";
    renderMockHistory();
    updateMockReturnBanners();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  document.getElementById("btnMockBackToCbt")?.addEventListener("click", () => {
    state.hasMockResult = false;
    state.relearn.active = false;
    document.getElementById("mockResultPanel").style.display = "none";
    document.getElementById("mockSetupPanel").style.display = "block";
    switchExamSubMode("cbt");
    refreshCbtQuestionList();
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  document.getElementById("btnMockReviewWrong").addEventListener("click", () => {
    startMockWrongRelearn(state.mock.lastWrongQuestions, 1, state.mock.title, state.mock.isCbt);
  });

  document.getElementById("btnMockRevengeFooter")?.addEventListener("click", () => {
    startMockRevengeTest(state.mock.lastWrongQuestions);
  });

  document.getElementById("btnMockFilterAll")?.addEventListener("click", () => {
    applyMockResultTableFilter("all");
  });
  document.getElementById("btnMockFilterWrong")?.addEventListener("click", () => {
    applyMockResultTableFilter("wrong");
  });
  document.getElementById("btnMockCopyNotebookLm")?.addEventListener("click", async () => {
    await copyMockWrongsForNotebookLm();
  });

  const backToResultFn = () => {
    state.relearn.active = false;
    renderRelearnBar();
    switchView("exam");
    switchExamSubMode("mock");
    document.getElementById("mockSetupPanel").style.display = "none";
    document.getElementById("mockRunPanel").style.display = "none";
    document.getElementById("mockResultPanel").style.display = "block";
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  document.getElementById("btnRelearnBackToResult")?.addEventListener("click", backToResultFn);

  // 戻りバー・途中再開バナーのボタン
  document.getElementById("btnReturnToActiveMock").addEventListener("click", () => {
    switchView("exam");
    switchExamSubMode("mock");
  });

  document.getElementById("btnBackToMockResult").addEventListener("click", backToResultFn);

  document.getElementById("btnResumeMockDraft").addEventListener("click", () => resumeMockFromDraft());
  document.getElementById("btnDiscardMockDraft").addEventListener("click", () => {
    if (!confirm("保存されている途中の試験データを破棄してもよろしいですか？（クラウド保存も消去されます）")) return;
    clearMockDraft(true);
    refreshMockDraftBanner();
  });

  const cloudSaveBtn = document.getElementById("btnCloudSaveMock");
  if (cloudSaveBtn) {
    cloudSaveBtn.addEventListener("click", () => {
      recordCurrentMockQuestionTime();
      saveMockDraft(true);
      const orig = cloudSaveBtn.textContent;
      cloudSaveBtn.textContent = isParentMuted() ? "✅ この端末に保存済" : "✅ クラウド保存済";
      setTimeout(() => (cloudSaveBtn.textContent = orig), 2000);
    });
  }

  // ページ離脱・バックグラウンド移行時の自動保存＆誤操作防止警告（iPhone/iPad/Android/PC対応）
  window.addEventListener("beforeunload", (e) => {
    if (state.mock.active) {
      recordCurrentMockQuestionTime();
      saveMockDraft(true);
      e.preventDefault();
      e.returnValue = "";
    }
  });
  window.addEventListener("pagehide", () => {
    if (state.mock.active) {
      recordCurrentMockQuestionTime();
      saveMockDraft(true);
    }
    pushProgressToCloudNow();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      if (state.mock.active) {
        recordCurrentMockQuestionTime();
        saveMockDraft(true);
      }
      pushProgressToCloudNow();
    }
  });
}

function buildCurrentMockDraftObj() {
  const answersPlain = {};
  Object.entries(state.mock.answers).forEach(([k, set]) => {
    if (set && set.size > 0) answersPlain[k] = [...set];
  });
  const orderMap = {};
  Object.entries(state.mock.shuffledMap).forEach(([k, arr]) => {
    if (Array.isArray(arr)) orderMap[k] = arr.map((c) => c.orig);
  });
  const examsUsed = [...new Set(state.mock.questions.map((q) => q.exam))];
  return {
    v: 1,
    savedAt: Date.now(),
    device: getDeviceLabel(),
    title: state.mock.title,
    isHissuFull: state.mock.isHissuFull,
    isCbt: Boolean(state.mock.isCbt),
    examsUsed,
    qIds: state.mock.questions.map((q) => q.id),
    orderMap,
    answers: answersPlain,
    flags: state.mock.flags,
    qSpentSec: state.mock.qSpentSec,
    index: state.mock.index,
    limitSec: state.mock.limitSec,
    elapsedSec: Math.max(0, Math.floor((Date.now() - state.mock.startMs) / 1000)),
  };
}

function pushMockDraftToCloud(draftJson) {
  if (!PARENT_WEBHOOK_URL || isParentMuted()) return;
  try {
    const body = JSON.stringify({
      event: "mock_draft_save",
      draftJson,
      deviceId: getDeviceLabel(),
    });
    if (navigator.sendBeacon) {
      const blob = new Blob([body], { type: "text/plain;charset=utf-8" });
      navigator.sendBeacon(PARENT_WEBHOOK_URL, blob);
    } else {
      fetch(PARENT_WEBHOOK_URL, {
        method: "POST",
        mode: "no-cors",
        keepalive: true,
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body,
      }).catch(() => {});
    }
  } catch (_) {}
}

function saveMockDraft(immediateCloud = false) {
  if (!state.mock.active || !state.mock.questions.length) return;
  try {
    const draft = buildCurrentMockDraftObj();
    const jsonStr = JSON.stringify(draft);
    localStorage.setItem(MOCK_DRAFT_KEY, jsonStr);
    if (!PARENT_WEBHOOK_URL || isParentMuted()) return;
    if (immediateCloud) {
      clearTimeout(state.cloudDraftSaveTimer);
      pushMockDraftToCloud(jsonStr);
    } else {
      clearTimeout(state.cloudDraftSaveTimer);
      state.cloudDraftSaveTimer = setTimeout(() => {
        if (state.mock.active) {
          pushMockDraftToCloud(JSON.stringify(buildCurrentMockDraftObj()));
        }
      }, 1800);
    }
  } catch (_) {}
}

function loadMockDraft() {
  try {
    const raw = localStorage.getItem(MOCK_DRAFT_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw);
    if (!d || !Array.isArray(d.qIds) || d.qIds.length === 0) return null;
    return d;
  } catch (_) {
    return null;
  }
}

function getBestAvailableMockDraft() {
  const local = loadMockDraft();
  const cloud = state.cloudDraft;
  if (local && cloud) {
    return (cloud.savedAt || 0) > (local.savedAt || 0) ? { draft: cloud, fromCloud: true } : { draft: local, fromCloud: false };
  }
  if (cloud) return { draft: cloud, fromCloud: true };
  if (local) return { draft: local, fromCloud: false };
  return null;
}

async function checkCloudMockDraft(manual = false) {
  const statusEl = document.getElementById("cloudSyncStatusText");
  if (!PARENT_WEBHOOK_URL) {
    state.cloudSyncInitialized = true;
    return;
  }
  if (isParentMuted()) {
    state.cloudSyncInitialized = true;
    if (statusEl && manual) {
      statusEl.textContent = "🔇 この端末は保護者用ミュート中のためクラウド同期をスキップしました。";
    }
    return;
  }
  if (manual && statusEl) {
    statusEl.textContent = "🔄 クラウドと最新データを同期中です...";
  }
  try {
    const sep = PARENT_WEBHOOK_URL.includes("?") ? "&" : "?";
    const resp = await fetch(`${PARENT_WEBHOOK_URL}${sep}mode=sync`);
    const data = await resp.json();
    if (data && data.ok) {
      // 1. 途中試験データの反映
      if (data.mockDraft && Array.isArray(data.mockDraft.qIds) && data.mockDraft.qIds.length > 0) {
        state.cloudDraft = data.mockDraft;
      } else {
        state.cloudDraft = null;
      }
      refreshMockDraftBanner();

      // 2. 全学習成績・今日の学習・ブックマーク・メモ・模試履歴の安全マージ
      let shouldPushBack = false;
      if (data.progress && typeof data.progress === "object") {
        const { merged, localHadNewer } = mergeProgressData(state.progress, data.progress);
        state.progress = merged;
        saveProgress(true);
        shouldPushBack = localHadNewer;
      } else {
        // クラウドがまだ空でローカルに学習記録がある場合はアップロード
        shouldPushBack = Object.keys(state.progress.answers || {}).length > 0;
      }

      state.cloudSyncInitialized = true;
      if (shouldPushBack || manual) {
        pushProgressToCloudNow();
      }

      renderDashboard();
      renderMockHistory();
      updateSidebarStats();
      if (state.filteredQuestions.length > 0 && !state.answeredCurrent && state.examMode === "practice") {
        renderCurrentQuestion();
      }

      if (statusEl) {
        statusEl.textContent = `✅ クラウド同期完了（${nowTimeStr().slice(0, 5)} 更新・スマホ/iPad/PC共通）`;
      }
    } else {
      state.cloudSyncInitialized = true;
    }
  } catch (_) {
    state.cloudSyncInitialized = true;
    if (manual && statusEl) {
      statusEl.textContent = "⚠️ 通信に失敗しました。電波の良い場所で再度お試しください。";
    }
  }
}

function clearMockDraft(syncCloud = true) {
  clearTimeout(state.cloudDraftSaveTimer);
  state.cloudDraft = null;
  try {
    localStorage.removeItem(MOCK_DRAFT_KEY);
  } catch (_) {}
  if (syncCloud && PARENT_WEBHOOK_URL && !isParentMuted()) {
    try {
      fetch(PARENT_WEBHOOK_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ event: "mock_draft_clear", deviceId: getDeviceLabel() }),
      }).catch(() => {});
    } catch (_) {}
  }
}

function refreshMockDraftBanner() {
  const bar = document.getElementById("mockDraftResumeBar");
  if (!bar) return;
  if (state.mock.active) {
    bar.classList.remove("open");
    return;
  }
  const best = getBestAvailableMockDraft();
  if (!best) {
    bar.classList.remove("open");
    return;
  }
  const { draft, fromCloud } = best;
  const ansCount = Object.keys(draft.answers || {}).length;
  const devInfo = draft._cloudDevice || draft.device || "";
  const prefix = fromCloud
    ? `☁ クラウド途中保存（${devInfo || "別端末"}）`
    : "⏱ 途中の実践試験があります";
  document.getElementById("mockDraftResumeText").textContent = `${prefix}：${draft.title}`;
  document.getElementById("mockDraftResumeSub").textContent =
    `解答済 ${ansCount} / ${draft.qIds.length} 問・経過 ${formatMinSec(draft.elapsedSec || 0)}（前回の続きからそのまま再開できます）`;
  bar.classList.add("open");
}

function updateMockReturnBanners() {
  const activeBar = document.getElementById("mockActiveReturnBar");
  if (activeBar) {
    const awayFromRunningMock = state.mock.active && !(state.currentView === "exam" && state.examMode === "mock");
    activeBar.classList.toggle("open", awayFromRunningMock);
    if (awayFromRunningMock) {
      const remTxt =
        state.mock.limitSec > 0
          ? `残り ${formatMinSec(Math.max(0, state.mock.limitSec - state.mock.elapsedSec))}`
          : `経過 ${formatMinSec(state.mock.elapsedSec)}`;
      document.getElementById("mockActiveReturnText").textContent =
        `⏱ 実践試験が進行中：${state.mock.title}（解答済 ${countMockAnswered()}/${state.mock.questions.length}・${remTxt}）`;
    }
  }
  const resBar = document.getElementById("mockResultReturnBar");
  if (resBar) {
    const showRes = !state.mock.active && state.hasMockResult && state.examMode === "practice" && !state.relearn.active;
    resBar.classList.toggle("open", showRes);
  }
  renderRelearnBar();
}

function startMockWrongRelearn(questions, round = 1, sourceTitle = "", isCbt = false) {
  if (!questions || !questions.length) {
    alert("間違えた問題はありません！満点おめでとうございます🎉");
    return;
  }
  state.relearn.active = true;
  state.relearn.round = round;
  state.relearn.sourceTitle = sourceTitle || state.mock.title || "模試";
  state.relearn.isCbt = Boolean(isCbt);
  state.relearn.questions = [...questions];
  state.relearn.clearedIds = new Set();
  state.relearn.stillWrongIds = new Set();
  state.fromCbtPractice = false;

  state.filteredQuestions = [...questions];
  state.currentIndex = 0;
  document.getElementById("examMatchCount").textContent = `🔥 間違い学び直し（第${round}周目・全${questions.length}問）`;
  switchExamSubMode("practice");
  renderRelearnBar();
  renderCurrentQuestion();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

async function startMockRevengeTest(questions) {
  if (!questions || !questions.length) {
    alert("間違えた問題はありません！満点おめでとうございます🎉");
    return;
  }
  state.relearn.active = false;
  const list = [...questions];
  const limitMin = Math.max(5, Math.ceil(list.length * 1.2));
  const baseTitle = state.mock.isCbt ? "💻 CBTリベンジ模試" : "🔁 リベンジ模試";
  await startMockByConfig({
    title: `${baseTitle}（間違い${list.length}問解き直し）`,
    exam: "all",
    section: "all",
    subject: "all",
    count: list.length,
    limitMin,
    shuffleOrder: false,
    isHissuFull: false,
    isCbt: Boolean(state.mock.isCbt),
    customQuestions: list,
  });
}

function renderRelearnBar() {
  const bar = document.getElementById("relearnBar");
  if (!bar) return;
  if (!state.relearn.active || state.examMode !== "practice") {
    bar.style.display = "none";
    return;
  }
  bar.style.display = "block";
  const total = state.relearn.questions.length;
  const cleared = state.relearn.clearedIds.size;
  const stillWrong = state.relearn.stillWrongIds.size;
  const remaining = Math.max(0, total - cleared - stillWrong);

  const titleEl = document.getElementById("relearnBarTitle");
  if (titleEl) {
    titleEl.textContent = `🔥 間違いまとめて学び直し（第${state.relearn.round}周目・全${total}問）`;
  }
  const statsEl = document.getElementById("relearnStatsRow");
  if (statsEl) {
    statsEl.innerHTML = `
      <span class="relearn-pill ok">✅ クリア ${cleared} / ${total}問</span>
      <span class="relearn-pill ng">❌ まだ間違い ${stillWrong}問</span>
      <span class="relearn-pill">📝 未回答 ${remaining}問</span>
    `;
  }

  const doneBox = document.getElementById("relearnRoundDoneBox");
  if (!doneBox) return;
  if (total > 0 && remaining === 0) {
    doneBox.style.display = "block";
    if (stillWrong === 0) {
      doneBox.className = "relearn-round-done";
      doneBox.innerHTML = `
        <div style="font-size:15px; font-weight:900; margin-bottom:6px;">🎉 完璧！間違えた ${total} 問をすべてクリアしました！！</div>
        <div style="font-size:12.5px; margin-bottom:10px;">この勢いで忘れないうちに記憶を定着させましょう。</div>
        <div style="display:flex; flex-wrap:wrap; gap:8px;">
          <button type="button" class="btn btn-primary btn-sm" id="btnRelearnDoneToResult">← 採点結果に戻る</button>
          <button type="button" class="btn btn-accent btn-sm" id="btnRelearnDoneRevengeAll">⏱ この${total}問でリベンジ模試を受ける</button>
        </div>
      `;
      document.getElementById("btnRelearnDoneToResult")?.addEventListener("click", () => {
        document.getElementById("btnRelearnBackToResult")?.click();
      });
      document.getElementById("btnRelearnDoneRevengeAll")?.addEventListener("click", () => {
        startMockRevengeTest(state.relearn.questions);
      });
    } else {
      const nextWrongQs = state.relearn.questions.filter((q) => state.relearn.stillWrongIds.has(q.id));
      doneBox.className = "relearn-round-done has-more";
      doneBox.innerHTML = `
        <div style="font-size:15px; font-weight:900; margin-bottom:6px;">💪 第${state.relearn.round}周目終了！（${cleared}問クリア ／ まだ間違い ${stillWrong}問）</div>
        <div style="font-size:12.5px; margin-bottom:10px;">まだ間違えた ${stillWrong} 問だけをもう1周して、全問クリアを目指しましょう！</div>
        <div style="display:flex; flex-wrap:wrap; gap:8px;">
          <button type="button" class="btn btn-primary btn-sm" id="btnRelearnNextRound">🔁 残りの${stillWrong}問だけ第${state.relearn.round + 1}周目を始める</button>
          <button type="button" class="btn btn-accent btn-sm" id="btnRelearnNextRevenge">⏱ 残りの${stillWrong}問でリベンジ模試</button>
        </div>
      `;
      document.getElementById("btnRelearnNextRound")?.addEventListener("click", () => {
        startMockWrongRelearn(nextWrongQs, state.relearn.round + 1, state.relearn.sourceTitle, state.relearn.isCbt);
      });
      document.getElementById("btnRelearnNextRevenge")?.addEventListener("click", () => {
        startMockRevengeTest(nextWrongQs);
      });
    }
  } else {
    doneBox.style.display = "none";
  }
}

function applyMockResultTableFilter(mode) {
  state.mock.resultFilter = mode === "wrong" ? "wrong" : "all";
  const btnAll = document.getElementById("btnMockFilterAll");
  const btnWrong = document.getElementById("btnMockFilterWrong");
  if (btnAll) btnAll.className = state.mock.resultFilter === "all" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
  if (btnWrong) btnWrong.className = state.mock.resultFilter === "wrong" ? "btn btn-primary btn-sm" : "btn btn-secondary btn-sm";
  document.querySelectorAll("#mockResultTable tbody tr").forEach((tr) => {
    if (state.mock.resultFilter === "wrong") {
      tr.style.display = tr.dataset.result === "ng" ? "" : "none";
    } else {
      tr.style.display = "";
    }
  });
}

async function copyMockWrongsForNotebookLm() {
  const wrongQs = state.mock.lastWrongQuestions || [];
  if (!wrongQs.length) {
    alert("間違えた問題はありません！全問正解おめでとうございます🎉");
    return;
  }
  const wrongIdSet = new Set(wrongQs.map((q) => q.id));
  const lines = [
    `# 薬剤師国家試験・CBT 誤答まとめ（${state.mock.title || "模試"}）`,
    `作成日：${todayKey()} ／ 間違い・未解答：${wrongQs.length}問（全${state.mock.questions.length}問中）`,
    "",
    "【NotebookLM・AIへの活用プロンプト】",
    "以下は私が模試で間違えた・未解答だった薬剤師国家試験の過去問一覧です。",
    "それぞれの問題について、①公式正答が正しい理由、②私が選んだ誤答が間違いの理由、③他の選択肢のポイント、④覚えやすいゴロ・ひっかけ注意点をわかりやすくまとめてください。",
    "",
    "---",
  ];

  let seq = 0;
  state.mock.questions.forEach((q, idx) => {
    if (!wrongIdSet.has(q.id)) return;
    seq += 1;
    const chosenSet = state.mock.answers[idx] || new Set();
    const chosen = [...chosenSet].sort((a, b) => a - b);
    const official = [...(q.answers || [])].sort((a, b) => a - b);
    const chosenStr = chosen.length ? chosen.join("・") : "未解答";
    const officialStr = official.length ? official.join("・") : "採点除外";
    const bodyText = (q.text || q.snippet || "(画像問題)").trim();
    const savedExplain = state.progress.aiExplains?.[q.id]?.text || "";
    const savedMemo = state.progress.memos?.[q.id] || "";

    lines.push("");
    lines.push(`## ${seq}. 第${q.exam}回 問${q.q_no}（${q.section} ／ ${q.subject}）`);
    lines.push(`- 自分の解答：${chosenStr} ／ 公式正答：${officialStr}`);
    lines.push("");
    lines.push(bodyText);
    if (savedExplain) {
      lines.push("");
      lines.push("### 保存済みAI解説");
      lines.push(savedExplain.trim());
    }
    if (savedMemo) {
      lines.push("");
      lines.push("### 自分用メモ");
      lines.push(savedMemo.trim());
    }
    lines.push("");
    lines.push("---");
  });

  const payload = lines.join("\n");
  const btn = document.getElementById("btnMockCopyNotebookLm");
  try {
    await navigator.clipboard.writeText(payload);
    if (btn) {
      const orig = btn.textContent;
      btn.textContent = `✅ ${wrongQs.length}問分コピー済！（NotebookLMに貼付OK）`;
      setTimeout(() => (btn.textContent = orig), 3500);
    }
  } catch (_) {
    prompt("以下をコピーしてNotebookLMに貼り付けてください：", payload);
  }
}

async function resumeMockFromDraft() {
  const best = getBestAvailableMockDraft();
  if (!best) {
    refreshMockDraftBanner();
    return;
  }
  const draft = best.draft;
  const exams = Array.isArray(draft.examsUsed) && draft.examsUsed.length ? draft.examsUsed : ALL_EXAM_NUMS;
  await Promise.all(exams.map((n) => loadExamData(Number(n))));

  const qMap = {};
  exams.forEach((n) => {
    (state.examCache[Number(n)] || []).forEach((q) => {
      qMap[q.id] = q;
    });
  });

  const restoredQuestions = draft.qIds.map((id) => qMap[id]).filter(Boolean);
  if (!restoredQuestions.length) {
    alert("問題の復元に失敗したため途中データを破棄しました。");
    clearMockDraft();
    refreshMockDraftBanner();
    return;
  }

  // シャッフル順を完全復元
  const shuffledMap = {};
  restoredQuestions.forEach((q, idx) => {
    if (q.can_shuffle && q.choices && q.choices.length > 0) {
      const savedOrder = draft.orderMap && draft.orderMap[idx];
      if (Array.isArray(savedOrder) && savedOrder.length === q.choices.length) {
        const byOrig = {};
        q.choices.forEach((c) => (byOrig[c.orig] = c));
        const ordered = savedOrder.map((o) => byOrig[o]).filter(Boolean);
        shuffledMap[idx] = ordered.length === q.choices.length ? ordered : q.choices.map((c) => ({ ...c }));
      } else {
        shuffledMap[idx] = q.choices.map((c) => ({ ...c }));
      }
    }
  });

  const restoredAnswers = {};
  Object.entries(draft.answers || {}).forEach(([k, arr]) => {
    if (Array.isArray(arr) && arr.length > 0) restoredAnswers[Number(k)] = new Set(arr);
  });

  clearInterval(state.mock.timerHandle);
  state.hasMockResult = false;
  state.mock.active = true;
  state.mock.title = draft.title;
  state.mock.isHissuFull = Boolean(draft.isHissuFull);
  state.mock.isCbt = Boolean(draft.isCbt);
  state.mock.questions = restoredQuestions;
  state.mock.shuffledMap = shuffledMap;
  state.mock.answers = restoredAnswers;
  state.mock.flags = draft.flags || {};
  state.mock.qSpentSec = draft.qSpentSec || {};
  state.mock.index = Math.min(draft.index || 0, restoredQuestions.length - 1);
  state.mock.limitSec = draft.limitSec || 0;
  state.mock.elapsedSec = draft.elapsedSec || 0;
  // 中断時点の経過時間からシームレスに再開（離れていた間の時間は消費しない！）
  state.mock.startMs = Date.now() - state.mock.elapsedSec * 1000;
  state.mock.qEnterMs = Date.now();

  switchView("exam");
  switchExamSubMode("mock");
  document.getElementById("mockTitleLabel").textContent = state.mock.title;
  document.getElementById("mockSetupPanel").style.display = "none";
  document.getElementById("mockHistoryCard").style.display = "none";
  document.getElementById("mockResultPanel").style.display = "none";
  document.getElementById("mockRunPanel").style.display = "block";
  document.getElementById("mockQuestionCard").classList.toggle("font-large", state.largeFont);

  refreshMockDraftBanner();
  updateMockReturnBanners();
  startMockTimerLoop();
  renderMockQuestion();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function startMockTimerLoop() {
  clearInterval(state.mock.timerHandle);
  updateMockClock();
  let tick = 0;
  state.mock.timerHandle = setInterval(() => {
    state.mock.elapsedSec = Math.floor((Date.now() - state.mock.startMs) / 1000);
    updateMockClock();
    updateMockReturnBanners();
    tick += 1;
    if (tick % 5 === 0) saveMockDraft();
    if (state.mock.limitSec > 0 && state.mock.elapsedSec >= state.mock.limitSec) {
      clearInterval(state.mock.timerHandle);
      alert("⏰ 制限時間になりました！自動で一括採点を行います。");
      finishMockExam(true);
    }
  }, 1000);
}

function recordCurrentMockQuestionTime() {
  if (!state.mock.active || !state.mock.qEnterMs) return;
  const i = state.mock.index;
  const delta = Math.max(0, Math.round((Date.now() - state.mock.qEnterMs) / 1000));
  state.mock.qSpentSec[i] = (state.mock.qSpentSec[i] || 0) + delta;
  state.mock.qEnterMs = Date.now();
}

function switchExamSubMode(mode) {
  state.examMode = mode;
  document.getElementById("tabPracticeMode")?.classList.toggle("active", mode === "practice");
  document.getElementById("tabMockMode")?.classList.toggle("active", mode === "mock");
  document.getElementById("tabCbtMode")?.classList.toggle("active", mode === "cbt");
  const pEl = document.getElementById("practiceContainer");
  const mEl = document.getElementById("mockContainer");
  const cEl = document.getElementById("cbtContainer");
  if (pEl) pEl.style.display = mode === "practice" ? "block" : "none";
  if (mEl) mEl.style.display = mode === "mock" ? "block" : "none";
  if (cEl) cEl.style.display = mode === "cbt" ? "block" : "none";
  const cbtBar = document.getElementById("cbtReturnBar");
  if (cbtBar) cbtBar.classList.toggle("open", mode === "practice" && state.fromCbtPractice);
  updateMockReturnBanners();
  refreshMockDraftBanner();
}

function renderMockHistory() {
  const card = document.getElementById("mockHistoryCard");
  const list = state.progress.mockHistory || [];
  if (!card) return;
  if (list.length === 0 || state.mock.active) {
    card.style.display = "none";
    return;
  }
  card.style.display = "block";
  const tbody = document.querySelector("#mockHistoryTable tbody");
  tbody.innerHTML = list
    .slice(0, 12)
    .map(
      (h) => `<tr>
        <td>${escapeHtml(h.ts)}</td>
        <td><strong>${escapeHtml(h.title)}</strong></td>
        <td>${h.correct} / ${h.total}</td>
        <td><strong>${h.pct}%</strong></td>
        <td>${formatMinSec(h.elapsedSec)}</td>
        <td>${h.pass ? `<span style="color:#059669;font-weight:800;">合格圏</span>` : `<span style="color:#dc2626;font-weight:700;">要復習</span>`}</td>
      </tr>`
    )
    .join("");
}

/**
 * 10秒前カウントダウンを実行しつつ裏側で問題データを準備し、0で本番スタート
 */
async function startMockByConfig({
  title,
  exam,
  section,
  subject,
  startQ = 1,
  endQ = 345,
  count,
  limitMin,
  shuffleOrder,
  isHissuFull = false,
  kinkiOnly = false,
  isCbt = false,
  customQuestions = null,
}) {
  const overlay = document.getElementById("countdownOverlay");
  const titleEl = document.getElementById("cdExamTitle");
  const subEl = document.getElementById("cdSubText");
  const numEl = document.getElementById("cdNumber");
  const cancelBtn = document.getElementById("btnCdCancel");
  const skipBtn = document.getElementById("btnCdSkip");

  titleEl.textContent = `${title}${limitMin > 0 ? `（制限時間 ${limitMin}分）` : ""}`;
  subEl.textContent = "深呼吸して準備してください… 試験開始まで";
  numEl.textContent = "10";
  numEl.style.color = "#ffffff";
  overlay.classList.add("open");

  // カウントダウン中に裏側で試験データを読み込み
  const dataPromise = (async () => {
    if (Array.isArray(customQuestions)) {
      return customQuestions.slice(0, Math.min(count || customQuestions.length, customQuestions.length));
    }
    if (kinkiOnly) await loadStudyPack();
    let pool = [];
    if (exam === "all") {
      await loadAllExams();
      pool = ALL_EXAM_NUMS.flatMap((n) => state.examCache[n] || []);
    } else {
      pool = await loadExamData(Number(exam));
    }
    let filtered = pool.filter((q) => {
      if (kinkiOnly && !isKinkiPastQuestion(q.id)) return false;
      if (isCbt && (q.select_count !== 1 || q.multi_mode === "none")) return false;
      if (q.q_no < startQ || q.q_no > endQ) return false;
      if (section !== "all" && q.section !== section) return false;
      if (subject !== "all" && q.subject !== subject) return false;
      // 通し・ブロック本番模試以外では採点除外を省く
      if (shuffleOrder && q.multi_mode === "none") return false;
      return true;
    });
    if (shuffleOrder) {
      filtered = shufflePreservingLeadGroups(filtered);
      return slicePreservingLeadGroups(filtered, Math.min(count, filtered.length));
    }
    return filtered.slice(0, Math.min(count, filtered.length));
  })();

  let cancelled = false;
  let skipped = false;
  clearInterval(state.mock.cdTimerHandle);

  const countdownDone = new Promise((resolve) => {
    let rem = 10;
    const cleanup = () => {
      clearInterval(state.mock.cdTimerHandle);
      cancelBtn.onclick = null;
      skipBtn.onclick = null;
    };

    cancelBtn.onclick = () => {
      cancelled = true;
      cleanup();
      overlay.classList.remove("open");
      resolve();
    };

    skipBtn.onclick = () => {
      skipped = true;
      cleanup();
      resolve();
    };

    state.mock.cdTimerHandle = setInterval(() => {
      rem -= 1;
      if (rem > 0) {
        numEl.textContent = String(rem);
        if (rem <= 3) {
          numEl.style.color = "#fbbf24";
          subEl.textContent = "まもなく開始します！";
        }
      } else {
        numEl.textContent = "開始！";
        numEl.style.color = "#34d399";
        subEl.textContent = "がんばってください！";
        cleanup();
        setTimeout(() => resolve(), 450);
      }
    }, 1000);
  });

  const [selected] = await Promise.all([dataPromise, countdownDone]);
  overlay.classList.remove("open");
  if (cancelled) return;

  if (!selected || selected.length === 0) {
    alert("選択した条件に合う問題がありません。条件を変えてお試しください。");
    return;
  }

  // 各問題のシャッフル順を試験開始時に固定
  const shuffledMap = {};
  selected.forEach((q, idx) => {
    if (q.can_shuffle && q.choices && q.choices.length > 0) {
      const list = q.choices.map((c) => ({ ...c }));
      if (state.shuffleChoices) shuffleArray(list);
      shuffledMap[idx] = list;
    }
  });

  clearInterval(state.mock.timerHandle);
  state.hasMockResult = false;
  state.mock.active = true;
  state.mock.title = `${title}（全${selected.length}問）`;
  state.mock.isHissuFull = isHissuFull;
  state.mock.isCbt = Boolean(isCbt);
  state.mock.questions = selected;
  state.mock.shuffledMap = shuffledMap;
  state.mock.answers = {};
  state.mock.flags = {};
  state.mock.qSpentSec = {};
  state.mock.index = 0;
  state.mock.startMs = Date.now();
  state.mock.qEnterMs = Date.now();
  state.mock.limitSec = limitMin > 0 ? limitMin * 60 : 0;
  state.mock.elapsedSec = 0;

  switchExamSubMode("mock");
  document.getElementById("mockTitleLabel").textContent = state.mock.title;
  document.getElementById("mockSetupPanel").style.display = "none";
  document.getElementById("mockHistoryCard").style.display = "none";
  document.getElementById("mockResultPanel").style.display = "none";
  document.getElementById("mockRunPanel").style.display = "block";
  document.getElementById("mockQuestionCard").classList.toggle("font-large", state.largeFont);

  saveMockDraft();
  refreshMockDraftBanner();
  updateMockReturnBanners();
  startMockTimerLoop();

  recordActivity("mock_start", `${selected.length}問${skipped ? "(即開始)" : ""}`, state.mock.title, null);
  renderMockQuestion();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function formatMinSec(sec) {
  const s = Math.max(0, sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function updateMockClock() {
  const el = document.getElementById("mockClockLabel");
  const hud = document.querySelector(".mock-hud");
  if (!el) return;
  const elapsedStr = formatMinSec(state.mock.elapsedSec);
  const answered = countMockAnswered();
  const total = state.mock.questions.length;
  const remainingQ = Math.max(1, total - answered);

  if (state.mock.limitSec > 0) {
    const rem = Math.max(0, state.mock.limitSec - state.mock.elapsedSec);
    const perRemSec = Math.floor(rem / remainingQ);
    el.textContent = `経過 ${elapsedStr} ／ 残り ${formatMinSec(rem)}（残1問あたり約${perRemSec}秒）`;
    if (hud) {
      if (rem <= 180) hud.style.background = "linear-gradient(90deg, #991b1b 0%, #dc2626 100%)";
      else if (rem <= 600) hud.style.background = "linear-gradient(90deg, #b45309 0%, #d97706 100%)";
      else hud.style.background = "linear-gradient(90deg, #0f4c48 0%, #0f766e 100%)";
    }
  } else {
    el.textContent = `経過時間 ${elapsedStr}`;
    if (hud) hud.style.background = "linear-gradient(90deg, #0f4c48 0%, #0f766e 100%)";
  }
  document.getElementById("mockAnsweredPill").textContent = `解答済 ${answered} / ${total}`;
}

function countMockAnswered() {
  return Object.values(state.mock.answers).filter((set) => set && set.size > 0).length;
}

function updateMockFlagBtn() {
  const active = Boolean(state.mock.flags[state.mock.index]);
  const btn = document.getElementById("btnMockFlag");
  btn.classList.toggle("active", active);
  btn.textContent = active ? "🚩 見直しチェック済" : "🚩 見直しチェック";
}

function renderMockQuestion() {
  state.mock.qEnterMs = Date.now();
  const i = state.mock.index;
  const q = state.mock.questions[i];
  if (!q) return;

  document.getElementById("mqBadges").innerHTML = `
    <span class="badge badge-exam">問題 ${i + 1} / ${state.mock.questions.length}</span>
    <span class="badge badge-sec">第${q.exam}回 問${q.q_no}（${q.section}）</span>
    <span class="badge badge-subj">${q.subject}</span>
    ${buildLeadBadgeHtml(q)}
    ${q.select_count > 1 ? `<span class="badge badge-multi">${q.select_count}つ選択</span>` : ""}
  `;
  updateMockFlagBtn();

  const list = state.mock.shuffledMap[i];
  const leadImgs = (q.images || []).filter((src) => src.includes("lead_"));
  const bodyImgs = (q.images || []).filter((src) => !src.includes("lead_"));
  const hasNonLeadFigure = Boolean(q.show_img_alongside && !q.has_lead);
  const useTextMode = Boolean(list && q.stem && !hasNonLeadFigure);
  const stemBox = document.getElementById("mqStemBox");
  const imgBox = document.getElementById("mqImages");
  const pdfBtn = document.getElementById("btnMockPdfToggle");

  imgBox.innerHTML = "";
  const appendMockImg = (src, isLead, extraClass = "") => {
    const wrap = document.createElement("div");
    wrap.className = `q-img-wrap ${extraClass}`.trim();
    if (isLead) {
      const tag = document.createElement("div");
      tag.className = "lead-tag";
      tag.textContent = "📌 共通の症例・処方箋・リード文（タップで拡大）";
      wrap.appendChild(tag);
    }
    const img = document.createElement("img");
    img.src = `./${src}`;
    img.alt = `第${q.exam}回 問${q.q_no}`;
    img.loading = "eager";
    img.addEventListener("click", () => {
      document.getElementById("zoomImgTarget").src = img.src;
      document.getElementById("zoomModal").classList.add("open");
    });
    wrap.appendChild(img);
    imgBox.appendChild(wrap);
  };

  if (useTextMode) {
    leadImgs.forEach((src) => appendMockImg(src, true, "js-lead-img"));
    bodyImgs.forEach((src) => appendMockImg(src, false, "js-body-img"));
    stemBox.style.display = "block";
    stemBox.textContent = q.stem;
    state.mock.pdfVisible = false;
    imgBox.querySelectorAll(".js-body-img").forEach((el) => (el.style.display = "none"));
    imgBox.style.display = leadImgs.length > 0 ? "flex" : "none";
    pdfBtn.style.display = "inline-flex";
    pdfBtn.textContent = "📄 元の試験用紙を見る";
  } else {
    (q.images || []).forEach((src) => appendMockImg(src, src.includes("lead_")));
    stemBox.style.display = "none";
    state.mock.pdfVisible = true;
    imgBox.style.display = "flex";
    pdfBtn.style.display = "none";
  }

  document.getElementById("mqSelectHint").textContent =
    q.multi_mode === "none"
      ? "※この問題は公式発表により採点除外（解なし）対象です。そのまま次へ進んでください。"
      : q.select_count > 1
      ? `選択肢から ${q.select_count}つ 選んで次へ進んでください（採点は終了後にまとめて行います）`
      : "選択肢から 1つ 選んで次へ進んでください（採点は終了後にまとめて行います）";

  const chosenSet = state.mock.answers[i] || new Set();
  const choicesEl = document.getElementById("mqChoices");
  choicesEl.innerHTML = "";

  if (useTextMode) {
    choicesEl.className = "choices-cards";
    list.forEach((item, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `choice-card-btn ${chosenSet.has(item.orig) ? "selected" : ""}`;
      btn.dataset.choice = String(item.orig);
      const lbl = state.shuffleChoices ? String(idx + 1) : String(item.orig);
      btn.innerHTML = `<span class="choice-label-badge">${lbl}</span><span>${escapeHtml(item.text)}</span>`;
      btn.addEventListener("click", () => toggleMockChoice(i, item.orig, q.select_count));
      choicesEl.appendChild(btn);
    });
  } else {
    choicesEl.className = "choices-bar";
    const numChoices = Number(q.max_choice) || 5;
    for (let c = 1; c <= numChoices; c++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `choice-btn ${chosenSet.has(c) ? "selected" : ""}`;
      btn.textContent = String(c);
      btn.dataset.choice = String(c);
      btn.addEventListener("click", () => toggleMockChoice(i, c, q.select_count));
      choicesEl.appendChild(btn);
    }
  }

  document.getElementById("mqPagerInfo").textContent = `${i + 1} / ${state.mock.questions.length}`;
  document.getElementById("btnMockPrev").disabled = i === 0;
  document.getElementById("btnMockNext").textContent =
    i === state.mock.questions.length - 1 ? "最終問題です（上の終了ボタンで採点）" : "次の問題 →";
  document.getElementById("btnMockNext").disabled = i === state.mock.questions.length - 1;

  renderMockPalette();
  updateMockClock();
  saveMockDraft();
}

function toggleMockChoice(idx, choiceNum, maxSelect) {
  if (!state.mock.answers[idx]) state.mock.answers[idx] = new Set();
  const set = state.mock.answers[idx];
  if (maxSelect === 1) {
    set.clear();
    set.add(choiceNum);
  } else {
    if (set.has(choiceNum)) set.delete(choiceNum);
    else {
      if (set.size >= maxSelect) {
        const first = set.values().next().value;
        set.delete(first);
      }
      set.add(choiceNum);
    }
  }
  document.querySelectorAll("#mqChoices button[data-choice]").forEach((btn) => {
    const c = Number(btn.dataset.choice);
    btn.classList.toggle("selected", set.has(c));
  });
  renderMockPalette();
  updateMockClock();
  saveMockDraft();
}

function renderMockPalette() {
  const pal = document.getElementById("mockPalette");
  pal.innerHTML = "";
  state.mock.questions.forEach((_, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "palette-num";
    if (idx === state.mock.index) btn.classList.add("current");
    if (state.mock.flags[idx]) btn.classList.add("flagged");
    else if (state.mock.answers[idx] && state.mock.answers[idx].size > 0) btn.classList.add("answered");
    btn.textContent = String(idx + 1);
    btn.addEventListener("click", () => {
      recordCurrentMockQuestionTime();
      state.mock.index = idx;
      renderMockQuestion();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
    pal.appendChild(btn);
  });
}

function finishMockExam(timeUp) {
  recordCurrentMockQuestionTime();
  clearInterval(state.mock.timerHandle);
  state.mock.active = false;
  state.hasMockResult = true;
  clearMockDraft();
  refreshMockDraftBanner();
  updateMockReturnBanners();
  const elapsedSec = Math.max(1, Math.floor((Date.now() - state.mock.startMs) / 1000));
  let validTotal = 0;
  let correctCount = 0;
  let kinkiTotal = 0;
  let kinkiWrong = 0;
  const bySubj = {};
  const wrongList = [];
  const rowsHtml = [];

  state.mock.questions.forEach((q, idx) => {
    const chosen = [...(state.mock.answers[idx] || new Set())].sort((a, b) => a - b);
    const official = [...(q.answers || [])].sort((a, b) => a - b);
    const spent = state.mock.qSpentSec[idx] || 0;
    const isKinkiQ = isKinkiPastQuestion(q.id);
    const kinkiTag = isKinkiQ
      ? ` <span class="badge badge-kinki" style="font-size:10px; padding:1px 6px;">🚨 禁忌</span>`
      : "";
    const spentHtml =
      spent >= 120
        ? `<span style="color:#d97706;font-weight:700;">${spent}秒</span>`
        : `${spent}秒`;

    if (q.multi_mode === "none") {
      rowsHtml.push(`
        <tr>
          <td>${idx + 1}</td>
          <td><strong>第${q.exam}回 問${q.q_no}</strong>${kinkiTag}</td>
          <td>${escapeHtml(q.subject)}</td>
          <td><span style="color:#0369a1; font-weight:700;">採点除外</span></td>
          <td>${spentHtml}</td>
          <td>解なし</td>
          <td><button type="button" class="btn btn-secondary btn-sm js-mock-open-q" data-idx="${idx}">確認</button></td>
        </tr>
      `);
      return;
    }

    validTotal += 1;
    let isCorrect = false;
    if (chosen.length > 0) {
      if (q.multi_mode === "any") isCorrect = chosen.every((c) => official.includes(c));
      else isCorrect = chosen.length === official.length && chosen.every((c, k) => c === official[k]);
    }

    if (isKinkiQ) {
      kinkiTotal += 1;
      if (!isCorrect) kinkiWrong += 1;
    }

    if (isCorrect) correctCount += 1;
    else wrongList.push(q);

    if (!bySubj[q.subject]) bySubj[q.subject] = { total: 0, correct: 0 };
    bySubj[q.subject].total += 1;
    if (isCorrect) bySubj[q.subject].correct += 1;

    state.progress.answers[q.id] = {
      correct: isCorrect,
      chosen,
      subject: q.subject,
      ts: Date.now(),
    };

    const statusBadge =
      chosen.length === 0
        ? `<span style="color:#64748b; font-weight:700;">未解答</span>`
        : isCorrect
        ? `<span style="color:#059669; font-weight:800;">⭕ 正解</span>`
        : `<span style="color:#dc2626; font-weight:800;">❌ 不正解</span>`;

    rowsHtml.push(`
      <tr data-result="${isCorrect ? "ok" : "ng"}" class="${isKinkiQ && !isCorrect ? "kinki-row-ng" : ""}">
        <td>${idx + 1}</td>
        <td><strong>第${q.exam}回 問${q.q_no}</strong>${kinkiTag}</td>
        <td>${escapeHtml(q.subject)}</td>
        <td>${statusBadge}</td>
        <td>${spentHtml}</td>
        <td>${official.join("・")}</td>
        <td><button type="button" class="btn btn-secondary btn-sm js-mock-open-q" data-idx="${idx}">復習・解説</button></td>
      </tr>
    `);
  });

  const denom = Math.max(1, validTotal);
  state.mock.lastWrongQuestions = wrongList;
  const pct = Math.round((correctCount / denom) * 100);
  const avgSec = Math.round(elapsedSec / denom);
  const isCbt = Boolean(state.mock.isCbt);
  const passLine = isCbt ? 60 : state.mock.title.includes("必須") ? 70 : 65;

  // 必須フル模試の場合は本番の足切りルール（各科目30%以上）も判定！
  const cutoffFails = [];
  if (state.mock.isHissuFull && !isCbt) {
    Object.entries(bySubj).forEach(([sub, d]) => {
      if (d.total > 0 && (d.correct / d.total) * 100 < 30) {
        cutoffFails.push(`${sub}(${Math.round((d.correct / d.total) * 100)}%)`);
      }
    });
  }
  // 本番の禁忌肢基準（2問以下で合格・3問以上で無条件不合格＝禁忌落ち）を参考判定！（CBTは足切り・禁忌落ちなし）
  const kinkiFailed = !isCbt && kinkiWrong >= 3;
  const isPass = pct >= passLine && cutoffFails.length === 0 && !kinkiFailed;

  // ローカル模試履歴に保存
  if (!state.progress.mockHistory) state.progress.mockHistory = [];
  state.progress.mockHistory.unshift({
    ts: `${todayKey().slice(5)} ${nowTimeStr().slice(0, 5)}`,
    title: state.mock.title,
    correct: correctCount,
    total: denom,
    pct,
    elapsedSec,
    pass: isPass,
  });
  if (state.progress.mockHistory.length > 30) state.progress.mockHistory.length = 30;

  // 日別カウント＆お父さんの裏見守りレポートに模試結果を送信
  const dKey = todayKey();
  if (!state.progress.daily[dKey]) {
    state.progress.daily[dKey] = { count: 0, correct: 0, minutes: 1, lastActive: nowTimeStr() };
  }
  state.progress.daily[dKey].count += denom;
  state.progress.daily[dKey].correct += correctCount;
  state.progress.daily[dKey].minutes = Math.max(
    state.progress.daily[dKey].minutes || 0,
    Math.max(1, Math.ceil(elapsedSec / 60))
  );
  recordActivity(
    "mock_finish",
    `${correctCount}/${denom} (${pct}%) ${formatMinSec(elapsedSec)}`,
    state.mock.title,
    isPass
  );

  // 結果画面描画
  const cutoffMsg =
    cutoffFails.length > 0
      ? `<div style="margin-top:6px; font-size:13px; color:#b91c1c; font-weight:800;">⚠️ 必須足切り注意（30%未満の科目）：${escapeHtml(cutoffFails.join("・"))}</div>`
      : state.mock.isHissuFull
      ? `<div style="margin-top:4px; font-size:12px; color:#065f46; font-weight:700;">✅ 必須科目の足切り基準（全科目30%以上）クリア！</div>`
      : "";

  let kinkiMsg = "";
  if (kinkiTotal > 0) {
    if (kinkiFailed) {
      kinkiMsg = `<div class="kinki-alert-note" style="text-align:left;">💀 禁忌・要注意ミス：<strong>${kinkiWrong}問 / 全${kinkiTotal}問</strong>（本番基準「2問以下」超過 → 禁忌落ちリスク！）<br><span style="font-size:11.5px; font-weight:600;">※厚労省は公式の禁忌肢自体は非公開のため、本アプリ収録の「禁忌・重大安全」関連過去問（全46問）の誤答数で参考判定しています。下の表で 🚨禁忌 マークの問題を必ず復習しましょう！</span></div>`;
    } else if (kinkiWrong > 0) {
      kinkiMsg = `<div style="margin-top:8px; padding:8px 12px; border-radius:10px; background:#fffbeb; border:1px solid #f59e0b; color:#92400e; font-size:12.5px; font-weight:800;">⚠️ 禁忌・要注意チェック（参考）：ミス ${kinkiWrong}問 / 全${kinkiTotal}問（本番基準「2問以下」範囲内ですが要復習！）<br><span style="font-size:11px; font-weight:600;">※公式の禁忌肢は非公開のため、禁忌・重大安全関連の過去問で参考判定しています。</span></div>`;
    } else {
      kinkiMsg = `<div style="margin-top:6px; font-size:12.5px; color:#065f46; font-weight:800;">🛡️ 禁忌・要注意チェック（参考）：0ミス / 全${kinkiTotal}問（本番基準「2問以下」安全クリア！）</div>`;
    }
  } else {
    kinkiMsg = `<div style="margin-top:6px; font-size:11.5px; color:var(--text-sub);">ℹ️ この出題範囲には「🚨禁忌・要注意」タグ付き過去問は含まれていませんでした（公式の禁忌肢は厚労省非公開）</div>`;
  }

  let cbtBorderMsg = "";
  if (isCbt) {
    const univNote =
      pct >= 70
        ? "🏆 大学独自ボーダー目安（70%以上）も余裕でクリア！"
        : pct >= 65
        ? "✅ 多くの大学の独自ボーダー（65%以上）もクリア圏内！"
        : pct >= 60
        ? "⚠️ 全国統一基準（60%）は合格！ただし大学独自ボーダー（65〜70%）に向けてもう一歩伸ばしましょう！"
        : "💪 まずは全国統一合格基準「60%以上」を目指して間違えた問題を復習しましょう！";
    cbtBorderMsg = `<div style="margin-top:6px; font-size:12.5px; font-weight:800; color:${pct >= 65 ? "#065f46" : "#92400e"};">💻 CBT判定（全国一律60%以上・ゾーン足切りなし）：${univNote}</div>`;
  }

  const verdictLine = kinkiFailed
    ? `💀 得点は ${pct}% ですが、禁忌・要注意ミスが3問以上のため「禁忌落ち警告」です！`
    : isPass
    ? `🎉 ${isCbt ? "CBT全国合格基準（60%以上）" : `合格基準目安（${passLine}%以上）`}クリア！素晴らしい結果です！`
    : `💪 ${isCbt ? "CBT全国合格基準（60%以上）" : `合格基準目安（${passLine}%以上）`}まであと少し！間違えた問題を復習しましょう`;

  const hero = document.getElementById("mockResultHero");
  hero.className = `mock-result-hero ${isPass ? "pass" : "fail"}`;
  hero.innerHTML = `
    <div style="font-size:13px; font-weight:800; color:${isPass ? "#065f46" : "#991b1b"};">
      ${escapeHtml(state.mock.title)}${timeUp ? "（時間終了）" : ""}
    </div>
    <div class="mock-score-big" style="color:${isPass ? "#059669" : "#dc2626"};">
      ${correctCount} / ${denom} 問（${pct}%）
    </div>
    <div style="font-size:14px; font-weight:700; color:${isPass ? "#065f46" : "#991b1b"};">
      ${verdictLine}
    </div>
    ${cbtBorderMsg}
    ${cutoffMsg}
    ${kinkiMsg}
  `;

  const kinkiKpiColor = kinkiTotal === 0 ? "var(--text-sub)" : kinkiWrong >= 3 ? "#dc2626" : kinkiWrong > 0 ? "#d97706" : "#059669";
  const kinkiKpiText = kinkiTotal === 0 ? "該当なし" : `${kinkiWrong} / ${kinkiTotal}問`;
  document.getElementById("mockResultKpis").innerHTML = `
    <div class="kpi-card"><div class="kpi-label">所要時間（開始〜終了）</div><div class="kpi-val">${formatMinSec(elapsedSec)}</div></div>
    <div class="kpi-card"><div class="kpi-label">1問あたり平均時間</div><div class="kpi-val">${avgSec}秒</div></div>
    <div class="kpi-card"><div class="kpi-label">正解数</div><div class="kpi-val" style="color:var(--success);">${correctCount}問</div></div>
    <div class="kpi-card"><div class="kpi-label">間違い・未解答</div><div class="kpi-val" style="color:var(--danger);">${wrongList.length}問</div></div>
    <div class="kpi-card" style="border-color:#fecaca; background:#fff5f5;"><div class="kpi-label" style="color:#991b1b;">🚨 禁忌ミス(参考)</div><div class="kpi-val" style="color:${kinkiKpiColor}; font-size:22px;">${kinkiKpiText}</div></div>
  `;

  const subjEl = document.getElementById("mockResultSubjects");
  subjEl.innerHTML = "";
  if (isCbt) {
    const byZone = {
      zone1: { label: "ゾーン1（基礎）", total: 0, correct: 0 },
      zone2: { label: "ゾーン2（医療）", total: 0, correct: 0 },
      zone3: { label: "ゾーン3（衛生/臨床）", total: 0, correct: 0 },
    };
    Object.entries(bySubj).forEach(([sub, d]) => {
      const zk = getCbtZoneKeyForSubject(sub);
      if (byZone[zk]) {
        byZone[zk].total += d.total;
        byZone[zk].correct += d.correct;
      }
    });
    const zHdr = document.createElement("div");
    zHdr.style.cssText = "font-size:13px; font-weight:800; color:#3730a3; margin:0 0 8px;";
    zHdr.textContent = "💻 CBTゾーン別 正答率";
    subjEl.appendChild(zHdr);
    Object.values(byZone).forEach((z) => {
      if (z.total === 0) return;
      const zp = Math.round((z.correct / z.total) * 100);
      const row = document.createElement("div");
      row.className = "bar-row";
      row.innerHTML = `
        <span style="font-weight:800; color:#312e81;">${z.label}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${zp}%; background:linear-gradient(90deg,#4f46e5,#6366f1);"></div></div>
        <span style="text-align:right; font-weight:800;">${zp}% (${z.correct}/${z.total})</span>
      `;
      subjEl.appendChild(row);
    });
    const sep = document.createElement("div");
    sep.style.cssText = "height:1px; background:var(--border); margin:10px 0;";
    subjEl.appendChild(sep);
  }
  Object.entries(bySubj).forEach(([sub, d]) => {
    const sp = Math.round((d.correct / d.total) * 100);
    const barColor = state.mock.isHissuFull && sp < 30 ? "#dc2626" : "linear-gradient(90deg, #0f766e, #14b8a6)";
    const row = document.createElement("div");
    row.className = "bar-row";
    row.innerHTML = `
      <span style="font-weight:700;">${escapeHtml(sub)}</span>
      <div class="bar-track"><div class="bar-fill" style="width:${sp}%; background:${barColor};"></div></div>
      <span style="text-align:right; font-weight:700;">${sp}% (${d.correct}/${d.total})</span>
    `;
    subjEl.appendChild(row);
  });

  // 採点直後の目立つ「間違いまとめて学び直し」カードを描画
  const relearnCard = document.getElementById("mockRelearnCard");
  if (relearnCard) {
    relearnCard.style.display = "block";
    if (wrongList.length > 0) {
      relearnCard.className = "mock-relearn-card";
      relearnCard.innerHTML = `
        <div class="mock-relearn-title">🔥 間違えた・未解答の ${wrongList.length} 問をまとめて学び直し！</div>
        <div class="mock-relearn-desc">
          答え合わせが終わった今が記憶定着のベストタイミングです。1問ずつ解説付きで全問クリアするまで解き直すか、間違えた問題だけの再テスト（リベンジ模試）に挑戦できます。
        </div>
        <div class="mock-relearn-actions">
          <button type="button" class="btn btn-primary" id="btnTopRelearnLoop">🔁 間違えた${wrongList.length}問を1問ずつ学び直し（全問クリアまで）</button>
          <button type="button" class="btn btn-accent" id="btnTopRevengeTest">⏱ 間違えた${wrongList.length}問だけでリベンジ模試</button>
        </div>
      `;
      document.getElementById("btnTopRelearnLoop")?.addEventListener("click", () => {
        startMockWrongRelearn(wrongList, 1, state.mock.title, isCbt);
      });
      document.getElementById("btnTopRevengeTest")?.addEventListener("click", () => {
        startMockRevengeTest(wrongList);
      });
    } else {
      relearnCard.className = "mock-relearn-card perfect";
      relearnCard.innerHTML = `
        <div class="mock-relearn-title">🏆 全問正解！パーフェクト達成です！</div>
        <div class="mock-relearn-desc" style="color:#065f46; margin-bottom:0;">
          間違えた問題は0問でした！素晴らしい実力です🎉
        </div>
      `;
    }
  }

  // 下部ボタンとフィルタボタンの件数・表示制御
  const btnRevFooter = document.getElementById("btnMockReviewWrong");
  const btnRevengeFooter = document.getElementById("btnMockRevengeFooter");
  const btnBackCbt = document.getElementById("btnMockBackToCbt");
  if (btnRevFooter) {
    btnRevFooter.style.display = wrongList.length > 0 ? "inline-flex" : "none";
    btnRevFooter.textContent = `🔁 間違えた${wrongList.length}問を1問ずつ学び直し`;
  }
  if (btnRevengeFooter) {
    btnRevengeFooter.style.display = wrongList.length > 0 ? "inline-flex" : "none";
    btnRevengeFooter.textContent = `⏱ 間違えた${wrongList.length}問だけでリベンジ模試`;
  }
  if (btnBackCbt) {
    btnBackCbt.style.display = isCbt ? "inline-flex" : "none";
  }

  const btnFAll = document.getElementById("btnMockFilterAll");
  const btnFWrong = document.getElementById("btnMockFilterWrong");
  const btnCopyNlm = document.getElementById("btnMockCopyNotebookLm");
  if (btnFAll) btnFAll.textContent = `すべて表示（${state.mock.questions.length}問）`;
  if (btnFWrong) btnFWrong.textContent = `❌ 間違い・未解答のみ（${wrongList.length}問）`;
  if (btnCopyNlm) {
    btnCopyNlm.style.display = wrongList.length > 0 ? "inline-flex" : "none";
    btnCopyNlm.textContent = `📋 間違い${wrongList.length}問をコピー（NotebookLM用）`;
  }

  const tbody = document.querySelector("#mockResultTable tbody");
  tbody.innerHTML = rowsHtml.join("");
  applyMockResultTableFilter("all");
  tbody.querySelectorAll(".js-mock-open-q").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.relearn.active = false;
      const idx = Number(btn.dataset.idx);
      state.filteredQuestions = [...state.mock.questions];
      state.currentIndex = idx;
      document.getElementById("examMatchCount").textContent = `模試の全${state.filteredQuestions.length}問を復習中`;
      switchExamSubMode("practice");
      renderCurrentQuestion();
      revealCurrentAnswerOnly();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });
  });

  document.getElementById("mockRunPanel").style.display = "none";
  document.getElementById("mockResultPanel").style.display = "block";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// =========================================================================
// CBT対策モード（薬学共用試験CBT：ゾーン別模試＆過去問選択演習）
// =========================================================================
const CBT_ZONES = {
  zone1: {
    label: "ゾーン1・基礎",
    fullLabel: "ゾーン1：基礎系薬学",
    subjects: ["物理", "化学", "生物"],
    quotas: { 物理: 30, 化学: 35, 生物: 35 },
    limitMin: 120,
  },
  zone2: {
    label: "ゾーン2・医療",
    fullLabel: "ゾーン2：医療薬学",
    subjects: ["薬理", "病態・薬物治療", "薬剤"],
    quotas: { 薬理: 35, "病態・薬物治療": 40, 薬剤: 35 },
    limitMin: 120,
  },
  zone3: {
    label: "ゾーン3・衛生/臨床",
    fullLabel: "ゾーン3：衛生・社会・臨床",
    subjects: ["法規・制度・倫理", "衛生", "実務"],
    quotas: { "法規・制度・倫理": 30, 衛生: 40, 実務: 30 },
    limitMin: 120,
  },
};

function getCbtZoneKeyForSubject(subj) {
  if (CBT_ZONES.zone1.subjects.includes(subj)) return "zone1";
  if (CBT_ZONES.zone2.subjects.includes(subj)) return "zone2";
  return "zone3";
}

function getCbtZoneLabel(subj) {
  const k = getCbtZoneKeyForSubject(subj);
  return CBT_ZONES[k]?.label || "ゾーン3・衛生/臨床";
}

function bindCbtControls() {
  document.getElementById("btnStartCbtMock")?.addEventListener("click", () => startCbtZoneMock());

  ["cbtExam", "cbtZone", "cbtSubject", "cbtLevel", "cbtStatus"].forEach((id) => {
    document.getElementById(id)?.addEventListener("change", () => {
      state.cbtListLimit = 40;
      refreshCbtQuestionList();
    });
  });
  document.getElementById("cbtSearch")?.addEventListener("input", () => {
    state.cbtListLimit = 40;
    refreshCbtQuestionList();
  });

  document.getElementById("btnCbtStartPractice")?.addEventListener("click", () => {
    openCbtPracticeAt(0, false);
  });
  document.getElementById("btnCbtStartPracticeShuffle")?.addEventListener("click", () => {
    openCbtPracticeAt(0, true);
  });
  document.getElementById("btnCbtStartFilteredMock")?.addEventListener("click", async () => {
    if (!state.cbtFilteredQuestions.length) {
      alert("選択した条件に該当するCBT向け過去問がありません。");
      return;
    }
    const list = shufflePreservingLeadGroups(state.cbtFilteredQuestions);
    const selected = slicePreservingLeadGroups(list, Math.min(30, list.length));
    const limitMin = Math.max(5, Math.ceil(selected.length * 1.2));
    await startMockByConfig({
      title: "💻 CBTセレクト模試",
      exam: "all",
      section: "all",
      subject: "all",
      count: selected.length,
      limitMin,
      shuffleOrder: false,
      isHissuFull: false,
      isCbt: true,
      customQuestions: selected,
    });
  });

  document.getElementById("btnBackToCbt")?.addEventListener("click", () => {
    state.fromCbtPractice = false;
    switchView("exam");
    switchExamSubMode("cbt");
    refreshCbtQuestionList();
  });
}

function pickBySubjectQuotas(pool, quotas) {
  const picked = [];
  const usedIds = new Set();
  Object.entries(quotas).forEach(([subj, target]) => {
    const subPool = shufflePreservingLeadGroups(pool.filter((q) => q.subject === subj && !usedIds.has(q.id)));
    const chosen = slicePreservingLeadGroups(subPool, target);
    chosen.forEach((q) => {
      if (!usedIds.has(q.id)) {
        picked.push(q);
        usedIds.add(q.id);
      }
    });
  });
  // 単年度などで科目ごとの問題数が規定より少ない場合は同ゾーンの残り問題から補充（連問セット単位を維持）
  const totalTarget = Object.values(quotas).reduce((a, b) => a + b, 0);
  if (picked.length < totalTarget) {
    const allowedSubjs = new Set(Object.keys(quotas));
    const extras = shufflePreservingLeadGroups(pool.filter((q) => allowedSubjs.has(q.subject) && !usedIds.has(q.id)));
    const extraChosen = slicePreservingLeadGroups(extras, totalTarget - picked.length);
    extraChosen.forEach((q) => {
      if (!usedIds.has(q.id)) {
        picked.push(q);
        usedIds.add(q.id);
      }
    });
  }
  return picked;
}

async function startCbtZoneMock() {
  const zoneKey = document.getElementById("cbtMockZone")?.value || "zone1";
  const examVal = document.getElementById("cbtMockExam")?.value || "all";
  const levelVal = document.getElementById("cbtMockLevel")?.value || "standalone";

  let rawPool = [];
  if (examVal === "all") {
    await loadAllExams();
    rawPool = ALL_EXAM_NUMS.flatMap((n) => state.examCache[n] || []);
  } else {
    rawPool = await loadExamData(Number(examVal));
  }

  let pool = [];
  if (levelVal === "with_linked") {
    // 症例連問も含める場合：単問の1つ選べ＋「連問セットの全問が1つ選べ」のセットのみを採用し、片割れを防止
    const groups = groupQuestionsByLead(rawPool);
    groups.forEach((grp) => {
      if (grp.length === 1) {
        const q = grp[0];
        if (q.select_count === 1 && q.multi_mode !== "none") pool.push(q);
      } else {
        const allValid = grp.every((q) => q.select_count === 1 && q.multi_mode !== "none");
        if (allValid) pool.push(...grp);
      }
    });
  } else {
    // CBT本番形式（独立単問・1つ選べのみ：連問の片割れや分断をゼロにする）
    pool = rawPool.filter((q) => {
      if (q.select_count !== 1 || q.multi_mode === "none") return false;
      if (q.has_lead || q.lead_group) return false;
      if (levelVal === "hissu" && q.section !== "必須") return false;
      return true;
    });
  }

  let selected = [];
  let title = "💻 CBT模試";
  let limitMin = 120;
  const examTag = examVal === "all" ? "10年分" : `第${examVal}回`;

  if (zoneKey === "all_310") {
    const z1 = pickBySubjectQuotas(pool, CBT_ZONES.zone1.quotas);
    const z2 = pickBySubjectQuotas(pool, CBT_ZONES.zone2.quotas);
    const z3 = pickBySubjectQuotas(pool, CBT_ZONES.zone3.quotas);
    selected = [...z1, ...z2, ...z3];
    title = `💻 CBT全ゾーン通し模試（${examTag}）`;
    limitMin = 360;
  } else if (zoneKey === "mini_30") {
    const z1 = pickBySubjectQuotas(pool, { 物理: 3, 化学: 4, 生物: 3 });
    const z2 = pickBySubjectQuotas(pool, { 薬理: 3, "病態・薬物治療": 4, 薬剤: 3 });
    const z3 = pickBySubjectQuotas(pool, { "法規・制度・倫理": 3, 衛生: 4, 実務: 3 });
    selected = [...z1, ...z2, ...z3];
    title = `💻 CBTミニ模試（${examTag}）`;
    limitMin = 35;
  } else {
    const z = CBT_ZONES[zoneKey] || CBT_ZONES.zone1;
    selected = pickBySubjectQuotas(pool, z.quotas);
    title = `💻 CBT ${z.fullLabel}（${examTag}）`;
    limitMin = z.limitMin;
  }

  if (!selected.length) {
    alert("選択した条件に合う5肢択一の過去問が見つかりませんでした。試験回を「10年分すべて」に変更してお試しください。");
    return;
  }

  // 単年度などで問題数が少ない場合は時間を比例調整（1問1.2分目安）
  if (examVal !== "all" && selected.length < 80) {
    limitMin = Math.max(10, Math.ceil(selected.length * 1.2));
  }

  await startMockByConfig({
    title,
    exam: examVal,
    section: "all",
    subject: "all",
    count: selected.length,
    limitMin,
    shuffleOrder: false,
    isHissuFull: false,
    isCbt: true,
    customQuestions: selected,
  });
}

async function refreshCbtQuestionList() {
  const examVal = document.getElementById("cbtExam")?.value || "all";
  const zoneVal = document.getElementById("cbtZone")?.value || "all";
  const subjVal = document.getElementById("cbtSubject")?.value || "all";
  const levelVal = document.getElementById("cbtLevel")?.value || "hissu";
  const statusVal = document.getElementById("cbtStatus")?.value || "all";
  const kw = (document.getElementById("cbtSearch")?.value || "").trim().toLowerCase();

  const countEl = document.getElementById("cbtMatchCount");
  if (countEl) countEl.textContent = "過去問を読み込み中...";

  let pool = [];
  if (examVal === "all") {
    await loadAllExams();
    pool = ALL_EXAM_NUMS.flatMap((n) => state.examCache[n] || []);
  } else {
    pool = await loadExamData(Number(examVal));
  }

  let matched = [];
  if (levelVal === "with_linked") {
    // 連問を含む場合は、連問セット単位でまとめて残す（1問でも条件一致したら同セット全問を連続表示）
    const groups = groupQuestionsByLead(pool);
    groups.forEach((grp) => {
      if (grp.length === 1) {
        const q = grp[0];
        if (q.select_count !== 1 || q.multi_mode === "none") return;
        if (!matchesCbtFilterItem(q, zoneVal, subjVal, statusVal, kw)) return;
        matched.push(q);
      } else {
        const allValid = grp.every((q) => q.multi_mode !== "none");
        if (!allValid) return;
        const anyHit = grp.some((q) => matchesCbtFilterItem(q, zoneVal, subjVal, statusVal, kw));
        if (anyHit) matched.push(...grp);
      }
    });
  } else {
    matched = pool.filter((q) => {
      if (q.select_count !== 1 || q.multi_mode === "none") return false;
      if (q.has_lead || q.lead_group) return false;
      if (levelVal === "hissu" && q.section !== "必須") return false;
      return matchesCbtFilterItem(q, zoneVal, subjVal, statusVal, kw);
    });
  }

  state.cbtFilteredQuestions = matched;
  if (countEl) {
    const modeNote = levelVal === "with_linked" ? "単問＋症例連問セット" : "独立単問・1つ選べ";
    countEl.textContent = `該当するCBT向け過去問（${modeNote}）：${matched.length} 問`;
  }
  renderCbtQuestionRows();
}

function matchesCbtFilterItem(q, zoneVal, subjVal, statusVal, kw) {
  if (zoneVal !== "all" && getCbtZoneKeyForSubject(q.subject) !== zoneVal) return false;
  if (subjVal !== "all" && q.subject !== subjVal) return false;
  if (statusVal === "unanswered" && state.progress.answers[q.id]) return false;
  if (statusVal === "wrong") {
    const a = state.progress.answers[q.id];
    if (!a || a.correct) return false;
  }
  if (statusVal === "bookmarked" && !state.progress.bookmarks[q.id]) return false;
  if (kw) {
    const hay = `${q.stem || ""} ${q.text || ""} ${q.subject} 第${q.exam}回 問${q.q_no}`.toLowerCase();
    if (!hay.includes(kw)) return false;
  }
  return true;
}

function renderCbtQuestionRows() {
  const listEl = document.getElementById("cbtQuestionList");
  if (!listEl) return;
  const list = state.cbtFilteredQuestions || [];
  listEl.innerHTML = "";

  if (!list.length) {
    listEl.innerHTML = `<div style="padding:18px; text-align:center; color:var(--text-sub); font-size:13.5px;">条件に一致するCBT向け過去問（5肢択一）がありません。絞り込み条件を変えてお試しください。</div>`;
    return;
  }

  const shown = list.slice(0, state.cbtListLimit);
  shown.forEach((q, idx) => {
    const prev = state.progress.answers[q.id];
    const prevHtml = prev
      ? prev.correct
        ? `<span class="badge" style="background:#d1fae5;color:#065f46;">○ 正解済</span>`
        : `<span class="badge" style="background:#fee2e2;color:#991b1b;">× 要復習</span>`
      : `<span class="badge" style="background:#f1f5f9;color:#475569;">未回答</span>`;
    const kinkiHtml = isKinkiPastQuestion(q.id)
      ? `<span class="badge badge-kinki" style="font-size:10px; padding:1px 6px;">🚨 禁忌</span>`
      : "";
    const rawText = (q.stem || q.text || "").replace(/\s+/g, " ").trim();
    const snippet = rawText.length > 78 ? `${rawText.slice(0, 78)}…` : rawText || `第${q.exam}回 問${q.q_no}（画像問題）`;

    const row = document.createElement("div");
    row.className = "cbt-q-row";
    row.innerHTML = `
      <div style="flex:1; min-width:220px;">
        <div class="cbt-q-meta">
          <span class="badge badge-exam">第${q.exam}回 問${q.q_no}</span>
          <span class="badge badge-cbt-zone">${escapeHtml(getCbtZoneLabel(q.subject))}</span>
          <span class="badge badge-subj">${escapeHtml(q.subject)}</span>
          <span class="badge badge-sec">${escapeHtml(q.section)}</span>
          ${buildLeadBadgeHtml(q)}
          ${kinkiHtml}
          ${prevHtml}
        </div>
        <div class="cbt-q-snippet">${escapeHtml(snippet)}</div>
      </div>
      <button type="button" class="btn btn-primary btn-sm">この問題から解く →</button>
    `;
    row.addEventListener("click", () => openCbtPracticeAt(idx, false));
    listEl.appendChild(row);
  });

  if (list.length > state.cbtListLimit) {
    const moreWrap = document.createElement("div");
    moreWrap.style.cssText = "text-align:center; margin-top:8px;";
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "btn btn-secondary btn-sm";
    moreBtn.textContent = `さらに表示する（残り ${list.length - state.cbtListLimit} 問）`;
    moreBtn.addEventListener("click", () => {
      state.cbtListLimit += 40;
      renderCbtQuestionRows();
    });
    moreWrap.appendChild(moreBtn);
    listEl.appendChild(moreWrap);
  }
}

function openCbtPracticeAt(startIdx, doShuffle) {
  if (!state.cbtFilteredQuestions.length) {
    alert("条件に該当する過去問がありません。");
    return;
  }
  const list = doShuffle
    ? shufflePreservingLeadGroups(state.cbtFilteredQuestions)
    : [...state.cbtFilteredQuestions];
  state.filteredQuestions = list;
  state.currentIndex = doShuffle ? 0 : Math.min(startIdx, list.length - 1);
  state.fromCbtPractice = true;
  const retText = document.getElementById("cbtReturnText");
  if (retText) retText.textContent = `💻 CBT過去問セレクト（全${list.length}問）を学習中`;
  document.getElementById("examMatchCount").textContent = `💻 CBT過去問セレクト（${list.length}問）`;
  switchExamSubMode("practice");
  renderCurrentQuestion();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

// =========================================================================
// ユーティリティ
// =========================================================================
function buildLeadBadgeHtml(q) {
  if (!q || !q.lead_group) return "";
  const label = q.lead_range ? `${q.lead_range}（${q.lead_index}/${q.lead_total}）` : "連問";
  return `<span class="badge badge-lead" title="同じ症例・リード文を共有する連続問題">🔗 連問 ${escapeHtml(label)}</span>`;
}

function groupQuestionsByLead(arr) {
  const groups = [];
  const groupMap = new Map();
  arr.forEach((q) => {
    if (q.lead_group) {
      let grp = groupMap.get(q.lead_group);
      if (!grp) {
        grp = [];
        groupMap.set(q.lead_group, grp);
        groups.push(grp);
      }
      grp.push(q);
    } else {
      groups.push([q]);
    }
  });
  groups.forEach((grp) => {
    if (grp.length > 1) grp.sort((a, b) => a.q_no - b.q_no);
  });
  return groups;
}

function shufflePreservingLeadGroups(arr) {
  const groups = groupQuestionsByLead(arr);
  shuffleArray(groups);
  return groups.flat();
}

function slicePreservingLeadGroups(arr, maxCount) {
  const groups = groupQuestionsByLead(arr);
  const out = [];
  for (const grp of groups) {
    if (out.length === 0 && grp.length > maxCount) {
      out.push(...grp);
      break;
    }
    if (out.length + grp.length <= maxCount) {
      out.push(...grp);
    }
    if (out.length >= maxCount) break;
  }
  return out;
}
function shuffleArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

document.addEventListener("DOMContentLoaded", init);
