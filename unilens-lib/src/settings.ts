/**
 * UniLens settings store (zustand) — per-feature toggles, persisted in localStorage.
 * React reads via the useSettings hook; imperative modules via getSettings().
 * UI lives in SettingsPanel.tsx.
 */
import { create } from "zustand";
import {
    createJSONStorage,
    persist,
    type StateStorage,
} from "zustand/middleware";
import {
    BACKDROPS,
    type Backdrop,
    isHexColor,
    OUTLINES,
    type Outline,
} from "./highlightStyles";

export interface Settings {
    zoom: boolean;
    mouseTrace: boolean;
    /** the colour of the pointer's trail in the pictures the assistant gets */
    trailColor: "orange" | "lime";
    zoomTrace: boolean;
    viewportCrop: boolean;
    zoomKeys: boolean;
    smoothZoom: boolean;
    smartZoom: boolean;
    streamReplies: boolean;
    quickActions: boolean;
    dragPopover: boolean;
    elementContext: boolean;
    regionSelect: boolean;
    highContrast: boolean;
    /** the chat's colours: light, dark, or as the computer is set (Yotam, 2026-10-10) */
    chatTheme: "light" | "dark" | "system";
    continuity: boolean;
    /** after a reload, the conversation on this site comes back (UniLens's own store) */
    restoreAfterReload: boolean;
    autoRead: boolean;
    /** reading an answer aloud says its source numbers, "(source 2)", where the
     *  chat shows them (#28, Yotam 2026-10-12) */
    readSources: boolean;
    voiceInput: boolean;
    /** the Live button: a spoken conversation with the assistant */
    liveTalk: boolean;
    /** the mic sends what was heard when the speaker pauses; off, it stays in the field */
    voiceAutoSend: boolean;
    /** how long a pause ends a voice message (the server's recognizer), ms */
    voicePauseMs: number;
    hints: boolean;
    /** the minimap: never, while the page is zoomed, or always */
    minimap: "off" | "zoomed" | "always";
    /** freeze the page and pan by transform while zoomed, instead of scrolling it */
    lensPan: boolean;
    debugView: boolean;
    /** capture render scale: 1 = screen resolution, 0.5 = reduced */
    captureRes: number;
    /** chat scale: the base size in px the whole chat panel is drawn in (em) */
    chatFontSize: number;
    /** the conversation's text size on top of the chat scale, percent */
    chatTextScale: number;
    /** popover pinned position — null = follow the cursor (survives reloads) */
    pinnedPos: { left: number; top: number } | null;
    /** debug panel: where it was dragged to (null = top-right) and whether it is folded */
    debugPanel: {
        pos: { left: number; top: number } | null;
        collapsed: boolean;
    };
    /** send the page inventory (interactables, headings, text) with every capture */
    inventory: boolean;
    /** deepest level of the inventory tree (body = 0); collapsed wrapper divs do not count */
    inventoryMaxDepth: number;
    /** nodes at or above this depth also carry a subtree text summary */
    inventorySummaryDepth: number;
    /** max chars of ownText / summary per inventory node */
    inventorySummaryCap: number;
    /** stop emitting inventory nodes once the serialized size reaches this */
    inventoryMaxBytes: number;
    /** stop emitting inventory nodes past this count (OpenAI strict-mode enum cap is 1000) */
    inventoryMaxNodes: number;
    /** highlight outline width, screen px per band */
    ringWidth: number;
    /** scale the outline with the zoom level instead of a fixed screen width */
    ringScale: boolean;
    /** the smallest a target is drawn on the minimap, px: a link on a long page would
     *  otherwise shrink below a pixel */
    minimapMarkerSize: number;
    /** highlight look, in layers (highlightStyles.ts): one backdrop, one outline, additions */
    hlBackdrop: Backdrop;
    hlOutline: Outline;
    /** the colour laid over each source (Yotam, 2026-10-10; heavy is the fill there
     *  was) */
    hlFill: "none" | "light" | "heavy";
    /** the glow around a highlight, by its spread (Yotam, 2026-10-10; medium is the
     *  glow there was before) */
    hlGlow: "none" | "small" | "medium" | "large";
    /** numbers on the outlines, matching the chips in the chat */
    /** the number on each source on the page, by size (Yotam, 2026-10-10; small is
     *  the one there was); none hides it, the answer's numbers still work */
    hlBadges: "none" | "small" | "medium" | "large";
    /** where the number sits (Yotam, 2026-10-10): always at the highlight's top-left
     *  corner, clear of the element's text; or beside it, wherever there is room */
    hlBadgePos: "corner" | "beside";
    /** session 1: a number whose place is partly off screen slides in to stay at the
     *  screen's edge. Off (Yotam's try-out, 2026-10-12): it stays by its place and
     *  leaves the screen with it. A preset value, not a participant's setting */
    hlBadgeClamp: boolean;
    /** session 1 (Yotam, 2026-09-26): a place inside another cited place folds into
     *  the larger one's outline, which carries both numbers ("1·2"). Off (Yotam,
     *  2026-10-14, for P02): both are drawn, each with its number, unless the outer
     *  adds nothing (the same text, or the inner covers 90% of it). A preset value */
    hlFoldOuter: boolean;
    /** the numbers on the page grow with UniLens's page zoom, as the outlines and the
     *  text do (P03, session 2; Yotam, 2026-10-17). Off: a fixed screen size */
    hlBadgeZoom: boolean;
    /** with Adaptive color on: the thin border and the ring's inner band take the
     *  adapted colour (a black edge round it), and the glow is stronger on a dark
     *  background (Yotam's try-out, 2026-10-12). Off: session 1's black and white
     *  lines. A preset value, not a participant's setting */
    hlAdaptLine: boolean;
    /** an Alt+drag with box drawing off does nothing (the QA check, 2026-10-12);
     *  session 1 took its release as an Alt+click on what the drag crossed. A preset
     *  value, not a participant's setting */
    altDragInert: boolean;
    /** what an adaptive colour is judged against: everything under the highlight and
     *  its ring ("under-ring"), or only the element's main background ("main").
     *  Yotam kept "under-ring" after comparing them on the navy menu bar
     *  (2026-10-13). A preset value, in no panel */
    adaptBg: "under-ring" | "main";
    /** a move to a highlight counts it as in view only this fraction in from each
     *  side of what the user sees, the chat's part hidden, and centres it in the
     *  uncovered part (item 16 of Yotam's try-out, 2026-10-13); 0: session 1's rule,
     *  fully on screen. A preset value, in no panel */
    edgeZone: number;
    /** the highlight colour, #rgb or #rrggbb; the two-band ring stays black and white */
    hlColor: string;
    /** how the colour meets the page under it (#26, Yotam 2026-10-12): always the
     *  colour; inverting what is under it; the palette colour with the best contrast
     *  there; or the colour, its lightness moved only as far as contrast needs
     *  (adaptiveColor.ts) */
    hlColorMode: "fixed" | "invert" | "contrast" | "near";
    /** how far "near" may move the colour */
    hlColorRange: "little" | "some" | "any";
    /** a ring that pulses out from each highlight as it is shown, to catch the eye
     *  (P02, session 1): a few times then still, or for as long as it shows; never
     *  under reduced motion */
    hlPulse: "off" | "few" | "always";
    /** how an outlined element outside the screen is pointed at */
    offscreenCue: "none" | "edge" | "pointer";
    /** radius of the pointer cue circle, px */
    cueRadius: number;
    /** what an Alt+click shows while the page is captured (clickFx.ts) */
    clickFx: "orb" | "aurora" | "sonar" | "frame" | "edge";
    /** the waiting orb at an Alt+click: its glossy core, and its turning two-tone swirl
     *  (the soft halo always shows) */
    fxCore: boolean;
    fxSwirl: boolean;
    /** click feedback, shared: the ending (the style's own, or one for all), size in
     *  percent, tempo, and the ripple on the click */
    fxEnding: "auto" | "fade" | "fly" | "found";
    fxSize: number;
    fxSpeed: "calm" | "normal" | "lively";
    fxRipple: boolean;
    /** the ripple: the highlight colour between black rims (reads on any page), or the
     *  highlight colour alone, thick to thin */
    fxRippleLook: "rimmed" | "taper";
    /** click feedback, per style: the orb's halo; the aurora's point dot and blur; a
     *  third colour for aurora and edge; the sonar's rings; the frame's shape, sheen
     *  and breathing; the edge's thickness, gradient and pin */
    fxHalo: boolean;
    fxDot: boolean;
    fxSoftness: number;
    fxThirdTone: boolean;
    fxRings: number;
    fxRingStyle: "filled" | "outline";
    fxFrameShape: "brackets" | "highlight";
    fxSheen: boolean;
    fxHug: boolean;
    fxEdgeWidth: number;
    fxEdgeGradient: boolean;
    fxPin: boolean;
    /** size of an off-screen cue arrow, px */
    cueSize: number;
    /** page moves, chat scrolling and the chat's move to a new click: eased or instant.
     *  Always instant when the system asks for reduced motion */
    motion: "smooth" | "instant";
    /** how long an eased move takes, ms */
    motionMs: number;
    /** minimap target marker: see-through fill or outline; dim, glow and numbers stack */
    /** the minimap draws with the highlight look instead of its own */
    mmFollowHighlight: boolean;
    /** the minimap's own look, in the highlight's layers: one backdrop, one outline,
     *  then fill, glow and numbers (mmGlow, mmNumbers) on top; colour is hlColor */
    mmBackdrop: Backdrop;
    mmOutline: Outline;
    mmFill: boolean;
    mmGlow: boolean;
    mmNumbers: boolean;
    /** whether choosing a piece of evidence moves the page to it */
    moveToEvidence: "offscreen" | "always" | "never";
    /** the chat's look: the assistant standard, or the audio-guide or station-sign alternates */
    chatStyle: "assistant" | "audioGuide" | "station";
    /** interface language of the chat; auto follows the page, then the browser */
    chatLanguage: "auto" | "en" | "ja";
    /** a short sound for every chat action, alongside what is shown */
    sounds: boolean;
    /** answers cite the page elements they used, as numbered chips that highlight */
    citeEvidence: boolean;
    /** a chat covering a chosen source steps aside, to the nearer side, or folds to
     *  its header when there is no room (a pinned chat only folds); off, it stays */
    chatMovesAside: boolean;
    /** with no room beside a source, the chat folds to its header (sessions 1 and 2
     *  until P01); off, it moves to where it covers the least of the source and stays
     *  open (P01: a folded chat stayed wherever it was and was hard to find again) */
    asideFold: boolean;
    /** pressing All (or "show all") moves the page to the group of highlights, by
     *  the edge zone's rule: the group to the middle when it fits, else number 1;
     *  pressing it off, or an answer's own outlines, never move it. Off: All only
     *  outlines them where they are (item 16b, Yotam 2026-10-13) */
    allMoves: boolean;
    /** outline the element just Alt+clicked, until the answer's sources replace it
     *  (Yotam, 2026-10-10, session 2) */
    outlineClicked: boolean;
    /** #30 (Yotam, 2026-10-12; P01 and P06): a new answer is shown from its start. When
     *  it begins, the log scrolls once so the question above it (or the answer) is at
     *  the top; it does not follow the text or jump when the answer ends; and Listen
     *  sits at the answer's start. Off: as in session 1, the log follows the text and
     *  a long answer jumps back to its start when it ends; Listen at the end. A preset
     *  value, not a participant's setting */
    answerFromStart: boolean;
    /** session 1: an answer to "where …?" that points at nothing is styled as a note
     *  (dotted). Off (Yotam's try-out, 2026-10-12): every answer is styled as one;
     *  only notes and errors look apart. A preset value, not a participant's setting */
    quietNotFound: boolean;
    /** a numbered mark (P1, P2, … as in the chat) where an Alt+click landed (P02,
     *  P03, session 1), and what it marks (Yotam, 2026-10-12): none, the spot clicked,
     *  what was clicked (outlined as its P entry in the chat outlines it), or both.
     *  One at a time: the latest click's, or the place whose P entry is pressed */
    clickMark: "none" | "spot" | "element" | "both";
    /** how the spot is marked (Yotam, 2026-10-12; four of them from 2026-10-13): a
     *  map pin with its number; a see-through dot with a line to its number; a soft
     *  glow with the number beside it; or a line alone pointing at the spot */
    clickMarkStyle: "pin" | "tagClear" | "halo" | "line";
    /** the line above the field saying what the next question is about (the outlined
     *  sources or place); hidden, they still go with the question */
    aboutLine: boolean;
    /** Ctrl+Shift+D shows and hides the debug view (it lists research settings) */
    debugShortcut: boolean;
    /** the assistant zooms the page when the user asks (the chat and Live) */
    assistantZoom: boolean;
    /** how far (in percentage points) the assistant zooms into something that already
     *  fills the screen's width, its words too: fitting it would change nothing
     *  (Yotam, 2026-11-21) */
    assistantZoomStep: number;
    /** the most (%) the assistant zooms when it fits something's contents, its words
     *  inside a page-wide bar: a short heading would fill the screen at 500% (Yotam,
     *  2026-11-21) */
    assistantZoomFitMax: number;
    /** the assistant takes the user to a place on the page when it decides they asked
     *  (a go-to marker in the chat: scroll there and outline it) */
    assistantGoTo: boolean;
    /** underline the fewest words each source supports, joined to its number */
    associateText: boolean;
    /** where an answer's source numbers go: where the model put them, at the end of
     *  each sentence, all after the answer, or both where the model put them and
     *  after (underlines need them in the sentence only) */
    citePlacement: "inline" | "sentence" | "end" | "both";
    /** the Sources button's three styles as one setting (Yotam, 2026-10-10): kept in
     *  step with citePlacement and associateText, both ways */
    sourceStyle: "inline" | "underline" | "end" | "both";
    /** the settings gear on the page; hidden, Ctrl+Alt+Shift+S still opens settings */
    settingsButton: boolean;
    /** a button that stays on screen, a reminder and a way in (#29: P04 asked; P03
     *  forgot the assistant): a round button above the settings gear at the bottom
     *  left, or a bar at the bottom centre with a microphone (floatingButton.ts) */
    floatingButton: "off" | "round" | "bar";
    /** the round button says "Ask me about this page" now and then: after this many
     *  seconds without a question, never while the chat is open */
    fabReminder: boolean;
    fabReminderSec: number;
    /** a button in the chat's header that switches where the source numbers go: in the
     *  text, with the words they support underlined, or after the answer */
    sourceStyleButton: boolean;
    /** AI settings (research): the backend checks each choice against its catalogue */
    aiProvider: "auto" | "openai" | "gemini";
    /** a model id from the backend's catalogue; "" = the provider's default */
    aiModel: string;
    aiReasoning: "default" | "low" | "medium" | "high";
    /** who reads answers aloud (auto: the backend's default) */
    ttsProvider: "auto" | "openai" | "gemini";
    /** that provider's read-aloud model; "" = its default */
    ttsModel: string;
    /** the read-aloud voice; "" = the provider's default */
    ttsVoice: string;
    /** how fast answers are read aloud (Yotam, 2026-10-10; OpenAI's reader) */
    ttsSpeed: "slow" | "normal" | "fast" | "fastest";
    /** who hears a voice message: the browser, else the server (auto), or a provider */
    sttEngine: "auto" | "browser" | "openai" | "gemini";
    /** the server's speech-to-text model; "" = the backend's default */
    sttModel: string;
    /** Live, a spoken conversation: the provider (auto: the AI settings', else the
     *  backend's) */
    liveProvider: "auto" | "openai" | "gemini";
    /** a Live model from the backend's catalogue; "" = the provider's default */
    liveModel: string;
    /** the Live voice; "" = the provider's default */
    liveVoice: string;
    /** how soon a pause ends the user's turn */
    liveTurnEnd: "patient" | "normal" | "quick";
    /** speaking over the model stops it */
    liveBargeIn: boolean;
    /** the model lights up what it talks about, and its words get source chips */
    livePoint: boolean;
    /** a picture of what the user sees goes with the page's elements */
    liveScreenshot: boolean;
    /** words show as they are spoken (off: once each turn is complete) */
    liveCaptions: boolean;
    /** the model's speaking rate, % (OpenAI; Gemini has none) */
    liveSpeed: number;
    /** re-capture before a message when the user scrolled, panned or zoomed since the last one */
    refreshView: boolean;
    /** when an answer's evidence is outlined without a click */
    autoHighlight: "where" | "always" | "never";
    /** what Escape dismisses first when a highlight and the popover are both up */
    escapeOrder: "highlight" | "popover" | "both";
}

