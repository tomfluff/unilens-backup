/**
 * Presets: named sets of setting values for the studies (co-design study 1, from
 * 2026-10-07). A preset is on when:
 *   1. the page address asks for it: ?unilens-preset=initial (or =off), which is
 *      also remembered for the site;
 *   2. else the facilitator's last choice on this site (the address, or the keys);
 *   3. else the page's own UniLens.init({ preset }).
 * While one is on, every page load starts from the defaults plus its values,
 * whatever the browser's storage holds (settings.ts keeps changes made in the panel
 * for this tab only).
 *
 * Hidden facilitator keys (nothing on screen shows them):
 *   Ctrl+Alt+Shift+B  switch the initial prototype on or off (the page reloads; with
 *                     more presets it steps through them: off → initial → … → off)
 *   Ctrl+Alt+Shift+S  open or close the full settings, gear or not
 *   Ctrl+Alt+Shift+R  reset for the next participant: forget the conversation and
 *                     the changes made in this tab, then reload
 */
import { toggleSettingsPanel } from "./SettingsPanel";
import {
    activePreset,
    clearPresetChanges,
    type Settings,
    setSourceStyle,
    startPreset,
} from "./settings";
import { asSource, logSettingsSnapshot } from "./settingsLog";
import { forgetStudyIds, logEvent, readStudyIds } from "./studyLog";

export interface Preset {
    /** what the facilitator sees: the confirmation toast, the settings panel */
    name: string;
    values: Partial<Settings>;
    /** the participant's settings panel: only these settings, behind the gear
     *  (settingsButton on); the facilitator's key still opens every setting */
    panel?: readonly (keyof Settings)[];
    /** a participant's changes (the panel, the Sources button) are kept in this
     *  browser for their pid, across tabs and page loads, not only in the tab; the
     *  facilitator's reset forgets them. Without a pid, the tab only */
    keepPerParticipant?: boolean;
}

/**
 * The presets, in the order Ctrl+Alt+Shift+B steps through them. Later sessions add
 * theirs here, each a copy of the one before with the features participants asked
 * for. Values equal to the defaults are listed anyway, where they matter, so a later
 * change of a default does not change a preset.
 */
/** the initial prototype's values (session 1); later presets start from them */
const INITIAL = {
    // asking: Alt+click only, and the question typed or spoken
    regionSelect: false,
    quickActions: false,
    hints: false,
    voiceInput: true,
    voiceAutoSend: true,
    // speech is heard by the server, with OpenAI, for everyone: one recognizer
    // whatever the browser, and one provider (Yotam, 2026-10-07)
    sttEngine: "openai",
    liveTalk: false,
    // hearing: read aloud on request (the button on each answer), action sounds
    autoRead: false,
    readSources: false,
    ttsProvider: "openai",
    sounds: true,
    // answers point at the page: every answer outlines its sources, numbered
    // as the chips are; a chip, "next" or "the second one" goes to its source
    citeEvidence: true,
    autoHighlight: "always",
    moveToEvidence: "offscreen",
    associateText: false,
    citePlacement: "end",
    sourceStyle: "end",
    // one fixed look, every part of it named here
    hlOutline: "ring",
    hlBackdrop: "none",
    hlFill: "none",
    hlGlow: "medium",
    hlBadges: "small",
    hlColor: "#ffef26",
    hlColorMode: "fixed",
    hlPulse: "off",
    // a number partly off screen slid in at the screen's edge (session 1)
    hlBadgeClamp: true,
    // a place inside another cited place folds into the larger outline (session 1)
    hlFoldOuter: true,
    // the numbers a fixed screen size at any page zoom (session 1)
    hlBadgeZoom: false,
    // the ring and thin border black and white whatever the colour (session 1)
    hlAdaptLine: false,
    // an Alt+drag's release counted as an Alt+click (session 1)
    altDragInert: false,
    // an adaptive colour judged over everything under the ring (every preset)
    adaptBg: "under-ring",
    // a move to a highlight only when it is not fully on screen (session 1)
    edgeZone: 0,
    ringWidth: 2,
    ringScale: false,
    // the chat stays where it opened: stepping aside (or folding) to uncover
    // a source is a later feature (Yotam, 2026-10-07)
    chatMovesAside: false,
    asideFold: true,
    // no outline on what was Alt+clicked: it came in session 2 (a default since
    // 2026-11-30)
    outlineClicked: false,
    // All outlines the sources where they are (session 1)
    allMoves: false,
    // the log follows an answer's text, and Listen is at its end (#30 changed both
    // for session 2)
    answerFromStart: false,
    // an answer to "where …?" that points at nothing looks like a note (dotted)
    quietNotFound: true,
    // no marks where the user clicked (a session-2 idea)
    clickMark: "none",
    clickMarkStyle: "tagClear",
    // no "About all 3 sources" line above the field (not decided for good)
    aboutLine: false,
    // nothing else moves or zooms the page
    offscreenCue: "none",
    minimap: "off",
    zoom: false,
    zoomKeys: false,
    smartZoom: false,
    lensPan: false,
    assistantZoom: false,
    // the chat: the standard look, in English (the study runs in English),
    // no settings gear and no debug view or its shortcut
    chatStyle: "assistant",
    chatLanguage: "en",
    // session 1's sizes: a Large interface, its messages' text at 120%
    chatFontSize: 17,
    chatTextScale: 120,
    clickFx: "orb",
    motion: "smooth",
    continuity: true,
    restoreAfterReload: true,
    settingsButton: false,
    // no floating button (a session-2 idea, #29)
    floatingButton: "off",
    fabReminder: false,
    debugView: false,
    debugShortcut: false,
} as const satisfies Partial<Settings>;

