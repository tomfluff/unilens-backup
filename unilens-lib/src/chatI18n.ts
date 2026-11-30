/**
 * Interface text of the chat, in Japanese and English (PRODUCT.md: the interface
 * follows the page's language, as the Display panel does). The model's answers are
 * not translated here; they come in whatever language the user asks in.
 *
 * Language: the chatLanguage setting, or on "auto" the page's `<html lang>` first
 * (the site's language is most likely its readers'), then the browser's languages.
 */
import { getSettings } from "./settings";

export type ChatLang = "en" | "ja";

export function chatLang(): ChatLang {
    const pick = getSettings().chatLanguage;
    if (pick === "en" || pick === "ja") return pick;
    const tags = [
        document.documentElement.lang,
        ...(typeof navigator !== "undefined"
            ? [...(navigator.languages ?? []), navigator.language]
            : []),
    ];
    for (const t of tags) {
        const l = (t ?? "").toLowerCase();
        if (l.startsWith("ja")) return "ja";
        if (l.startsWith("en")) return "en";
    }
    return "en";
}

const EN = {
    title: "UniLens",
    /** the station sign's main name; otherName is the other language below it */
    stationName: "UniLens",
    pin: "Keep the chat here for the next question",
    // the floating button (#29)
    fabAsk: "Ask UniLens about this page",
    fabBar: "Ask about this page",
    fabVoice: "Ask by voice",
    fabRemind: "Ask me about this page",
    unpin: "Stop keeping the chat here",
    close: "Hide the chat. It keeps the conversation",
    minimize: "Minimize the chat",
    expand: "Show the whole chat",
    sMinimized: "Chat minimized to its header.",
    sExpanded: "Chat shown in full.",
    emptyHint: "Ask about what you clicked, or pick a quick action below.",
    /** the same with the quick-action buttons off: there is nothing below to pick */
    emptyHintAsk: "Ask about what you clicked.",
    placeholder: "Ask about this page…",
    send: "Send",
    micStart: "Dictate into the field",
    micStop: "Stop listening",
    voiceStart: "Speak your question; it sends when you pause",
    voiceStop: "Stop and send",
    placeholderListening: "Listening…",
    placeholderTranscribing: "Turning it into text…",
    sZoomed: (p: number) => `The page is now at ${p}%.`,
    micCancel: "Cancel: do not use this recording",
    readAloud: "Read aloud",
    readLast: "Read the last answer aloud",
    pauseReading: "Pause reading",
    resumeReading: "Resume reading",
    stopReading: "Stop reading",
    preparingAudio: "Preparing audio…",
    quickExplain: "Explain",
    quickSummary: "Summarize",
    quickTranslate: "Translate",
    promptExplain: "Explain what I am looking at, simply.",
    promptSummary: "Summarize this page briefly.",
    promptTranslate: "Translate the content I am looking at into English.",
    highlightAll: (n: number) => (n > 1 ? `Highlight all ${n}` : "Highlight"),
    allShort: "All",
    prevEvidence: "Previous source",
    nextEvidence: "Next source",
    back: "Back",
    backTitle: "Return to where you were reading",
    placeEntry: (n: number, label: string) =>
        `Where you clicked, P${n}: ${label}. Go there`,
    /** the divider where a hidden chat was shown again */
    shownAgain: (time: string) => `Reopened at ${time}`,
    reloadedAt: (time: string) => `Page reloaded at ${time}`,
    sRestored: "Your conversation on this site is back.",
    sRestoredHidden:
        "Your conversation on this site is kept. It comes back with your next question.",
    /** above the field while something is selected: what "this" will mean */
    aboutSource: (n: string, label: string) => `About source ${n}: ${label}`,
    aboutAll: (n: number) => `About all ${n} sources`,
    aboutFirst: (k: number, n: number) =>
        `About the first ${k} of ${n} sources`,
    aboutPlace: (n: number, label: string) => `About P${n}: ${label}`,
    aboutDrop: "Stop asking about this (clears the outline)",
    sTranscribing: "Turning your message into text…",
    newConversation: "Start a new conversation",
    /** the Sources button: where the numbers go now, and that a press changes it */
    sourcesButton: (now: string) => `Sources: ${now}. Press to change`,
    sourceStyle: {
        inline: "numbers in the text",
        underline: "numbers in the text, words underlined",
        end: "numbers after the answer",
        both: "numbers in the text and after the answer",
    } as Record<"inline" | "underline" | "end" | "both", string>,
    sSources: (now: string) => `Sources now: ${now}.`,
    /** the read-aloud pill's visible words (its full name stays the label) */
    readShort: "Listen",
    pauseShort: "Pause",
    resumeShort: "Resume",
    preparingShort: "Preparing…",
    stopShort: "Stop",
    newConvAsk:
        "Start a new conversation? This one ends, and its places are cleared.",
    newConvYes: "New conversation",
    newConvNo: "Keep this one",
    sNewConversation: "New conversation. Ask about where you clicked.",
    liveStart: "Talk live",
    liveStop: "End the live talk",
    sLiveStarting: "Starting a live talk…",
    sLiveListening: "Live: listening",
    sLiveHearing: "Live: hearing you",
    sLiveThinking: "Live: thinking",
    sLiveSpeaking: "Live: speaking",
    sLiveEnded: "Live talk ended.",
    sLiveLost: "The live talk was cut off.",
    sLiveFailed: "Couldn't start a live talk. Try again.",
    sNoLive: "A live talk needs an OpenAI or Gemini key on the server.",
    sNewConvFailed:
        "Couldn't start a new conversation. This one is kept; try again.",
    sNotTranscribed: "Couldn't turn the message into text. Try again.",
    evidenceLabel: (n: number, label: string) => `Source ${n}: ${label}`,
    // status line and live region
    sAsking: "Sent. Waiting for the answer…",
    sCapturing: "Capturing what you clicked…",
    sCaptureFailed: "Could not capture this page. Try clicking again.",
    sAskQueued: "Asking once the new place is captured…",
    hGone: "That element is no longer on the page.",
    hFound: (label: string) => `Found: ${label}`,
    hNotShowing: "Found it, but it is not showing on the page right now.",
    hItem: (badge?: string) =>
        badge ? `Item ${badge}` : "The highlighted item",
    hGoThere: (item: string, where: string) => `${item} is ${where}. Go there.`,
    hBrought: (item: string) => `${item} brought into view.`,
    sNewPlace: (n: number, label: string) =>
        `New place, P${n}: ${label}. Ask about it.`,
    sCovered: " The chat is minimized so it does not cover the source.",
    sUpdatingView: "Sending your current view…",
    sAnswer: (n: number) =>
        n
            ? `Answer ready: ${n === 1 ? "1 source" : `${n} sources`}.`
            : "Answer ready.",
    sError: "Something went wrong. You can ask again.",
    sMicStarting: "Starting the microphone…",
    sListening: "Listening… speak your question.",
    sRecording: "Recording. Speak, then pause or press stop to send.",
    sNothingHeard: "Nothing was heard. Try again.",
    sNoVoice:
        "Voice isn't available here: this browser can't record. In the settings, speech recognition \"Browser, else server\" works in most browsers.",
    sStoppedListening: "Stopped listening.",
    sHeardCheck: "Stopped. Check the words, then send.",
    sReading: "Reading the answer aloud.",
    sStoppedReading: "Stopped reading.",
    sPausedReading: "Reading paused.",
    sCleared: "Outlines cleared.",
    sAll: (n: number, labels: string) =>
        n > 1 ? `Showing all ${n}: ${labels}.` : `Showing it: ${labels}.`,
    sItem: (i: number, n: number, label: string) =>
        n > 1 ? `Source ${i} of ${n}, ${label}` : `Source, ${label}`,
    sMoved: ". Moved there; Back returns you.",
    sWhere: (where: string) => `, ${where}.`,
    sBack: "Back to where you were.",
    sNoBack: "Nothing to go back to.",
    sPlace: (label: string, moved: boolean) =>
        `Where you clicked: ${label}.${moved ? " Back returns you." : ""}`,
    sNoPlace: "No click recorded yet.",
    sOnly: (n: number) =>
        n === 1 ? "There is only 1." : `There are only ${n}.`,
    sEnd: ".",
    sAllNote: (n: number) => (n > 1 ? `Showing all ${n}.` : "Showing it."),
    sItemNote: (i: number, n: number) => `Showing ${i} of ${n}.`,
    otherName: "ユニレンズ",
    placeRegion: "the area you selected",
    placeClick: "where you clicked",
    placeNear: (h: string) => `near "${h}"`,
    placeTag: (tag: string) => `the ${tag}`,
    sBackendError:
        "Could not reach UniLens. Check the connection and ask again.",
    // directions from zoom.directionOf
    dir: {
        "on screen": "on screen",
        above: "above",
        below: "below",
        "to the left": "to the left",
        "to the right": "to the right",
        "": "",
    } as Record<string, string>,
};