const DEFAULTS: Settings = {
    zoom: true,
    mouseTrace: true,
    trailColor: "orange",
    zoomTrace: true,
    viewportCrop: true,
    zoomKeys: true,
    smoothZoom: true,
    smartZoom: true,
    streamReplies: true,
    quickActions: false,
    dragPopover: true,
    elementContext: true,
    regionSelect: true,
    highContrast: false,
    chatTheme: "light",
    continuity: true,
    restoreAfterReload: true,
    autoRead: false,
    readSources: true,
    // the session-2 outcomes (Yotam, 2026-11-30; session-2-outcomes, A1–A4, B2,
    // C1–C4): the mic button, outlining what was Alt+clicked, a chat that steps aside
    // without folding (P01 lost a folded chat), the edge zone, Best contrast, the
    // source numbers read aloud, the floating bar, the clicked element marked, and
    // the numbers in the text with their words underlined. CHANGED_DEFAULTS keeps
    // the old values
    voiceInput: true,
    liveTalk: true,
    voiceAutoSend: true,
    voicePauseMs: 2000,
    hints: false,
    minimap: "zoomed",
    lensPan: false,
    debugView: false,
    captureRes: 1,
    chatFontSize: 17,
    chatTextScale: 120,
    pinnedPos: null,
    debugPanel: { pos: null, collapsed: false },
    inventory: true,
    inventoryMaxDepth: 40,
    inventorySummaryDepth: 8,
    inventorySummaryCap: 160,
    inventoryMaxBytes: 200000,
    inventoryMaxNodes: 900,
    ringWidth: 2,
    ringScale: false,
    minimapMarkerSize: 32,
    hlBackdrop: "none",
    hlOutline: "ring",
    hlFill: "none",
    hlGlow: "medium",
    hlBadges: "small",
    hlBadgePos: "corner",
    hlBadgeClamp: false,
    hlFoldOuter: false,
    hlBadgeZoom: true,
    hlAdaptLine: true,
    altDragInert: true,
    adaptBg: "under-ring",
    edgeZone: 0.2,
    hlColor: "#ffef26",
    hlColorMode: "contrast",
    hlColorRange: "some",
    hlPulse: "off",
    offscreenCue: "edge",
    cueRadius: 60,
    cueSize: 48,
    clickFx: "orb",
    fxCore: false,
    fxSwirl: true,
    fxEnding: "fly",
    fxSize: 100,
    fxSpeed: "lively",
    fxRipple: true,
    fxRippleLook: "taper",
    fxHalo: false,
    fxDot: true,
    fxSoftness: 16,
    fxThirdTone: true,
    fxRings: 3,
    fxRingStyle: "filled",
    fxFrameShape: "highlight",
    fxSheen: true,
    fxHug: true,
    fxEdgeWidth: 18,
    fxEdgeGradient: true,
    fxPin: true,
    motion: "smooth",
    motionMs: 1000,
    mmFollowHighlight: false,
    mmBackdrop: "none",
    mmOutline: "none",
    mmFill: true,
    mmGlow: true,
    mmNumbers: true,
    moveToEvidence: "offscreen",
    chatStyle: "assistant",
    chatLanguage: "en",
    sounds: true,
    citeEvidence: true,
    chatMovesAside: true,
    asideFold: false,
    allMoves: false,
    outlineClicked: true,
    answerFromStart: true,
    quietNotFound: false,
    clickMark: "element",
    clickMarkStyle: "tagClear",
    aboutLine: true,
    debugShortcut: true,
    assistantZoom: true,
    assistantZoomStep: 50,
    assistantZoomFitMax: 300,
    assistantGoTo: false,
    associateText: true,
    citePlacement: "inline",
    sourceStyle: "underline",
    settingsButton: true,
    floatingButton: "bar",
    fabReminder: false,
    fabReminderSec: 120,
    sourceStyleButton: false,
    aiProvider: "auto",
    aiModel: "",
    aiReasoning: "default",
    ttsProvider: "auto",
    ttsModel: "",
    ttsVoice: "",
    ttsSpeed: "normal",
    sttEngine: "auto",
    sttModel: "",
    liveProvider: "auto",
    liveModel: "",
    liveVoice: "",
    liveTurnEnd: "normal",
    liveBargeIn: true,
    livePoint: true,
    liveScreenshot: true,
    liveCaptions: true,
    liveSpeed: 100,
    refreshView: true,
    autoHighlight: "where",
    escapeOrder: "highlight",
};

