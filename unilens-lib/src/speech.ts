/**
 * Browser-native voice: speechSynthesis for TTS, SpeechRecognition for STT.
 * Zero backend / zero cost v1 — the popover buttons are engine-agnostic, so an
 * API-based backend (assets26 pattern) can replace this later without UI change.
 */

import { getSettings, nativeRate, TTS_SPEEDS } from "./settings";
import { logEvent, studyUrl } from "./studyLog";

/** ja if the text contains kana/kanji, else the browser locale */
function guessLang(text: string): string {
    return /[぀-ヿ一-鿿]/.test(text) ? "ja-JP" : navigator.language || "en-US";
}

/** markdown-ish reply → speakable plain text */
function toSpeakable(text: string): string {
    return text
        .replace(/\*\*([^*]+)\*\*/g, "$1")
        .replace(/`([^`]+)`/g, "$1")
        .replace(/^[-*•] /gm, "")
        .replace(/^#{1,4} /gm, "");
}

let backendUrl = "";
let stateCb: ((s: SpeechState) => void) | null = null;
/** bumped by every stop (and so by every new reading): a reading whose audio comes back
 *  after that is dropped, not played over the silence or the newer one */
let reading = 0;

export type SpeechState = "loading" | "playing" | "paused" | "idle";

/** set by init() — enables API TTS (better mixed-language voices) */
export function setSpeechBackend(url: string) {
    backendUrl = url;
}

function setState(s: SpeechState) {
    stateCb?.(s);
    if (s === "idle") stateCb = null;
}

/** the browser's family, for the log (no version, nothing that tells one person's
 *  browser from another's) */
export function browserFamily(ua = navigator.userAgent): string {
    if (/\bEdg\//.test(ua)) return "Edge";
    if (/\bOPR\//.test(ua)) return "Opera";
    if (/\bFirefox\//.test(ua)) return "Firefox";
    if (/\b(Chrome|CriOS)\//.test(ua)) return "Chrome";
    if (/\bSafari\//.test(ua)) return "Safari";
    return "other";
}

/** why the backend's voice did not read, in a few words: its HTTP status, or what failed */
function fallbackReason(err: unknown): string {
    const m = String((err as Error)?.message ?? err ?? "");
    const status = m.match(/\btts (\d{3})\b/)?.[1];
    if (status) return `server ${status}`;
    if ((err as Error)?.name === "TypeError") return "network";
    return m.slice(0, 80) || "unknown";
}

function speakNative(text: string, mine: number, reason = "unknown") {
    const u = new SpeechSynthesisUtterance(toSpeakable(text));
    u.lang = guessLang(text);
    // the reading speed holds for the browser's voice too (Yotam, 2026-10-10)
    u.rate = nativeRate(getSettings().ttsSpeed);
    // the study log notes each reading the browser's voice took over (Yotam,
    // 2026-10-10); the participant sees nothing new
    const lang = u.lang.slice(0, 2);
    let voices: SpeechSynthesisVoice[] = [];
    try {
        voices = speechSynthesis.getVoices?.() ?? [];
    } catch {
        // no voice list: the log names none
    }
    const voice =
        voices.find((v) => v.default && v.lang.startsWith(lang)) ??
        voices.find((v) => v.lang.startsWith(lang)) ??
        voices.find((v) => v.default);
    logEvent("read_aloud_fallback", {
        reason,
        browser: browserFamily(),
        voice: voice?.name ?? null,
        rate: Math.round(u.rate * 100) / 100,
    });
    // a cancelled utterance can report late: only the current reading's events count
    u.onstart = () => {
        if (mine === reading) setState("playing");
    };
    u.onend = u.onerror = () => {
        if (mine === reading) setState("idle");
    };
    speechSynthesis.speak(u);
}

/** a reading played with WebAudio: the shared context, its scheduled pieces, its stream */
interface Player {
    ctx: AudioContext;
    abort: AbortController;
    sources: Set<AudioBufferSourceNode>;
    /** the whole reading has arrived: the last piece's end is the reading's end */
    done: boolean;
}
let player: Player | null = null;
/** the reading was paused (the shared context suspended on purpose): a press
 *  elsewhere doesn't play it again, and a stop or a new reading does */
let paused = false;

/** audio held before the first sound, and gathered into each piece after it, s */
const START_S = 0.3;
const PIECE_S = 0.25;

function closePlayer(p: Player) {
    p.abort.abort();
    for (const src of p.sources) {
        try {
            src.stop();
        } catch {
            // never started, or already ended
        }
    }
    p.sources.clear();
    // the shared context stays open for the next reading; a paused one plays again
    // (asked even while the pause is still taking effect: the two run in order)
    if (paused) {
        paused = false;
        void p.ctx.resume().catch(() => undefined);
    }
    if (player === p) player = null;
}

/**
 * One AudioContext for every reading. Safari starts a context only inside a press:
 * one made for an automatic reading, seconds after the Send press, stayed silent, and
 * the browser's voice read instead (P04 and P06, session 2). Started once in a press,
 * it keeps playing. Every press on the page starts it if it isn't running (the first
 * press, or iOS interrupting it while the page was in the background). Not handled:
 * a context that says it runs while its clock stands still (iOS, reported in WebKit
 * bug 276016) stays silent until the page is reloaded.
 */
let shared: AudioContext | null = null;
function audio(): AudioContext {
    const AC =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
            .webkitAudioContext;
    // interrupted (iOS took the audio): a new one, which a press can start; (a test
    // swaps the browser's AudioContext for its own)
    const state = shared?.state as string | undefined;
    // (one still playing a reading is kept: a press resumes it, or Stop ends it)
    const stale = state === "interrupted" && player?.ctx !== shared;
    if (!shared || state === "closed" || stale || shared.constructor !== AC) {
        if (state === "interrupted")
            void shared?.close().catch(() => undefined);
        shared = new AC();
    }
    return shared;
}

const PRESSES = ["pointerdown", "pointerup", "click", "keydown", "touchend"];
/** start the shared audio in the page's presses (called once, at init) */
export function unlockAudioOnPress() {
    function unlock() {
        if (paused) return; // the reader's own pause: Play resumes it
        let ctx: AudioContext;
        try {
            ctx = audio();
        } catch {
            // no WebAudio here: the browser's voice reads
            for (const e of PRESSES)
                document.removeEventListener(e, unlock, true);
            return;
        }
        if (ctx.state !== "running") void ctx.resume().catch(() => undefined);
    }
    for (const e of PRESSES) document.addEventListener(e, unlock, true);
}

/**
 * The backend's voice (handles mixed ja/en), streamed as the POST's own answer and
 * played as it arrives: 16-bit PCM pieces scheduled back to back with WebAudio. A
 * quick tunnel holds back a GET's body until it is complete, but passes a POST's on
 * at once, so the first words play in a second or two whatever the answer's length.
 * The browser's own voice takes over if the backend's cannot start. onState tracks
 * loading → playing → idle.
 */
export async function speak(text: string, onState?: (s: SpeechState) => void) {
    stopSpeaking();
    const mine = reading;
    stateCb = onState ?? null;
    setStateSafe("loading");
    const plain = toSpeakable(text);
    let ctx: AudioContext;
    try {
        // started now too, in case this is the press that asked for it: browsers let
        // audio start only from a person's gesture (asked even when it says it runs:
        // a pause may still be taking effect)
        ctx = audio();
        void ctx.resume().catch(() => undefined);
    } catch {
        speakNative(text, mine, "no audio context");
        return;
    }
    const me: Player = {
        ctx,
        abort: new AbortController(),
        sources: new Set(),
        done: false,
    };
    player = me;
    let started = false;
    let next = 0;
    /** when the first piece sounds, in the context's time; heard once it has passed */
    let firstAt = -1;
    const heard = () => firstAt >= 0 && ctx.currentTime >= firstAt;
    const finish = () => {
        if (player !== me || mine !== reading) return;
        closePlayer(me);
        setState("idle");
    };
    /** schedule the bytes as one piece, right after the one before */
    const schedule = (bytes: Uint8Array, rate: number) => {
        const n = bytes.length >> 1;
        if (!n) return;
        const buf = ctx.createBuffer(1, n, rate);
        const ch = buf.getChannelData(0);
        const view = new DataView(bytes.buffer, bytes.byteOffset, n * 2);
        for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        // a late piece (the network paused) starts at once rather than in the past
        const at = Math.max(next, ctx.currentTime + 0.02);
        src.start(at);
        if (firstAt < 0) firstAt = at;
        next = at + buf.duration;
        me.sources.add(src);
        src.onended = () => {
            me.sources.delete(src);
            if (me.done && !me.sources.size) finish();
        };
        if (!started) {
            started = true;
            setState("playing");
        }
    };
    try {
        const res = await fetch(studyUrl(`${backendUrl}/api/tts/stream`), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            // the provider, model and voice chosen in the AI settings; the backend
            // checks each
            body: JSON.stringify({
                text: plain,
                provider:
                    getSettings().ttsProvider === "auto"
                        ? undefined
                        : getSettings().ttsProvider,
                model: getSettings().ttsModel || undefined,
                voice: getSettings().ttsVoice || undefined,
                speed: TTS_SPEEDS[getSettings().ttsSpeed] ?? 1,
            }),
            signal: me.abort.signal,
        });
        // an older backend without the streamed reading: its <audio> route
        if (res.status === 404 || res.status === 405) {
            closePlayer(me);
            return speakByAudio(plain, text, mine);
        }
        if (!res.ok || !res.body) throw new Error(`tts ${res.status}`);
        const rate = Number(res.headers.get("X-Audio-Sample-Rate")) || 24000;
        const reader = res.body.getReader();
        let held: Uint8Array[] = [];
        let heldBytes = 0;
        /** the browser may hold the context suspended (no gesture it trusts): then the
         *  reading is not "playing", and the browser's voice reads instead */
        const ensureRunning = async () => {
            if (ctx.state === "running") return;
            await Promise.race([
                ctx.resume().catch(() => undefined),
                new Promise((r) => setTimeout(r, 500)),
            ]);
            // read again: resume() may have changed it meanwhile
            if ((ctx.state as AudioContextState) !== "running")
                throw new Error("audio blocked");
        };
        const flush = () => {
            // whole samples only: an odd byte waits for the next chunk
            const all = new Uint8Array(heldBytes);
            let o = 0;
            for (const c of held) {
                all.set(c, o);
                o += c.length;
            }
            const even = all.length & ~1;
            schedule(all.subarray(0, even), rate);
            held = even < all.length ? [all.subarray(even)] : [];
            heldBytes = all.length - even;
        };
        for (;;) {
            const { done, value } = await reader.read();
            if (mine !== reading) return;
            if (value?.length) {
                held.push(value);
                heldBytes += value.length;
            }
            const enough = (started ? PIECE_S : START_S) * rate * 2;
            if (done || heldBytes >= enough) {
                if (!started) await ensureRunning();
                if (mine !== reading) return;
                flush();
            }
            if (done) break;
        }
        me.done = true;
        if (!me.sources.size) finish();
    } catch (err) {
        if (mine !== reading || me.abort.signal.aborted) return;
        closePlayer(me);
        // nothing heard yet: the browser's voice reads it; cut off midway: it ends
        if (!heard()) {
            console.warn("[UniLens] read aloud: browser voice", err);
            speakNative(text, mine, fallbackReason(err));
        } else setState("idle");
    }
}

/** samples of the reading voice, one per voice, speed and text: heard again, a
 *  sample plays from here, with no new request (Yotam's try-out, 2026-10-12) */
const samples = new Map<string, { bytes: Uint8Array; rate: number }>();

/**
 * A short sample of the reading voice at the chosen speed (the settings' "Hear the
 * reading voice"), fetched whole and kept, then played with WebAudio. The browser's
 * voice reads it when the backend's cannot.
 */
export async function speakSample(
    text: string,
    onState?: (s: SpeechState) => void,
) {
    stopSpeaking();
    const mine = reading;
    stateCb = onState ?? null;
    setStateSafe("loading");
    const s = getSettings();
    const body = {
        text: toSpeakable(text),
        provider: s.ttsProvider === "auto" ? undefined : s.ttsProvider,
        model: s.ttsModel || undefined,
        voice: s.ttsVoice || undefined,
        speed: TTS_SPEEDS[s.ttsSpeed] ?? 1,
    };
    const key = JSON.stringify(body);
    let ctx: AudioContext;
    try {
        // started now too, inside the press: browsers let audio start only from a gesture
        ctx = audio();
        void ctx.resume().catch(() => undefined);
    } catch {
        speakNative(text, mine, "no audio context");
        return;
    }
    const me: Player = {
        ctx,
        abort: new AbortController(),
        sources: new Set(),
        done: true,
    };
    player = me;
    try {
        let got = samples.get(key);
        if (!got) {
            const res = await fetch(studyUrl(`${backendUrl}/api/tts/stream`), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: key,
                signal: me.abort.signal,
            });
            if (!res.ok) throw new Error(`tts ${res.status}`);
            const rate =
                Number(res.headers.get("X-Audio-Sample-Rate")) || 24000;
            got = { bytes: new Uint8Array(await res.arrayBuffer()), rate };
            if (got.bytes.length < 2) throw new Error("tts empty");
            samples.set(key, got);
        }
        if (mine !== reading) return;
        // a context the browser keeps suspended plays nothing: the browser's voice
        // reads instead, as for an answer
        if (ctx.state !== "running") {
            await Promise.race([
                ctx.resume().catch(() => undefined),
                new Promise((r) => setTimeout(r, 500)),
            ]);
            if (mine !== reading) return;
            if ((ctx.state as AudioContextState) !== "running")
                throw new Error("audio blocked");
        }
        const n = got.bytes.length >> 1;
        const buf = ctx.createBuffer(1, n, got.rate);
        const ch = buf.getChannelData(0);
        const view = new DataView(
            got.bytes.buffer,
            got.bytes.byteOffset,
            n * 2,
        );
        for (let i = 0; i < n; i++) ch[i] = view.getInt16(i * 2, true) / 32768;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(ctx.destination);
        me.sources.add(src);
        src.onended = () => {
            me.sources.delete(src);
            if (player !== me || mine !== reading) return;
            closePlayer(me);
            setState("idle");
        };
        src.start(ctx.currentTime + 0.02);
        setState("playing");
    } catch (err) {
        if (mine !== reading || me.abort.signal.aborted) return;
        closePlayer(me);
        speakNative(text, mine, fallbackReason(err));
    }
}

/** the reading through an <audio> element: for a backend without the streamed
 *  reading (before 2026-10-07). A quick tunnel delivers it only once complete */
let audioEl: HTMLAudioElement | null = null;
async function speakByAudio(plain: string, text: string, mine: number) {
    let started = false;
    try {
        const res = await fetch(studyUrl(`${backendUrl}/api/tts`), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                text: plain,
                provider:
                    getSettings().ttsProvider === "auto"
                        ? undefined
                        : getSettings().ttsProvider,
                model: getSettings().ttsModel || undefined,
                voice: getSettings().ttsVoice || undefined,
                speed: TTS_SPEEDS[getSettings().ttsSpeed] ?? 1,
            }),
        });
        if (!res.ok) throw new Error(`tts ${res.status}`);
        const { id } = await res.json();
        if (mine !== reading) return;
        const el = new Audio(
            studyUrl(`${backendUrl}/api/tts/${encodeURIComponent(id)}.mp3`),
        );
        audioEl = el;
        el.onplaying = () => {
            if (audioEl !== el || el.paused) return;
            started = true;
            setState("playing");
        };
        el.onended = () => {
            if (audioEl !== el) return;
            audioEl = null;
            setState("idle");
        };
        el.onerror = () => {
            if (audioEl !== el || !started) return;
            audioEl = null;
            setState("idle");
        };
        await el.play();
    } catch (err) {
        if (mine === reading && (err as Error)?.name !== "AbortError") {
            audioEl = null;
            speakNative(text, mine, fallbackReason(err));
        }
    }
}

function setStateSafe(s: SpeechState) {
    stateCb?.(s);
}

export function stopSpeaking() {
    reading++;
    speechSynthesis.cancel();
    if (player) closePlayer(player);
    if (audioEl) {
        audioEl.pause();
        // drop the source so its stream closes (held streams exhaust the connections)
        audioEl.removeAttribute("src");
        audioEl.load();
        audioEl = null;
    }
    setState("idle");
}

/** hold the reading where it is; resumeSpeaking carries on from there */
export function pauseSpeaking() {
    // our own pause, not the context's state: a suspend takes effect a moment later
    if (player && !paused) {
        paused = true;
        void player.ctx.suspend();
        setStateSafe("paused");
    } else if (audioEl && !audioEl.paused) {
        audioEl.pause();
        setStateSafe("paused");
    } else if (speechSynthesis.speaking && !speechSynthesis.paused) {
        speechSynthesis.pause();
        setStateSafe("paused");
    }
}

export function resumeSpeaking() {
    if (player && paused) {
        paused = false;
        void player.ctx.resume();
        setStateSafe("playing");
    } else if (audioEl?.paused) {
        void audioEl.play();
        setStateSafe("playing");
    } else if (speechSynthesis.paused) {
        speechSynthesis.resume();
        setStateSafe("playing");
    }
}

export function isSpeaking(): boolean {
    return (
        speechSynthesis.speaking ||
        (player != null && player.ctx.state === "running") ||
        (audioEl != null && !audioEl.paused)
    );
}

// ── STT ────────────────────────────────────────────────────────────────────
type RecognitionCtor = new () => {
    lang: string;
    interimResults: boolean;
    onresult: (e: {
        results: ArrayLike<ArrayLike<{ transcript: string }>>;
    }) => void;
    onend: () => void;
    onerror: () => void;
    onaudiostart?: () => void;
    start: () => void;
    stop: () => void;
    abort?: () => void;
};

function recognitionCtor(): RecognitionCtor | null {
    const w = window as unknown as {
        SpeechRecognition?: RecognitionCtor;
        webkitSpeechRecognition?: RecognitionCtor;
    };
    return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const sttSupported = recognitionCtor() != null;

/** the kind of mic, for the log: not its name, which can carry its owner's ("Ken's
 *  AirPods"). A virtual one (Zoom's, a loopback) would explain a message that heard
 *  nothing */
export function micKind(label: string): string {
    const l = label.toLowerCase();
    if (!l) return "unknown";
    if (
        /zoom|teams|blackhole|loopback|soundflower|virtual|vb-audio|cable/.test(
            l,
        )
    )
        return "virtual";
    if (/airpods|bluetooth|hands-free|headset|headphone|buds/.test(l))
        return "headset";
    if (/usb/.test(l)) return "usb";
    if (/built-in|internal|macbook|imac|内蔵|array/.test(l)) return "built-in";
    return "other";
}

/** the mic went live this long after the press: words said before it are lost
 *  (P06's first words, session 2) */
function logLive(pressed: number, fields: Record<string, unknown>) {
    logEvent("mic", {
        action: "live",
        waitMs: Math.round(performance.now() - pressed),
        ...fields,
    });
}

/**
 * Start listening; transcript goes to onResult as it firms up, onEnd fires once when
 * recognition stops (silence, stop() or an error: Chrome fires error then end).
 * Returns a stop function, or null if unsupported. stop(true) cancels: nothing is
 * delivered and onEnd never fires (the chat closed mid-sentence). onLive fires once,
 * when the browser starts hearing (after its permission prompt, the first time).
 */
export function listen(
    onResult: (transcript: string) => void,
    onEnd: () => void,
    lang?: string,
    onLive?: () => void,
): ((cancel?: boolean) => void) | null {
    const Ctor = recognitionCtor();
    if (!Ctor) return null;
    const pressed = performance.now();
    const rec = new Ctor();
    rec.lang = lang || navigator.language || "en-US";
    rec.interimResults = true;
    let live = false;
    let done = false;
    /** Stop was pressed: the end is on its way, and the mic says nothing more */
    let stopping = false;
    const goLive = () => {
        if (live || done || stopping) return;
        live = true;
        logLive(pressed, { engine: "browser" });
        onLive?.();
    };
    // audiostart, not start: Chrome and Safari fire start while the mic is still
    // being set up
    rec.onaudiostart = goLive;
    rec.onresult = (e) => {
        if (done) return; // cancelled: a late transcript changes nothing
        goLive(); // a browser without audiostart: words mean it hears
        let text = "";
        for (let i = 0; i < e.results.length; i++)
            text += e.results[i][0].transcript;
        onResult(text);
    };
    const end = () => {
        if (done) return;
        done = true;
        onEnd();
    };
    rec.onend = end;
    rec.onerror = end;
    rec.start();
    return (cancel = false) => {
        stopping = true;
        if (!cancel) return rec.stop();
        done = true;
        if (rec.abort) rec.abort();
        else rec.stop();
    };
}

// ── STT through the backend: record, then transcribe ──────────────────────────
// For browsers without their own recognition (Firefox), or when the AI settings
// choose a provider (R1 of the 2026-09-26 report). No words appear while speaking:
// the field fills once the recording is turned into text.

/** the browser can record a message for the backend to transcribe */
export const serverSttSupported =
    typeof navigator !== "undefined" &&
    typeof navigator.mediaDevices?.getUserMedia === "function" &&
    typeof MediaRecorder !== "undefined";

export type SttEngine = "auto" | "browser" | "openai" | "gemini";

/** how a voice message is heard with this engine here, or null when it cannot be */
export function voiceEngine(engine: SttEngine): "browser" | "server" | null {
    if (engine === "browser") return sttSupported ? "browser" : null;
    if (engine === "auto" && sttSupported) return "browser";
    return serverSttSupported ? "server" : null;
}

export interface VoiceOptions {
    engine: SttEngine;
    /** the server's speech model (from the AI settings); "" = the backend's default */
    model?: string;
    /** end the message on a pause ("send what I say when I pause") */
    endOnPause: boolean;
    /** the recording went to the server to be turned into text */
    onTranscribing?: () => void;
    /** the recording could not be heard or turned into text */
    onError?: (detail: string) => void;
    /** the mic is live: what is said from now on is heard (the chime and "Recording"
     *  wait for it, P06) */
    onLive?: () => void;
}

/** a voice message by whichever engine the settings and the browser allow */
export function listenVoice(
    onResult: (transcript: string) => void,
    /** stopped: the message was dropped by Stop while it was being turned into text */
    onEnd: (stopped?: boolean) => void,
    lang: string | undefined,
    opts: VoiceOptions,
): ((cancel?: boolean) => void) | null {
    const how = voiceEngine(opts.engine);
    if (how === "browser") return listen(onResult, onEnd, lang, opts.onLive);
    if (how === "server") return record(onResult, onEnd, lang, opts);
    return null;
}

/** ponytail: a fixed level for "speaking"; a calibration step if rooms are noisy */
const SPEAKING_RMS = 0.02;
/** the pause that ends a message: the voicePauseMs setting (2 s from 2026-10-09: 1.2 s
 *  cut a participant off mid-sentence) */
const pauseMs = () => getSettings().voicePauseMs;
const MAX_MESSAGE_MS = 60_000;

function record(
    onResult: (transcript: string) => void,
    onEnd: (stopped?: boolean) => void,
    lang: string | undefined,
    opts: VoiceOptions,
): (cancel?: boolean) => void {
    let done = false;
    let cancelled = false;
    let stream: MediaStream | null = null;
    let recorder: MediaRecorder | null = null;
    let ctx: AudioContext | null = null;
    let timer: number | undefined;
    const pressed = performance.now();
    /** the loudest moment of the recording (RMS), for the log: did the voice reach
     *  the mic at all (P06's message heard nothing) */
    let peak = 0;
    let spoke = false;
    let measured = false;
    const aborter = new AbortController();
    const chunks: Blob[] = [];
    const finish = (stopped = false) => {
        if (done) return;
        done = true;
        onEnd(stopped);
    };
    // the mic light goes off as soon as the recording ends
    const release = () => {
        window.clearInterval(timer);
        for (const t of stream?.getTracks() ?? []) t.stop();
        void ctx?.close().catch(() => {});
        ctx = null;
    };
    const stop = () => {
        if (recorder && recorder.state !== "inactive") {
            window.clearInterval(timer); // the pause check stops once, not twice
            recorder.stop();
            return;
        }
        // before the mic was granted nothing was said; while the recording is being
        // turned into text, Stop drops it (auto-send would otherwise still send it)
        cancelled = true;
        aborter.abort();
        release();
        finish(true);
    };
    navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((s) => {
            if (cancelled) {
                for (const t of s.getTracks()) t.stop();
                return;
            }
            stream = s;
            const type = [
                "audio/webm;codecs=opus",
                "audio/ogg;codecs=opus",
                "audio/mp4",
            ].find((t) => MediaRecorder.isTypeSupported(t));
            const rec = new MediaRecorder(
                s,
                type ? { mimeType: type } : undefined,
            );
            recorder = rec;
            // live once the recorder collects: its start event, or its first data
            let live = false;
            const goLive = () => {
                // a start event queued behind a Stop says nothing
                if (live || cancelled || rec.state !== "recording") return;
                live = true;
                logLive(pressed, {
                    engine: "server",
                    device: micKind(s.getAudioTracks?.()[0]?.label ?? ""),
                });
                opts.onLive?.();
            };
            rec.onstart = goLive;
            rec.ondataavailable = (e) => {
                // not the last, empty piece a stop delivers
                if (e.data.size && rec.state === "recording") goLive();
                if (e.data.size) chunks.push(e.data);
            };
            rec.onstop = async () => {
                release();
                if (cancelled) return;
                // null: the level couldn't be measured here
                logEvent("mic", {
                    action: "level",
                    peak: measured ? Math.round(peak * 1000) / 1000 : null,
                    speech: measured ? spoke : null,
                });
                const blob = new Blob(chunks, {
                    type: rec.mimeType || type || "audio/webm",
                });
                if (!blob.size) return finish();
                opts.onTranscribing?.();
                try {
                    const q = new URLSearchParams({
                        lang: (lang ?? "").slice(0, 2),
                    });
                    if (opts.engine === "openai" || opts.engine === "gemini")
                        q.set("provider", opts.engine);
                    if (opts.model) q.set("model", opts.model);
                    const res = await fetch(
                        studyUrl(`${backendUrl}/api/stt?${q}`),
                        {
                            method: "POST",
                            headers: {
                                "Content-Type": blob.type.split(";")[0],
                            },
                            body: blob,
                            signal: aborter.signal,
                        },
                    );
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok)
                        throw new Error(data.error ?? `HTTP ${res.status}`);
                    if (!cancelled && data.text) onResult(data.text);
                } catch (err) {
                    if (!cancelled) opts.onError?.(String(err));
                }
                if (!cancelled) finish();
            };
            rec.start(250);
            const started = performance.now();
            // the voice's level: a pause ends the message (once speech was heard,
            // pauseMs() under the level), and the log keeps its peak
            let level: (() => number) | null = null;
            try {
                ctx = new AudioContext();
                void ctx.resume();
                const an = ctx.createAnalyser();
                an.fftSize = 1024;
                ctx.createMediaStreamSource(s).connect(an);
                const buf = new Float32Array(an.fftSize);
                level = () => {
                    an.getFloatTimeDomainData(buf);
                    let sum = 0;
                    for (const v of buf) sum += v * v;
                    return Math.sqrt(sum / buf.length);
                };
            } catch (err) {
                // without the pause check the message can't end on a pause; the peak
                // alone isn't worth losing the message for
                if (opts.endOnPause) throw err;
                void ctx?.close().catch(() => {});
                ctx = null;
            }
            let quietSince = 0;
            timer = window.setInterval(() => {
                const now = performance.now();
                if (now - started > MAX_MESSAGE_MS) return stop();
                if (!level) return;
                // counted once the meter runs (a suspended one reads zeros): a stop
                // before then says nothing
                if (ctx?.state !== "running") {
                    quietSince = 0; // unmeasured time isn't a pause
                    return;
                }
                const v = level();
                measured = true;
                peak = Math.max(peak, v);
                if (v > SPEAKING_RMS) {
                    spoke = true;
                    quietSince = 0;
                } else if (spoke && opts.endOnPause) {
                    quietSince ||= now;
                    if (now - quietSince > pauseMs()) stop();
                }
            }, 100);
        })
        .catch((err) => {
            // no mic, permission refused, or the recorder or pause check failed to set
            // up: the mic goes off, and nothing is sent
            if (cancelled) return;
            cancelled = true;
            if (recorder && recorder.state !== "inactive") recorder.stop();
            release();
            opts.onError?.(String(err));
            finish();
        });
    return (cancel = false) => {
        if (!cancel) return stop();
        cancelled = true;
        done = true;
        aborter.abort();
        if (recorder && recorder.state !== "inactive") recorder.stop();
        release();
    };
}