export const PRESETS = {
    /** Session 1's first look (Yotam, 2026-10-06 and 07): Alt+click and chat, by
     *  typing or the mic, in English; answers highlight their sources in one fixed
     *  look; nothing moves or zooms the page except choosing a source, and the chat
     *  never moves to uncover a source; no settings on screen */
    initial: {
        name: "Initial prototype (co-design session 1)",
        values: INITIAL,
    },
    /** Session 2 (Yotam, 2026-10-09): source numbers inside the text by default,
     *  with a Sources button to underline the words they support or move them after
     *  the answer; a 2 s pause ends a voice message */
    session2: {
        name: "Session 2 (co-design)",
        values: {
            ...INITIAL,
            citePlacement: "inline",
            sourceStyle: "inline",
            associateText: false,
            sourceStyleButton: true,
            // Yotam, 2026-10-10: Marin reads, and the voice is not offered
            ttsVoice: "marin",
            // Yotam, 2026-10-12: participants use only the default ways to ask and be
            // answered; every alternative is only discussed in the gallery. So no
            // drawing a box (Alt+drag; it was on, not in the panel, on 2026-10-10),
            // and no Live or edge arrows (both off, as in session 1, and out of
            // the panel)
            regionSelect: false,
            // Yotam, 2026-10-10: page zoom and its keys; the page map off, to be found
            // in the panel's walkthrough (Yotam, 2026-10-12)
            zoom: true,
            zoomKeys: true,
            minimap: "off",
            // Yotam, 2026-10-10 (P05): what was Alt+clicked is outlined. The chat
            // steps aside from a highlight the user chose, a row in the panel: off
            // after the try-out (2026-10-12), on from P02 (Yotam, 2026-10-13). It
            // never folds itself to do so: it moves as far as it can and stays open
            // (P01 lost a folded chat). Folding is not in the panel
            chatMovesAside: true,
            asideFold: false,
            outlineClicked: true,
            voicePauseMs: 2000,
            // the gear shows, and opens the participant's panel below
            settingsButton: true,
            // "take me to …": off from P02 (Yotam, 2026-10-13); it returns in session
            // 3, about agency and control. P01 had it on (the model decided, no guard)
            assistantGoTo: false,
            // #26 (Yotam, 2026-10-12): the fixed color, as before; the other three
            // choices are in the participant's panel
            hlColorMode: "fixed",
            hlColorRange: "some",
            // #30 (Yotam, 2026-10-12; P01, P06): a new answer shows from its start and
            // stays put; Listen at its start. Not in the panel
            answerFromStart: true,
            // numbers stay by their places, off screen with them (Yotam's try-out,
            // 2026-10-12). Not in the panel
            hlBadgeClamp: false,
            // every cited place has its own outline and number, also inside a cited
            // section; only an outer that adds nothing folds (Yotam, 2026-10-14, for
            // P02). Not in the panel
            hlFoldOuter: false,
            // the numbers a fixed size, as session 2 ran. Not in the panel
            hlBadgeZoom: false,
            // every answer looks like an answer; notes and errors alone are dotted
            // (Yotam's try-out, 2026-10-12). Not in the panel
            quietNotFound: false,
            // Adaptive color colors the line too, with a stronger glow on dark (Yotam's
            // try-out, 2026-10-12). Not in the panel
            hlAdaptLine: true,
            // an Alt+drag does nothing (the QA check, 2026-10-12). Not in the panel
            altDragInert: true,
            // judged over everything under the ring, not the main background alone
            // (Yotam, 2026-10-13, after the menu-bar comparison). Not in the panel
            adaptBg: "under-ring",
            // a highlight near the screen's edge, or under the chat, moves to the
            // middle of the uncovered part: 20% in from each side (item 16 of
            // Yotam's try-out, 2026-10-13). Not in the panel
            edgeZone: 0.2,
            // item 20 (Yotam, 2026-10-13): a Normal interface, its messages' text the
            // same size as the rest of it; both in the panel
            chatFontSize: 14,
            chatTextScale: 100,
        },
        /** what a participant may change in session 2 (session-lead's list,
         *  2026-10-09): the highlight's look, page zoom, the page map, voice, sounds,
         *  the chat's text size and high contrast; then (Yotam, 2026-10-10) the
         *  interface size, the theme, the sources' style (the button's three) and the
         *  reading speed; not the voice (Marin) or the pause. Not Live, the edge
         *  arrows or drawing a box: those are only discussed (Yotam, 2026-10-12) */
        panel: [
            "hlColor",
            "hlColorMode",
            "hlColorRange",
            "hlOutline",
            "hlBadges",
            "hlBadgePos",
            "hlBackdrop",
            "hlGlow",
            "hlFill",
            // the pulse (P02, session 1): off, offered here
            "hlPulse",
            "zoom",
            "zoomKeys",
            "minimap",
            "voiceInput",
            "autoRead",
            "readSources",
            "ttsSpeed",
            "sounds",
            "chatTextScale",
            "highContrast",
            // Yotam, 2026-10-10
            "chatFontSize",
            "chatTheme",
            "sourceStyle",
            "chatMovesAside",
            // All moving the page (item 16b, Yotam 2026-10-13): off, offered here
            "allMoves",
            // the click marks (P02, P03, session 1): none, offered here
            "clickMark",
            "clickMarkStyle",
            // the floating button (#29, Yotam 2026-10-12): off, offered here. Not
            // its reminder: that fits session 3, agency (Yotam, 2026-10-14)
            "floatingButton",
        ],
        // each task link opens a new tab (session lead, 2026-10-09)
        keepPerParticipant: true,
    },
} as const satisfies Record<string, Preset>;