/** keys of Settings whose value is a boolean — the on/off rows in the panel */
export type BoolSettingKey = {
    [K in keyof Settings]: Settings[K] extends boolean ? K : never;
}[keyof Settings];

export const TOGGLE_LABELS: Record<BoolSettingKey, string> = {
    zoom: "Page zoom (ctrl+wheel)",
    mouseTrace: "Mouse trail capture",
    zoomTrace: "Zoom history capture",
    viewportCrop: "Send zoomed-view close-up",
    zoomKeys: "Zoom shortcuts (ctrl +/− /0)",
    smoothZoom: "Smooth zoom animation",
    smartZoom: "Double-click zoom to fit",
    streamReplies: "Streaming chat replies",
    quickActions: "Quick-action chips",
    dragPopover: "Movable popover (drag header)",
    elementContext: "Clicked-element context capture",
    regionSelect: "Alt+drag region select",
    highContrast: "High contrast",
    continuity: "Conversation continuity",
    restoreAfterReload: "Keep the conversation across reloads",
    autoRead: "Autoplay responses",
    readSources: "Say the source numbers when reading aloud",
    voiceInput: "Show microphone button",
    liveTalk: "Show live interaction button",
    voiceAutoSend: "Send what I say when I pause",
    hints: "Proactive help hints",
    lensPan: "Lens panning (freeze page while zoomed)",
    debugView: "Debug view (ctrl+shift+D)",
    inventory: "Send page inventory with captures",
    hlBadgeClamp: "Slide a number in at the screen's edge",
    hlFoldOuter: "Fold a place inside a larger one into its outline",
    hlBadgeZoom: "Numbers grow with the zoom",
    hlAdaptLine:
        "Adaptive color also colors the line (and a stronger glow on dark)",
    altDragInert: "An Alt+drag does nothing when box drawing is off",
    ringScale: "Outline grows with the zoom",
    mmFollowHighlight: "Same look as the highlights",
    mmFill: "Color fill (see-through)",
    mmGlow: "Glow around targets",
    mmNumbers: "Numbers on targets",
    citeEvidence: "Answers cite page elements",
    chatMovesAside: "Move the chat out of the way of sources",
    asideFold: "Fold the chat when there is no room beside a source",
    allMoves: "All moves the page to the highlights",
    outlineClicked: "Outline what I Alt+click",
    answerFromStart: "New answers show from their start, Listen first",
    quietNotFound: "An answer that points at nothing looks like a note",
    aboutLine: "Show what the next question is about, above the field",
    debugShortcut: "Ctrl+Shift+D opens the debug view",
    assistantZoom: "The assistant can zoom the page when asked",
    assistantGoTo: "The assistant can take you to a place on the page",
    associateText: "Underline the words each source supports",
    settingsButton: "Settings button (hidden: Ctrl+Alt+Shift+S opens settings)",
    fabReminder: "Remind me now and then",
    sourceStyleButton:
        "Sources button in the chat (in the text, underlined, after the answer)",
    sounds: "A sound for every action",
    refreshView: "Send my new view with follow-ups",
    fxCore: "Orb: glossy core",
    fxSwirl: "Orb: two-tone swirl",
    fxRipple: "Ripple on the click",
    fxHalo: "Orb: halo",
    fxDot: "Aurora: dot on the exact point",
    fxThirdTone: "Third color (coral)",
    fxSheen: "Frame: scanning sheen",
    fxHug: "Frame: breathing",
    fxEdgeGradient: "Edge: moving gradient",
    fxPin: "Edge: pin at the click",
    liveBargeIn: "Stop it by speaking over it",
    livePoint: "Light up what it talks about",
    liveScreenshot: "Send a picture of my view",
    liveCaptions: "Show words as they are spoken",
};