type Strings = typeof EN;

const JA: Strings = {
    title: "UniLens",
    stationName: "ユニレンズ",
    pin: "次の質問でもチャットをこの位置に表示",
    fabAsk: "このページについて UniLens に質問",
    fabBar: "このページについて質問",
    fabVoice: "声で質問",
    fabRemind: "このページについて聞いてください",
    unpin: "位置の固定をやめる",
    close: "チャットを隠す（会話は残ります）",
    minimize: "チャットを最小化",
    expand: "チャット全体を表示",
    sMinimized: "チャットを最小化しました。",
    sExpanded: "チャット全体を表示しました。",
    emptyHint:
        "クリックしたところについて質問するか、下のボタンを選んでください。",
    emptyHintAsk: "クリックしたところについて質問してください。",
    placeholder: "このページについて質問…",
    send: "送信",
    micStart: "声で入力する",
    micStop: "聞き取りを止める",
    voiceStart: "質問を話す（話し終えると送信）",
    voiceStop: "止めて送信",
    placeholderListening: "聞き取り中…",
    placeholderTranscribing: "文字にしています…",
    sZoomed: (p: number) => `ページを${p}%で表示しています。`,
    micCancel: "取り消す（この録音は使わない）",
    readAloud: "読み上げる",
    readLast: "最後の回答を読み上げる",
    pauseReading: "読み上げを一時停止",
    resumeReading: "読み上げを再開",
    stopReading: "読み上げを止める",
    preparingAudio: "音声を準備しています…",
    quickExplain: "説明して",
    quickSummary: "要約して",
    quickTranslate: "翻訳して",
    promptExplain: "今見ているものをやさしく説明してください。",
    promptSummary: "このページを短く要約してください。",
    promptTranslate: "今見ている内容を日本語に翻訳してください。",
    highlightAll: (n: number) => (n > 1 ? `${n}か所すべて表示` : "ハイライト"),
    allShort: "すべて",
    prevEvidence: "前の出典",
    nextEvidence: "次の出典",
    back: "戻る",
    backTitle: "読んでいた場所に戻る",
    placeEntry: (n: number, label: string) =>
        `クリックした場所 P${n}: ${label}。移動する`,
    shownAgain: (time: string) => `${time} に再表示`,
    reloadedAt: (time: string) => `${time} にページを再読み込み`,
    sRestored: "このサイトでの会話を元に戻しました。",
    sRestoredHidden:
        "このサイトでの会話は残っています。次の質問で表示されます。",
    aboutSource: (n: string, label: string) => `出典 ${n} について: ${label}`,
    aboutAll: (n: number) => `出典 ${n} 件すべてについて`,
    aboutFirst: (k: number, n: number) =>
        `出典 ${n} 件のうち最初の ${k} 件について`,
    aboutPlace: (n: number, label: string) => `P${n} について: ${label}`,
    aboutDrop: "これについて聞くのをやめる（強調を消す）",
    sTranscribing: "音声を文字にしています…",
    newConversation: "新しい会話を始める",
    sourcesButton: (now: string) => `根拠：${now}。押すと切り替わります`,
    sourceStyle: {
        inline: "文中に番号",
        underline: "文中に番号、語句に下線",
        end: "回答の後に番号",
        both: "文中と回答の後に番号",
    },
    sSources: (now: string) => `根拠の表示：${now}。`,
    readShort: "聞く",
    pauseShort: "一時停止",
    resumeShort: "再開",
    preparingShort: "準備中…",
    stopShort: "停止",
    newConvAsk:
        "新しい会話を始めますか？この会話は終わり、場所の一覧も消えます。",
    newConvYes: "新しい会話",
    newConvNo: "この会話を続ける",
    sNewConversation: "新しい会話です。クリックした場所について質問できます。",
    liveStart: "ライブで話す",
    liveStop: "ライブ会話を終える",
    sLiveStarting: "ライブ会話を始めています…",
    sLiveListening: "ライブ：聞いています",
    sLiveHearing: "ライブ：聞き取り中",
    sLiveThinking: "ライブ：考え中",
    sLiveSpeaking: "ライブ：話しています",
    sLiveEnded: "ライブ会話を終えました。",
    sLiveLost: "ライブ会話が途切れました。",
    sLiveFailed: "ライブ会話を始められませんでした。もう一度お試しください。",
    sNoLive: "ライブ会話には、サーバーに OpenAI か Gemini のキーが必要です。",
    sNewConvFailed:
        "新しい会話を始められませんでした。この会話はそのままです。もう一度お試しください。",
    sNotTranscribed: "音声を文字にできませんでした。もう一度お試しください。",
    evidenceLabel: (n: number, label: string) => `出典 ${n}: ${label}`,
    sAsking: "送信しました。回答を待っています…",
    sCapturing: "クリックした場所を取り込んでいます…",
    sCaptureFailed:
        "このページを取り込めませんでした。もう一度クリックしてください。",
    sAskQueued: "新しい場所を取り込んだら質問します…",
    hGone: "その要素はもうページにありません。",
    hFound: (label: string) => `見つかりました：${label}`,
    hNotShowing: "見つかりましたが、いまはページに表示されていません。",
    hItem: (badge?: string) => (badge ? `${badge}番` : "強調した項目"),
    hGoThere: (item: string, where: string) =>
        `${item}は${where}。押すと移動します。`,
    hBrought: (item: string) => `${item}を表示しました。`,
    sNewPlace: (n: number, label: string) =>
        `新しい場所 P${n}: ${label}。質問をどうぞ。`,
    sCovered: "出典が隠れないよう、チャットを最小化しました。",
    sUpdatingView: "今の表示を送っています…",
    sAnswer: (n: number) =>
        n ? `回答しました。出典 ${n}件。` : "回答しました。",
    sError: "エラーが起きました。もう一度質問できます。",
    sMicStarting: "マイクを準備しています…",
    sListening: "聞き取り中… 質問をどうぞ。",
    sRecording: "録音中。話し終えたら少し待つか、停止を押すと送信します。",
    sNothingHeard: "聞き取れませんでした。もう一度どうぞ。",
    sNoVoice:
        "ここでは音声入力を使えません（録音できません）。設定の音声認識を「ブラウザ、なければサーバー」にすると、多くのブラウザで使えます。",
    sStoppedListening: "聞き取りを止めました。",
    sHeardCheck: "止めました。内容を確かめて送信してください。",
    sReading: "回答を読み上げています。",
    sStoppedReading: "読み上げを止めました。",
    sPausedReading: "読み上げを一時停止しました。",
    sCleared: "ハイライトを消しました。",
    sAll: (n: number, labels: string) =>
        n > 1
            ? `${n}か所すべて表示: ${labels}。`
            : `表示しています: ${labels}。`,
    sItem: (i: number, n: number, label: string) =>
        n > 1 ? `出典 ${n}件中 ${i}件目、${label}` : `出典、${label}`,
    sMoved: "。移動しました。「戻る」で元の場所へ。",
    sWhere: (where: string) => `、${where}。`,
    sBack: "元の場所に戻りました。",
    sNoBack: "戻る場所がありません。",
    sPlace: (label: string, moved: boolean) =>
        `クリックした場所: ${label}。${moved ? "「戻る」で元の場所に戻れます。" : ""}`,
    sNoPlace: "まだクリックした場所がありません。",
    sOnly: (n: number) => `${n}件しかありません。`,
    sEnd: "。",
    sAllNote: (n: number) =>
        n > 1 ? `${n}か所すべて表示しています。` : "表示しています。",
    sItemNote: (i: number, n: number) => `${n}件中 ${i}件目を表示しています。`,
    otherName: "UniLens",
    placeRegion: "選択した範囲",
    placeClick: "クリックした場所",
    placeNear: (h: string) => `「${h}」の近く`,
    placeTag: (tag: string) => `${tag} 要素`,
    sBackendError:
        "UniLens に接続できません。接続を確認して、もう一度質問してください。",
    dir: {
        "on screen": "画面内",
        above: "上にあります",
        below: "下にあります",
        "to the left": "左にあります",
        "to the right": "右にあります",
        "": "",
    },
};

export const chatText = (): Strings => (chatLang() === "ja" ? JA : EN);

/** the language to hear the user in: the one they chose for the chat, else their own
 *  browser's (on "auto" the chat follows the page, but people speak their language) */
export function speechLang(): string {
    const pick = getSettings().chatLanguage;
    if (pick === "ja") return "ja-JP";
    if (pick === "en") return "en-US";
    return navigator.language || "en-US";
}