export type PresetId = keyof typeof PRESETS;

const PARAM = "unilens-preset";
/** localStorage: the facilitator's last choice on this site, a preset id or "off" */
const CHOICE = "unilens-preset";
/** sessionStorage: a facilitator key reloaded the page; say what it did */
const TOAST = "unilens-preset-toast";

const isPreset = (v: unknown): v is PresetId =>
    typeof v === "string" && Object.hasOwn(PRESETS, v);
const isChoice = (v: unknown): v is PresetId | "off" =>
    v === "off" || isPreset(v);

function local(): Storage | null {
    try {
        return localStorage;
    } catch {
        return null;
    }
}

/**
 * The preset this page load runs, or null: the address, else the facilitator's
 * remembered choice, else the page's init option. A valid address choice is
 * remembered, so the site's other pages (whose links do not carry it) keep it.
 */
export function choosePreset(
    initOption: string | undefined,
    href: string,
    store: Storage | null = local(),
): PresetId | null {
    let asked: string | null = null;
    try {
        asked =
            new URL(href).searchParams.get(PARAM)?.trim().toLowerCase() ?? null;
    } catch {
        asked = null;
    }
    if (asked !== null && !isChoice(asked)) {
        console.warn(`[UniLens] unknown preset "${asked}"; ignored`);
        asked = null;
    }
    let kept: string | null = null;
    try {
        if (asked) store?.setItem(CHOICE, asked);
        kept = store?.getItem(CHOICE) ?? null;
    } catch {
        kept = null;
    }
    const pick = asked ?? (isChoice(kept) ? kept : null) ?? initOption ?? null;
    if (pick && pick !== "off" && !isPreset(pick))
        console.warn(`[UniLens] unknown preset "${pick}"; ignored`);
    return isPreset(pick) ? pick : null;
}

/**
 * ?sources=inline|underline|end|both in the page address sets where an answer's source
 * numbers go (the facilitator puts it in a participant's link); kept like any change
 * made in the settings (for the tab, under a preset)
 */
export function applySourcesParam(href: string) {
    let v: string | null = null;
    try {
        v = new URL(href).searchParams.get("sources");
    } catch {
        v = null;
    }
    if (v !== "inline" && v !== "underline" && v !== "end" && v !== "both")
        return;
    setSourceStyle(v);
    // applied once: a reload of this page must not undo a later press of the button
    if (href === location.href) {
        const url = new URL(href);
        url.searchParams.delete("sources");
        history.replaceState(history.state, "", url);
    }
}