/** keys of Settings whose value is a number — the integer knob rows in the panel */
/** the numeric settings with a panel row; a hidden preset value (edgeZone) has none */
export type NumSettingKey = {
    [K in keyof Settings]: Settings[K] extends number
        ? K extends "edgeZone"
            ? never
            : K
        : never;
}[keyof Settings];

/**
 * Bounds and label for every numeric knob, keyed like TOGGLE_LABELS so a numeric
 * setting without a row here fails typecheck. captureRes and chatFontSize have
 * hand-written <select>s in SettingsPanel; their rows describe the same choices.
 */
export const NUMBER_KNOBS: Record<
    NumSettingKey,
    { label: string; min: number; max: number; step: number }
> = {
    captureRes: { label: "Capture resolution", min: 0.5, max: 1, step: 0.5 },
    chatFontSize: { label: "Interface size", min: 14, max: 20, step: 3 },
    chatTextScale: { label: "Text size (%)", min: 80, max: 200, step: 10 },
    liveSpeed: {
        label: "Speaking rate (%, OpenAI)",
        min: 50,
        max: 150,
        step: 10,
    },
    inventoryMaxDepth: {
        label: "Inventory max depth",
        min: 1,
        max: 40,
        step: 1,
    },
    inventorySummaryDepth: {
        label: "Inventory summary depth",
        min: 0,
        max: 10,
        step: 1,
    },
    // the backend refuses a text over 1,000 characters (the cap plus its "…") and an
    // inventory over 1 MB, which would fail the whole capture upload
    inventorySummaryCap: {
        label: "Inventory text cap (chars)",
        min: 20,
        max: 990,
        step: 10,
    },
    inventoryMaxBytes: {
        label: "Inventory byte cap",
        min: 10000,
        max: 1000000,
        step: 10000,
    },
    inventoryMaxNodes: {
        label: "Inventory node cap",
        min: 50,
        max: 1000,
        step: 50,
    },
    ringWidth: { label: "Outline width (px)", min: 1, max: 6, step: 1 },
    fabReminderSec: {
        label: "Remind after (s without a question)",
        min: 10,
        max: 900,
        step: 10,
    },
    minimapMarkerSize: {
        label: "Smallest target on the map (px)",
        min: 8,
        max: 32,
        step: 2,
    },
    cueRadius: {
        label: "Distance from the pointer (px)",
        min: 40,
        max: 240,
        step: 10,
    },
    fxSize: { label: "Size (%)", min: 50, max: 200, step: 10 },
    fxSoftness: { label: "Aurora: softness (px)", min: 6, max: 30, step: 2 },
    fxRings: { label: "Sonar: rings", min: 1, max: 3, step: 1 },
    fxEdgeWidth: { label: "Edge: thickness (px)", min: 8, max: 40, step: 2 },
    cueSize: {
        label: "Arrow size (px)",
        min: 48,
        max: 128,
        step: 8,
    },
    assistantZoomStep: {
        label: "Zoom into something as wide as the screen by (%)",
        min: 10,
        max: 200,
        step: 10,
    },
    assistantZoomFitMax: {
        label: "Zoom into the words inside something that wide at most to (%)",
        min: 100,
        max: 500,
        step: 25,
    },
    voicePauseMs: {
        label: "Pause that ends a voice message (ms)",
        min: 600,
        max: 4000,
        step: 100,
    },
    motionMs: {
        label: "Movement duration (ms)",
        min: 100,
        max: 1000,
        step: 50,
    },
};

/** the escapeOrder choices with their panel labels; the keys are the valid stored values */
export const ESCAPE_ORDERS: Record<Settings["escapeOrder"], string> = {
    highlight: "Escape clears the outline first",
    popover: "Escape closes the popover first",
    both: "Escape clears the outline and closes the popover",
};

/** the autoHighlight choices with their panel labels; the keys are the valid stored values */
export const AUTO_HIGHLIGHTS: Record<Settings["autoHighlight"], string> = {
    never: "Outline only when I click",
    where: "Outline evidence when I ask where / to show",
    always: "Outline evidence of every answer",
};

/**
 * Every string-valued setting with a fixed set of values: the panel renders one
 * <select> per row, in this order, and hydration rejects anything not listed.
 */
export const ENUM_CHOICES = {
    chatStyle: {
        label: "Style",
        choices: {
            assistant: "Assistant",
            audioGuide: "Audio guide",
            station: "Station signs",
        },
    },
    chatLanguage: {
        label: "Language",
        choices: { auto: "Follow the page", en: "English", ja: "日本語" },
    },
    hlOutline: { label: "Outline", choices: OUTLINES },
    hlBackdrop: { label: "Backdrop", choices: BACKDROPS },
    offscreenCue: {
        label: "Arrows",
        choices: {
            none: "None",
            edge: "At the screen edge",
            pointer: "Around the pointer",
        },
    },
    clickFx: {
        label: "Style",
        choices: {
            orb: "Breathing orb",
            aurora: "Aurora",
            sonar: "Sonar",
            frame: "Frame what was clicked",
            edge: "Screen edge glow",
        },
    },
    fxEnding: {
        label: "Ending",
        choices: {
            auto: "The style's own",
            fade: "Fade",
            fly: "Fly into the chat",
            found: "A found pulse",
        },
    },
    fxRippleLook: {
        label: "Ripple look",
        choices: {
            rimmed: "Highlight color with black rims",
            taper: "Highlight color, thick to thin",
        },
    },
    fxSpeed: {
        label: "Speed",
        choices: { calm: "Calm", normal: "Normal", lively: "Lively" },
    },
    fxRingStyle: {
        label: "Sonar: rings look",
        choices: { filled: "Filled", outline: "Outlined" },
    },
    fxFrameShape: {
        label: "Frame: shape",
        choices: {
            brackets: "Corner brackets",
            highlight: "Same as the highlight outline",
        },
    },
    motion: {
        label: "Movement",
        choices: {
            smooth: "Smooth (instant under reduced motion)",
            instant: "Instant",
        },
    },
    minimap: {
        label: "Minimap",
        choices: { off: "Off", zoomed: "While zoomed", always: "Always" },
    },
    mmOutline: { label: "Outline", choices: OUTLINES },
    mmBackdrop: { label: "Backdrop", choices: BACKDROPS },
    moveToEvidence: {
        label: "Move the page to evidence",
        choices: {
            never: "Never (cues only)",
            offscreen: "Only when it is off-screen",
            always: "Always center it",
        },
    },
    autoHighlight: { label: "Auto-highlight", choices: AUTO_HIGHLIGHTS },
    chatTheme: {
        label: "Theme",
        choices: {
            light: "Light",
            dark: "Dark",
            system: "As the computer is set",
        },
    },
    hlBadges: {
        label: "Number on the page",
        choices: {
            none: "None",
            small: "Small",
            medium: "Medium",
            large: "Large",
        },
    },
    hlColorMode: {
        label: "Adaptive color",
        choices: {
            // in this order (Yotam, 2026-10-12); "near" keeps its stored value
            fixed: "Off",
            near: "Enhanced color: this color, made to stand out where needed",
            invert: "Invert what is under it",
            contrast: "Best contrast with what is under it",
        },
    },
    hlColorRange: {
        label: "How far the color may change",
        choices: { little: "A little", some: "Some", any: "As far as needed" },
    },
    hlFill: {
        label: "Fill",
        choices: { none: "None", light: "Light", heavy: "Heavy" },
    },
    hlBadgePos: {
        label: "Number position",
        choices: {
            corner: "Top-left corner",
            beside: "Beside, where it fits",
        },
    },
    clickMark: {
        label: "What to mark",
        choices: {
            none: "None",
            spot: "The spot I clicked",
            element: "What I clicked",
            both: "Both",
        },
    },
    floatingButton: {
        label: "Floating button",
        choices: {
            off: "Off",
            round: "Round button",
            bar: "Bar with a microphone",
        },
    },
    clickMarkStyle: {
        label: "How it's marked",
        choices: {
            pin: "A map pin with its number",
            tagClear: "A see-through dot with a line to its number",
            halo: "A soft glow, its number beside it",
            line: "Only a line pointing at the spot",
        },
    },
    hlPulse: {
        label: "Pulse",
        choices: {
            off: "Off",
            few: "A few times, then still",
            always: "For as long as it shows",
        },
    },
    hlGlow: {
        label: "Glow",
        choices: {
            none: "None",
            small: "Small",
            medium: "Medium",
            large: "Large",
        },
    },
    sourceStyle: {
        label: "Sources in the answer",
        choices: {
            inline: "Numbers in the text",
            underline: "Numbers in the text, words underlined",
            end: "All numbers after the answer",
            both: "Numbers in the text and after the answer",
        },
    },
    ttsSpeed: {
        label: "Reading speed",
        choices: {
            slow: "Slow",
            normal: "Normal",
            fast: "Fast",
            fastest: "Fastest",
        },
    },
    citePlacement: {
        label: "Where the source numbers go",
        choices: {
            inline: "In the text",
            sentence: "At the end of each sentence",
            end: "After the answer",
            both: "Both: in the text and after the answer",
        },
    },
    aiProvider: {
        label: "Provider",
        choices: {
            auto: "Backend default",
            openai: "OpenAI",
            gemini: "Gemini",
        },
    },
    trailColor: {
        label: "Pointer trail color (in the assistant's pictures)",
        choices: { orange: "Orange", lime: "Lime" },
    },
    ttsProvider: {
        label: "Read-aloud provider",
        choices: {
            auto: "Backend default",
            openai: "OpenAI",
            gemini: "Gemini",
        },
    },
    sttEngine: {
        label: "Speech recognition",
        choices: {
            auto: "Browser, else server",
            browser: "Browser only",
            openai: "OpenAI (server)",
            gemini: "Gemini (server)",
        },
    },
    aiReasoning: {
        label: "Reasoning",
        choices: {
            default: "Model default",
            low: "Low",
            medium: "Medium",
            high: "High",
        },
    },
    liveProvider: {
        label: "Provider",
        choices: {
            auto: "As the AI settings",
            openai: "OpenAI",
            gemini: "Gemini",
        },
    },
    liveTurnEnd: {
        label: "My turn ends after",
        choices: {
            patient: "A long pause (take my time)",
            normal: "A normal pause",
            quick: "A short pause (snappy)",
        },
    },
    escapeOrder: { label: "Escape order", choices: ESCAPE_ORDERS },
} as const satisfies Partial<
    Record<keyof Settings, { label: string; choices: Record<string, string> }>
>;
export type EnumKey = keyof typeof ENUM_CHOICES;

/**
 * Numeric settings offered as a named-choice <select> rather than a free number.
 * The panel renders these; hydration rejects a stored value that is not one of them.
 */
export const SELECT_CHOICES = {
    captureRes: [
        { value: 1, label: "Screen (1x)" },
        { value: 0.5, label: "Reduced (0.5x)" },
    ],
    chatFontSize: [
        { value: 14, label: "Normal" },
        { value: 17, label: "Large" },
        { value: 20, label: "X-Large" },
    ],
} satisfies Partial<Record<NumSettingKey, { value: number; label: string }[]>>;
export type SelectKnobKey = keyof typeof SELECT_CHOICES;

/** one group of a settings tab: the controls shown, then the rarer ones behind a
 *  disclosure; its title is in settingsText.ts */
export interface PanelGroup {
    id: string;
    first: (keyof Settings)[];
    more: (keyof Settings)[];
}
export type PanelTabId =
    | "general"
    | "look"
    | "conversation"
    | "zoom"
    | "voice"
    | "ai"
    | "advanced";

/**
 * The settings panel, by the area a setting belongs to (Yotam, 2026-10-03: no
 * separate "Study" tab). Each group shows its first controls and folds the rest.
 * Every toggle, choice and number appears in exactly one group (settings.test.ts).
 */
export const PANEL_TABS: { id: PanelTabId; groups: PanelGroup[] }[] = [
    {
        id: "general",
        groups: [
            {
                id: "chat",
                first: [
                    "chatStyle",
                    "chatTheme",
                    "chatLanguage",
                    "chatFontSize",
                    "chatTextScale",
                    "highContrast",
                    "floatingButton",
                    "fabReminder",
                ],
                more: [
                    "dragPopover",
                    "hints",
                    "escapeOrder",
                    "settingsButton",
                    "fabReminderSec",
                ],
            },
        ],
    },
    {
        id: "look",
        groups: [
            {
                id: "highlight",
                first: [
                    "hlColor",
                    "hlColorMode",
                    "hlColorRange",
                    "hlOutline",
                    "hlBadges",
                    "hlBadgePos",
                    "hlBackdrop",
                    "hlGlow",
                    "hlFill",
                    "hlPulse",
                    // drawn on the page too, beside the highlight's look, with the
                    // mark on the sample (Yotam, 2026-10-13)
                    "clickMark",
                    "clickMarkStyle",
                ],
                more: [
                    "ringWidth",
                    "ringScale",
                    "hlBadgeZoom",
                    "hlBadgeClamp",
                    "hlFoldOuter",
                    "hlAdaptLine",
                ],
            },
            {
                id: "cues",
                first: ["offscreenCue"],
                more: ["cueSize", "cueRadius"],
            },
            {
                id: "clickFeedback",
                first: ["clickFx"],
                more: [
                    "fxEnding",
                    "fxSize",
                    "fxSpeed",
                    "fxRipple",
                    "fxRippleLook",
                    "fxHalo",
                    "fxSwirl",
                    "fxCore",
                    "fxDot",
                    "fxSoftness",
                    "fxThirdTone",
                    "fxRings",
                    "fxRingStyle",
                    "fxFrameShape",
                    "fxSheen",
                    "fxHug",
                    "fxEdgeWidth",
                    "fxEdgeGradient",
                    "fxPin",
                ],
            },
            { id: "movement", first: ["motion"], more: ["motionMs"] },
        ],
    },
    {
        id: "conversation",
        groups: [
            {
                id: "conversation",
                first: [
                    "quickActions",
                    "continuity",
                    "restoreAfterReload",
                    "autoHighlight",
                    "moveToEvidence",
                    "allMoves",
                ],
                more: [
                    "streamReplies",
                    "citeEvidence",
                    "sourceStyle",
                    "citePlacement",
                    "associateText",
                    "sourceStyleButton",
                    "chatMovesAside",
                    "asideFold",
                    "outlineClicked",
                    "answerFromStart",
                    "quietNotFound",
                    "assistantGoTo",
                    "aboutLine",
                    "regionSelect",
                    "altDragInert",
                    "elementContext",
                    "refreshView",
                ],
            },
            {
                // asking and hearing by voice, beside the asking (Yotam, 2026-10-10)
                id: "talk",
                first: ["voiceInput", "liveTalk", "autoRead", "readSources"],
                more: ["voiceAutoSend", "voicePauseMs"],
            },
        ],
    },
    {
        id: "zoom",
        groups: [
            {
                id: "zoom",
                first: ["zoom", "zoomKeys"],
                more: [
                    "smoothZoom",
                    "smartZoom",
                    "lensPan",
                    "assistantZoom",
                    "assistantZoomStep",
                    "assistantZoomFitMax",
                ],
            },
            {
                id: "minimap",
                first: ["minimap"],
                more: [
                    "mmFollowHighlight",
                    "mmOutline",
                    "mmBackdrop",
                    "mmFill",
                    "mmGlow",
                    "mmNumbers",
                    "minimapMarkerSize",
                ],
            },
        ],
    },
    {
        id: "voice",
        groups: [
            {
                id: "voiceSound",
                first: ["sounds", "ttsSpeed"],
                more: ["ttsVoice"],
            },
            {
                id: "live",
                first: [],
                more: [
                    "liveTurnEnd",
                    "liveBargeIn",
                    "livePoint",
                    "liveScreenshot",
                    "liveCaptions",
                    "liveSpeed",
                ],
            },
        ],
    },
    {
        id: "ai",
        groups: [
            {
                id: "models",
                first: ["aiProvider", "aiModel", "aiReasoning"],
                more: [],
            },
            {
                id: "speech",
                first: ["ttsProvider", "ttsModel", "sttEngine", "sttModel"],
                more: [],
            },
            {
                id: "liveModels",
                first: ["liveProvider", "liveModel", "liveVoice"],
                more: [],
            },
        ],
    },
    {
        id: "advanced",
        groups: [
            {
                id: "capture",
                first: [
                    "mouseTrace",
                    "trailColor",
                    "zoomTrace",
                    "viewportCrop",
                    "captureRes",
                ],
                more: [],
            },
            {
                id: "inventory",
                first: ["inventory"],
                more: [
                    "inventoryMaxDepth",
                    "inventorySummaryDepth",
                    "inventorySummaryCap",
                    "inventoryMaxBytes",
                    "inventoryMaxNodes",
                ],
            },
            {
                id: "diagnostics",
                first: ["debugView", "debugShortcut"],
                more: [],
            },
        ],
    },
];