/** put this page load's preset in effect; before anything reads the settings */
export function startChosenPreset(initOption?: string): PresetId | null {
    const id = choosePreset(initOption, location.href);
    if (id) {
        const p: Preset = PRESETS[id];
        // session 2 pastes each task link in the Zoom chat: a new tab each time
        const keepFor = p.keepPerParticipant
            ? readStudyIds(location.href)?.pid
            : undefined;
        startPreset(id, p.name, p.values, p.panel, keepFor);
        console.info(`[UniLens] preset: ${PRESETS[id].name}`);
    }
    // the facilitator's link may say where the source numbers go
    applySourcesParam(location.href);
    return id;
}

/** remember a choice and reload with it; the address carries it too when it names
 *  one already, or when the choice could not be saved */
function reloadWith(choice: PresetId | "off", toast: string) {
    let saved = false;
    try {
        const store = local();
        if (store) {
            store.setItem(CHOICE, choice);
            saved = store.getItem(CHOICE) === choice;
        }
    } catch {
        saved = false;
    }
    try {
        sessionStorage.setItem(TOAST, toast);
    } catch {
        // no session storage: no confirmation after the reload
    }
    const url = new URL(location.href);
    if (url.searchParams.has(PARAM) || !saved) {
        url.searchParams.set(PARAM, choice);
        history.replaceState(history.state, "", url);
    }
    location.reload();
}

/** the next preset in PRESETS' order, off after the last */
function nextChoice(): PresetId | "off" {
    const order: (PresetId | "off")[] = [
        "off",
        ...(Object.keys(PRESETS) as PresetId[]),
    ];
    const now = activePreset()?.id ?? "off";
    return order[(order.indexOf(now as PresetId) + 1) % order.length];
}

/** a short message for the facilitator: what a key did, after its reload */
function showToast(text: string, ms = 3000) {
    document.getElementById("unilens-preset-toast")?.remove();
    const el = document.createElement("div");
    el.id = "unilens-preset-toast";
    el.setAttribute("role", "status");
    el.textContent = text;
    el.style.cssText =
        "all:initial;position:fixed;left:16px;bottom:16px;z-index:2147483647;" +
        "padding:10px 14px;border-radius:8px;background:#111;color:#fff;" +
        "border:2px solid #ffef26;font:600 16px/1.3 system-ui,sans-serif;" +
        "pointer-events:none";
    // documentElement: outside the zoomed body and out of the captures
    document.documentElement.appendChild(el);
    window.setTimeout(() => el.remove(), ms);
}

/** the facilitator's hidden keys; `forgetConversation` deletes the kept
 *  conversation and resolves true once that is confirmed */
export function initFacilitator(opts: {
    forgetConversation: () => Promise<boolean>;
}) {
    let resetting = false;
    try {
        const said = sessionStorage.getItem(TOAST);
        if (said) {
            sessionStorage.removeItem(TOAST);
            // a warning stays longer than a confirmation
            showToast(said, said.length > 60 ? 9000 : 3000);
        }
    } catch {
        // no session storage: no confirmation
    }
    window.addEventListener(
        "keydown",
        (e) => {
            if (!(e.ctrlKey && e.altKey && e.shiftKey) || e.metaKey) return;
            // by the key's place, not its letter: Option on a Mac and a Japanese
            // IME change e.key
            const key = { KeyB: "b", KeyS: "s", KeyR: "r" }[e.code];
            if (!key) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.repeat) return;
            logEvent("facilitator_key", { key });
            logSettingsSnapshot("facilitator");
            if (key === "s") {
                toggleSettingsPanel();
                return;
            }
            if (key === "b") {
                const next = nextChoice();
                reloadWith(
                    next,
                    `UniLens: ${next === "off" ? "preset off (the full UniLens, settings gear shown)" : `${PRESETS[next].name}: on`}`,
                );
                return;
            }
            // reset: the changes made in this tab and the kept conversation go;
            // the reload waits for the store to confirm (it may take ~8 s at worst)
            if (resetting) return;
            resetting = true;
            showToast("UniLens: resetting…", 10000);
            asSource("facilitator", clearPresetChanges);
            // the participant id goes too: the next one gets their own link
            forgetStudyIds();
            const now = activePreset()?.id ?? "off";
            void Promise.race([
                opts.forgetConversation().catch(() => false),
                new Promise<boolean>((r) =>
                    window.setTimeout(() => r(false), 9000),
                ),
            ]).then((forgotten) => {
                // the address must not name the participant again on the reload
                const url = new URL(location.href);
                url.searchParams.delete("pid");
                url.searchParams.delete("session");
                history.replaceState(history.state, "", url);
                reloadWith(
                    now as PresetId | "off",
                    forgotten
                        ? "UniLens: reset for the next participant"
                        : "UniLens: settings reset, but the conversation could not be deleted. Use a new incognito window.",
                );
            });
        },
        true,
    );
}