/** where an answer's source numbers go, as the chat's Sources button names it */
/** the reading speeds, as OpenAI takes them */
export const TTS_SPEEDS: Record<Settings["ttsSpeed"], number> = {
    slow: 0.75,
    normal: 1,
    fast: 1.5,
    fastest: 2,
};

/** the same speeds for the browser's own voice (SpeechSynthesisUtterance.rate), when
 *  the backend's cannot read. Browsers map the rate differently, so each has its
 *  own: timed on Windows' default voice (Microsoft David), each gives 1.36, 1, 0.69
 *  and 0.5 times the normal length, as OpenAI's speeds do (2026-10-10) */
const NATIVE_RATES = {
    chrome: { slow: 0.5, normal: 1, fast: 2, fastest: 4 },
    edge: { slow: 0.6, normal: 1, fast: 1.7, fastest: 2.2 },
} satisfies Record<string, Record<Settings["ttsSpeed"], number>>;
export function nativeRate(
    speed: Settings["ttsSpeed"],
    userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
): number {
    const table = /\bEdg\//.test(userAgent)
        ? NATIVE_RATES.edge
        : NATIVE_RATES.chrome;
    return table[speed] ?? 1;
}

export type SourceStyle = Settings["sourceStyle"];
export const SOURCE_STYLES: SourceStyle[] = [
    "inline",
    "underline",
    "end",
    "both",
];
/** the underline needs the numbers where the model put them: in the text, or both
 *  (B2, 2026-11-30) */
export const underlineAllowed = (s: Pick<Settings, "citePlacement">) =>
    s.citePlacement === "inline" || s.citePlacement === "both";
/** the one style the two settings come nearest to. Both with the underline has no
 *  style of its own: it is named "both", and its underline stays */
export function sourceStyleOf(s: Settings): SourceStyle {
    if (s.citePlacement === "both") return "both";
    if (s.citePlacement !== "inline") return "end";
    return s.associateText ? "underline" : "inline";
}
/** set the source style: numbers in the text, underlined words too, after, or in
 *  the text and after (#27) */
export function setSourceStyle(style: SourceStyle) {
    useSettings.setState({
        citePlacement: style === "end" || style === "both" ? style : "inline",
        associateText: style === "underline",
        sourceStyle: style,
    });
}

/** a setting's starting value: the preset's while one is on (presets.ts), else the
 *  shipped one. What "Reset this tab" restores, and what "changed" means */
export function defaultOf<K extends keyof Settings>(key: K): Settings[K] {
    return preset && Object.hasOwn(preset.values, key)
        ? (preset.values[key] as Settings[K])
        : DEFAULTS[key];
}

/** settings whose choices come from the backend's catalogue (/api/ai), not a table here */
export const CATALOGUE_KEYS = [
    "aiModel",
    "ttsModel",
    "ttsVoice",
    "sttModel",
    "liveModel",
    "liveVoice",
] as const;

/**
 * Persisted values can be stale, out of range or the wrong type (an old build, a
 * hand-edited localStorage). Dispatch is by key: numeric knobs coerce with Number()
 * and clamp into their NUMBER_KNOBS bounds (or must be one of their SELECT_CHOICES),
 * enums must be a table key, booleans must be booleans; anything else falls back to
 * the default (the preset's, while one is on). pinnedPos and debugPanel pass through: their consumers validate them.
 */
export function clampSetting<K extends keyof Settings>(
    key: K,
    value: unknown,
): Settings[K] {
    // the preset's value while one is on: a bad value never undoes the preset
    const fallback = defaultOf(key);
    if (Object.hasOwn(NUMBER_KNOBS, key)) {
        const n = Number(value);
        if (!Number.isFinite(n)) return fallback;
        if (Object.hasOwn(SELECT_CHOICES, key)) {
            const choices = SELECT_CHOICES[key as SelectKnobKey];
            return choices.some((c) => c.value === n)
                ? (n as Settings[K])
                : fallback;
        }
        const { min, max } = NUMBER_KNOBS[key as NumSettingKey];
        return Math.min(max, Math.max(min, n)) as Settings[K];
    }
    // the glow was on or off before it had sizes
    if (key === "hlGlow" && typeof value === "boolean")
        return (value ? "medium" : "none") as Settings[K];
    // the fill was on or off before it had strengths
    if (key === "hlFill" && typeof value === "boolean")
        return (value ? "heavy" : "none") as Settings[K];
    // the badges were on or off before they had sizes
    if (key === "hlBadges" && typeof value === "boolean")
        return (value ? "small" : "none") as Settings[K];
    if (Object.hasOwn(ENUM_CHOICES, key)) {
        const { choices } = ENUM_CHOICES[key as EnumKey];
        return Object.hasOwn(choices, String(value))
            ? (value as Settings[K])
            : fallback;
    }
    if (key === "hlColor") {
        return isHexColor(value) ? (value as Settings[K]) : fallback;
    }
    if (key === "edgeZone") {
        const n = Number(value);
        return (
            Number.isFinite(n) ? Math.min(0.45, Math.max(0, n)) : fallback
        ) as Settings[K];
    }
    if (key === "adaptBg")
        return value === "under-ring" || value === "main"
            ? (value as Settings[K])
            : fallback;
    if ((CATALOGUE_KEYS as readonly string[]).includes(key)) {
        return typeof value === "string" && /^[\w.:-]{0,64}$/.test(value)
            ? (value as Settings[K])
            : fallback;
    }
    if (typeof fallback === "boolean") {
        return typeof value === "boolean" ? (value as Settings[K]) : fallback;
    }
    return value as Settings[K];
}

/** hydration: every stored key is sanitised before it becomes state; unknown keys are dropped */
function mergePersisted(
    persisted: unknown,
    current: Settings,
    /** the browser's own record (not a settings file, whose values were chosen) */
    ownRecord = false,
): Settings {
    const stored = (persisted ?? {}) as Record<string, unknown>;
    const next = { ...current };
    for (const key of Object.keys(DEFAULTS) as (keyof Settings)[]) {
        if (Object.hasOwn(stored, key)) {
            next[key] = clampSetting(key, stored[key]) as never;
        }
    }
    // older builds stored the minimap look as a shape and a dim switch
    if (!Object.hasOwn(stored, "mmOutline") && stored.mmShape === "outlined") {
        next.mmOutline = "band";
        next.mmFill = false;
    }
    if (!Object.hasOwn(stored, "mmBackdrop") && stored.mmDim === true)
        next.mmBackdrop = "dim";
    // and the minimap as a switch (on: while zoomed)
    if (typeof stored.minimap === "boolean")
        next.minimap = stored.minimap ? "zoomed" : "off";
    // the solid dot with a line (Yotam, 2026-10-13: four styles) is the see-through one
    if (stored.clickMarkStyle === "tag") next.clickMarkStyle = "tagClear";
    // the click marks' old switch (clickMarks) and its choice (clickMarkTarget) are
    // not read: what they marked starts again at "None" (2026-10-12; only test
    // browsers had them)
    // defaults changed since the record was written (CHANGED_DEFAULTS): not under a
    // preset, whose record holds only what was changed from it
    if (ownRecord && !preset) {
        const at =
            typeof stored[DEFAULTS_KEY] === "number" ? stored[DEFAULTS_KEY] : 0;
        for (const { gen, was } of CHANGED_DEFAULTS) {
            if (gen <= (at as number)) continue;
            for (const k of Object.keys(was) as (keyof Settings)[])
                if (
                    Object.hasOwn(stored, k) &&
                    JSON.stringify(stored[k]) === JSON.stringify(was[k])
                )
                    next[k] = DEFAULTS[k] as never;
            // the source style still at its old default (numbers in the text, no
            // underline): the new one, the words underlined. Any other choice stays
            const pair = ["sourceStyle", "associateText", "citePlacement"];
            if (
                gen === 1 &&
                pair.some((k) => Object.hasOwn(stored, k)) &&
                (stored.sourceStyle ?? "inline") === "inline" &&
                (stored.associateText ?? false) === false &&
                (stored.citePlacement ?? "inline") === "inline"
            ) {
                next.sourceStyle = "underline";
                next.associateText = true;
                next.citePlacement = "inline";
            }
        }
    }
    // a record from before the style had a name: named from its two settings
    if (
        !Object.hasOwn(stored, "sourceStyle") &&
        (Object.hasOwn(stored, "citePlacement") ||
            Object.hasOwn(stored, "associateText"))
    )
        next.sourceStyle = sourceStyleOf(next);
    return next;
}

/** stored values as they are read back, over the defaults (tests) */
export const mergeForTest = (stored: unknown, ownRecord = false) =>
    mergePersisted(stored, { ...DEFAULTS }, ownRecord);

/** the preset in effect (presets.ts), or null: set once, at init, before anything
 *  reads the settings */
let preset: {
    id: string;
    name: string;
    values: Partial<Settings>;
    /** the settings a participant's panel shows (the gear); none: no such panel */
    panel?: readonly (keyof Settings)[];
    /** the participant whose changes are kept across tabs (presets.ts) */
    keepFor?: string;
} | null = null;
export const activePreset = (): {
    id: string;
    name: string;
    panel?: readonly (keyof Settings)[];
    keepFor?: string;
} | null =>
    preset && {
        id: preset.id,
        name: preset.name,
        panel: preset.panel,
        keepFor: preset.keepFor,
    };

const STORE_NAME = "unilens-settings";
/**
 * Where the settings are kept. Normally the site's localStorage. While a preset is
 * on, this tab's sessionStorage under the preset's own key, and only the values that
 * differ from the preset: every page load starts from the preset whatever
 * localStorage holds, a change made in the panel lasts until the tab closes, and the
 * user's own settings in localStorage are left as they were. A preset that keeps a
 * participant's changes (session 2: each task link opens a new tab) keeps them in
 * localStorage under the preset and the participant id instead.
 */
function presetStore(name: string): [Storage, string] | null {
    if (!preset) return null;
    return preset.keepFor
        ? [localStorage, `${name}:${preset.id}:${preset.keepFor}`]
        : [sessionStorage, `${name}:${preset.id}`];
}
const settingsStorage: StateStorage = {
    getItem: (name) => {
        try {
            const at = presetStore(name);
            return at ? at[0].getItem(at[1]) : localStorage.getItem(name);
        } catch {
            return null;
        }
    },
    setItem: (name, value) => {
        try {
            const at = presetStore(name);
            if (at) at[0].setItem(at[1], value);
            else localStorage.setItem(name, value);
        } catch {
            // storage blocked or full: the settings still apply for this page
        }
    },
    removeItem: (name) => {
        try {
            const at = presetStore(name);
            if (at) at[0].removeItem(at[1]);
            else localStorage.removeItem(name);
        } catch {
            // as above
        }
    },
};

/**
 * The settings' generation, written into every record: raised when a setting is
 * added, renamed or removed in a way an older build would undo. A tab running an
 * older build (still open from before) writes its whole record without the settings
 * it does not know; a newer tab ignores that write rather than lose them (Yotam's
 * try-out, 2026-10-12: "What to mark" snapped back to None). Older records still
 * load as they always did (mergePersisted ignores the marker). 3: allMoves and the
 * four click-mark styles (2026-10-13).
 */
export const SETTINGS_GEN = 3;
const GEN_KEY = "_gen";

/**
 * Defaults changed since a record could have been written, with the values they had
 * then. Without a preset the whole record is kept, so a browser that ran an older
 * build would keep the old default as if chosen; a record from before (no
 * DEFAULTS_KEY, or a lower one) takes the new default for each key still at its old
 * value. A value the user changed stays. 1: the co-design features (2026-11-27).
 */
const CHANGED_DEFAULTS: { gen: number; was: Partial<Settings> }[] = [
    {
        gen: 1,
        // the source style is carried as a pair, below
        was: {
            voiceInput: false,
            edgeZone: 0,
            asideFold: true,
            outlineClicked: false,
            hlColorMode: "fixed",
            readSources: false,
            floatingButton: "off",
            clickMark: "none",
        },
    },
];
const DEFAULTS_GEN = CHANGED_DEFAULTS.at(-1)?.gen ?? 0;
const DEFAULTS_KEY = "_defaults";

/**
 * The participants' panel without a preset: the gear opens these settings, with "All
 * settings" for the rest (Yotam, 2026-11-27). Session 2's list (presets.ts), with the
 * source style as its two settings, where the numbers go and the underline (B2,
 * 2026-11-30). A copy, so a change here leaves that preset as it ran.
 */
export const PARTICIPANT_PANEL: readonly (keyof Settings)[] = [
    "hlColor",
    "hlColorMode",
    "hlColorRange",
    "hlOutline",
    "hlBadges",
    "hlBadgePos",
    "hlBackdrop",
    "hlGlow",
    "hlFill",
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
    "chatFontSize",
    "chatTheme",
    "citePlacement",
    "associateText",
    "chatMovesAside",
    "allMoves",
    "clickMark",
    "clickMarkStyle",
    "floatingButton",
];

/** what is written: everything, or under a preset only what differs from it; and
 *  the generation that wrote it */
function partialize(s: Settings): Partial<Settings> {
    const out: Partial<Settings> = !preset
        ? { ...s }
        : Object.fromEntries(
              (Object.keys(DEFAULTS) as (keyof Settings)[])
                  .filter(
                      (k) =>
                          JSON.stringify(s[k]) !==
                          JSON.stringify({ ...DEFAULTS, ...preset?.values }[k]),
                  )
                  .map((k) => [k, s[k]]),
          );
    (out as Record<string, unknown>)[GEN_KEY] = SETTINGS_GEN;
    // which defaults the whole record was written against (not under a preset, whose
    // record holds only what was changed from it)
    if (!preset) (out as Record<string, unknown>)[DEFAULTS_KEY] = DEFAULTS_GEN;
    return out;
}

/** the generation a stored record was written by (0: before generations) */
export function recordGen(raw: string): number {
    try {
        const g = (JSON.parse(raw) as { state?: Record<string, unknown> })
            ?.state?.[GEN_KEY];
        return typeof g === "number" ? g : 0;
    } catch {
        return 0;
    }
}

export const useSettings = create<Settings>()(
    persist(() => ({ ...DEFAULTS }), {
        name: STORE_NAME,
        storage: createJSONStorage(() => settingsStorage),
        merge: (persisted, current) => mergePersisted(persisted, current, true),
        partialize,
    }),
);

// the source style and the two settings it stands for stay in step: one chosen in the
// panel sets them; either of them changed (the full panel, a preset) names the style
let naming = false;
useSettings.subscribe((s, prev) => {
    // naming the style is not choosing it: the two settings stay as they are
    if (naming) return;
    const now = sourceStyleOf(s);
    if (s.sourceStyle === now) return;
    if (s.sourceStyle !== prev.sourceStyle) setSourceStyle(s.sourceStyle);
    else {
        naming = true;
        try {
            useSettings.setState({ sourceStyle: now });
        } finally {
            naming = false;
        }
    }
});

/**
 * Put a preset in effect for this page (presets.ts decides which): the settings
 * become the defaults plus its values, plus what was changed in this tab while it
 * was on (or, with keepFor, what that participant changed in this browser). Called
 * once, at init.
 */
export function startPreset(
    id: string,
    name: string,
    values: Partial<Settings>,
    panel?: readonly (keyof Settings)[],
    keepFor?: string,
) {
    preset = { id, name, values, panel, keepFor };
    loadPresetChanges();
    // kept across tabs: an older tab still open takes up what a newer one changed
    // (or the facilitator's reset), so its next change does not undo them
    if (keepFor && !following) {
        following = true;
        window.addEventListener("storage", (e) => {
            const at = presetStore(STORE_NAME);
            if (!at || e.storageArea !== at[0] || e.key !== at[1]) return;
            // the record as it is now (never a stale event's copy: tabs converge on
            // the latest), unless an older build's tab wrote it: that one would drop
            // newer settings. What is checked is what is taken up. An older tab's
            // record stays in storage until this tab's next change: older tabs are
            // best closed once (the study's fresh links have none)
            const raw = at[0].getItem(at[1]);
            if (raw && recordGen(raw) < SETTINGS_GEN) {
                olderSeen = true;
                return;
            }
            hydrating = true;
            try {
                loadPresetChanges(raw);
            } finally {
                hydrating = false;
            }
        });
        // an older tab's record replaced this one's in storage: this tab writes its
        // own back as it is reloaded, left or hidden, so the next page load has it.
        // Not at once: the older tab would take that up and write its own again,
        // and the two would trade records for as long as both are open. A limit:
        // the older tab still takes this write up and writes its own over it, so a
        // setting it does not know can be lost on a reload while it stays open.
        // Close tabs from before a new build (the study's fresh links have none)
        const saveOwn = () => {
            if (!olderSeen || !preset) return;
            olderSeen = false;
            // a tab of this build (or a newer one) wrote since: its record stands
            const at = presetStore(STORE_NAME);
            let now: string | null = null;
            try {
                now = at ? at[0].getItem(at[1]) : null;
            } catch {
                // storage blocked: nothing to keep
            }
            if (now && recordGen(now) >= SETTINGS_GEN) return;
            settingsStorage.setItem(
                STORE_NAME,
                JSON.stringify({
                    state: partialize(useSettings.getState()),
                    version: 0,
                }),
            );
        };
        window.addEventListener("pagehide", saveOwn);
        document.addEventListener("visibilitychange", () => {
            if (document.visibilityState === "hidden") saveOwn();
        });
    }
}
let following = false;
/** taking up what another tab changed: the study's log does not count it again */
let hydrating = false;
export const isHydrating = () => hydrating;
/** an older build's tab wrote the shared record since this tab last wrote its own */
let olderSeen = false;

/** the preset's values plus the changes kept for it */
function loadPresetChanges(raw?: string | null) {
    if (!preset) return;
    let stored: unknown;
    try {
        stored = JSON.parse(
            (raw === undefined
                ? settingsStorage.getItem(STORE_NAME)
                : raw) as string,
        )?.state;
    } catch {
        stored = undefined;
    }
    useSettings.setState(
        mergePersisted(stored, { ...DEFAULTS, ...preset.values } as Settings),
    );
}

/** back to the preset's own values: what was changed in this tab (or kept for the
 *  participant) while it is on is forgotten (the next participant) */
export function clearPresetChanges() {
    if (!preset) return;
    useSettings.setState({ ...DEFAULTS, ...preset.values });
    // kept for a participant: what this tab changed before the pid came goes too,
    // or it would come back once the reset has forgotten the pid
    if (preset.keepFor)
        try {
            sessionStorage.removeItem(`${STORE_NAME}:${preset.id}`);
        } catch {
            // no session storage: nothing kept there
        }
}

/** live snapshot for non-React modules (React components use the useSettings hook) */
export const getSettings = () => useSettings.getState();

/** subscribe to settings changes (returns unsubscribe) — lets open UI re-render live */
export const onSettingsChange = (cb: () => void) => useSettings.subscribe(cb);

/** the file format of an exported settings file; `version` is for future migrations */
const EXPORT_KIND = "unilens-settings";

/** every setting, as a JSON file to download (Export in the settings panel) */
export function exportSettings(): string {
    const s = getSettings();
    const settings = Object.fromEntries(
        (Object.keys(DEFAULTS) as (keyof Settings)[]).map((k) => [k, s[k]]),
    );
    return JSON.stringify(
        {
            kind: EXPORT_KIND,
            version: 1,
            exported: new Date().toISOString(),
            settings,
        },
        null,
        2,
    );
}

/**
 * Apply a settings file (Import in the settings panel): an exported file, or a bare
 * object of settings written by hand. It goes through the same checks as stored
 * settings: out-of-range numbers are clamped, wrong types and unknown choices fall
 * back to the default, unknown keys are ignored, and old keys are migrated. Keys
 * the file leaves out keep their current value. Throws when the text is not a
 * settings file at all.
 */
export function importSettings(text: string): {
    applied: number;
    ignored: string[];
} {
    let data: unknown;
    try {
        data = JSON.parse(text);
    } catch {
        throw new Error("not JSON");
    }
    const obj = (x: unknown): x is Record<string, unknown> =>
        typeof x === "object" && x !== null && !Array.isArray(x);
    if (!obj(data)) throw new Error("not a settings object");
    const wrapped = data.kind === EXPORT_KIND;
    const stored = wrapped ? data.settings : data;
    if (!obj(stored)) throw new Error("no settings in the file");
    const known = new Set(Object.keys(DEFAULTS));
    // the old minimap keys are not settings any more, but they still migrate
    const legacy = new Set(["mmShape", "mmDim"]);
    const keys = Object.keys(stored);
    useSettings.setState(mergePersisted(stored, getSettings()));
    return {
        applied: keys.filter((k) => known.has(k)).length,
        ignored: keys.filter((k) => !known.has(k) && !legacy.has(k)),
    };
}

/** programmatic settings change (e.g. keyboard shortcuts) — persists + notifies */
export function updateSetting<K extends keyof Settings>(
    key: K,
    value: Settings[K],
) {
    useSettings.setState({ [key]: value });
}

/** ms an eased move should take now: 0 when the motion setting is instant or the
 *  system asks for reduced motion */
export function motionMs(): number {
    const s = getSettings();
    const reduced =
        typeof matchMedia === "function" &&
        matchMedia("(prefers-reduced-motion: reduce)").matches;
    return s.motion === "instant" || reduced ? 0 : s.motionMs;
}
