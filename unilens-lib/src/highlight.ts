/**
 * Highlight layer — draws the outline(s) the model asked for around live page
 * elements, in a fixed layer under documentElement (outside the body zoom
 * transform, so screen pixels are screen pixels) and re-lays them as the page
 * scrolls, pans, zooms or mutates.
 *
 * The look comes from the layered settings (highlightStyles.ts: one backdrop, one
 * outline, stacking fill/glow/badges, one colour). This file owns geometry, the
 * off-screen cues, lifetime, the current-capture guard, the single Escape listener,
 * and the ARIA live region. Nothing here touches the host page's DOM.
 */

import {
    type Backgrounds,
    chooseColor,
    glowFor,
    invertGlowFor,
    isPageElement,
    luminance,
    mainBackground,
    parseColor,
    type RGBA,
    sampleBackgrounds,
    setImageLoadListener,
} from "./adaptiveColor";
import { chatText } from "./chatI18n";
import {
    BACKDROP_ALPHA,
    colorWithAlpha,
    drawnOutline,
    EDGE,
    GLOW_SHADOW,
    type HighlightLook,
    lookFrom,
    OUTLINE_OFFSET,
    RING,
    SPOTLIGHT_FEATHER,
    SPOTLIGHT_ROOM,
} from "./highlightStyles";
import { roleOf } from "./inventory";
import { setTargets } from "./minimap";
import { getSettings, onSettingsChange, type Settings } from "./settings";
import { logEvent } from "./studyLog";
import {
    boxOf,
    type ClientRect,
    getZoom,
    isEmptyBox,
    isOwnMutation,
    onViewChange,
    onZoomChange,
    revealElement,
} from "./zoom";

export type HighlightRole = "target" | "anchor" | "source";
export interface Highlight {
    id: string;
    role: HighlightRole;
    /** number drawn on the outline; matches the chip in the chat bubble */
    badge?: string;
}
export type Rect = { left: number; top: number; width: number; height: number };
/** injectable so jsdom tests (where every rect is zeros) can supply geometry */
export type Measure = (el: Element) => Rect;
const defaultMeasure: Measure = (el) => el.getBoundingClientRect();
/** an element's line boxes when it wraps; injectable like Measure */
export type MeasureLines = (el: Element) => Rect[] | null;

/**
 * A link (or any inline element) that wraps onto two lines: one box per line, so the
 * outline covers the element and not the lines' full width, which is most of the
 * sentence (Yotam, 2026-09-27). Null for anything that is one box: a block, or an
 * inline on one line. Fragments on the same line (a nested inline) join into one.
 */
export const defaultLines: MeasureLines = (el) => {
    if (getComputedStyle(el).display !== "inline") return null;
    const lines: Rect[] = [];
    for (const r of el.getClientRects()) {
        if (!r.width || !r.height) continue;
        const same = lines.find(
            (l) => r.top < l.top + l.height && r.bottom > l.top,
        );
        if (!same) {
            lines.push({
                left: r.left,
                top: r.top,
                width: r.width,
                height: r.height,
            });
            continue;
        }
        const right = Math.max(same.left + same.width, r.right);
        const bottom = Math.max(same.top + same.height, r.bottom);
        same.left = Math.min(same.left, r.left);
        same.top = Math.min(same.top, r.top);
        same.width = right - same.left;
        same.height = bottom - same.top;
    }
    return lines.length > 1 ? lines : null;
};

const LAYER_Z = "2147483645"; // under the minimap (…646) and the popover (…647)
/** pointer cues follow the pointer over the page and its highlights; the chat stays
 *  on top of them (the builder's call: the chat is never covered) */
const POINTER_CUE_Z = "2147483646";
const CLASS = "unilens-hl";

let layer: HTMLDivElement | null = null;
/** "Invert": white drawn here is blended by difference with the page under it; a
 *  layer of its own, under the main one (so the numbers stay as they are), because
 *  the main layer is a stacking context and would blend only with itself */
let invertLayer: HTMLDivElement | null = null;
let styleEl: HTMLStyleElement | null = null;
let liveRegion: HTMLDivElement | null = null;
interface Drawn {
    el: Element;
    box: HTMLDivElement;
    role: HighlightRole;
    badge?: string;
    /** the look the box's decorations were built for; rebuilt when it changes */
    decoKey?: string;
    /** on the page, the number sits in the layer above every outline (a box is its
     *  own layer, so a number inside it would sit under a neighbour's band) */
    badgeEl?: HTMLDivElement;
    /** where its number sits beside the box, chosen once where it covers no text */
    badgeSide?: BadgeSide;
    /** its corner number's rect this frame (client px), for the numbers after it */
    cornerAt?: { x: number; y: number; w: number; h: number };
    /** a wrapped inline element's lines after the first (`box` outlines the first
     *  and carries the badge); empty for anything drawn as one box */
    lines: { box: HTMLDivElement; decoKey?: string }[];
}
let boxes: Drawn[] = [];
let cueHost: HTMLDivElement | null = null;
/** one cue element per outlined element, kept across frames so a focused edge
 *  button keeps focus while the page scrolls */
const cueEls = new Map<Drawn, { el: HTMLElement; sig: string }>();
/** each outlined element's box as of the last full render; pointer moves reuse it */
let lastRects = new Map<Drawn, ClientRect>();
/** what was outlined in that render: the element's lines, or its one box */
let lastParts = new Map<Drawn, ClientRect[]>();
/** last pointer position, for the pointer cue; null until the mouse moves */
let pointer: { x: number; y: number } | null = null;
let dimBox: HTMLDivElement | null = null;
let measure: Measure = defaultMeasure;
let measureLines: MeasureLines = defaultLines;

const clearedListeners = new Set<() => void>();
/** the popover's pressed buttons follow the outline: Escape, a new capture, or the
 *  last outlined element leaving the page clears it */
export function onHighlightsCleared(cb: () => void): () => void {
    clearedListeners.add(cb);
    return () => clearedListeners.delete(cb);
}

// ── current-capture guard ────────────────────────────────────────────────────
// The outline always belongs to the latest question on the current capture: a
// locate answer that lands after a newer capture, or after a newer question, is
// dropped here, the one place every highlight is drawn.
let currentCapture: string | null = null;
let issued = 0;

/** main.tsx calls this right after uploadCapture returns (the id exists only then) */
export function setCurrentCapture(id: string | null) {
    currentCapture = id;
}

export const getCurrentCapture = () => currentCapture;

/** locate.ts mints one per request; only the latest may draw */
export function nextToken(): number {
    return ++issued;
}

/** the latest token, not a new one: for an outline that must not make a question
 *  already on its way stale */
export const latestToken = (): number => issued;

/** this capture and request are still the latest: nothing newer was asked or clicked */
export const isLatest = (captureId: string, token: number) =>
    captureId === currentCapture && token === issued;

export const hasHighlight = () => boxes.length > 0;

// ── announcements: this module is the live region's only writer ──────────────
let flip = false;
export function announce(text: string) {
    if (getSettings().autoRead) return; // TTS is speaking; one audio channel
    if (!liveRegion) {
        liveRegion = document.createElement("div");
        liveRegion.setAttribute("role", "status");
        liveRegion.setAttribute("aria-live", "polite");
        Object.assign(liveRegion.style, {
            position: "fixed",
            width: "1px",
            height: "1px",
            overflow: "hidden",
            clipPath: "inset(50%)",
            whiteSpace: "nowrap",
        });
        document.documentElement.appendChild(liveRegion);
    }
    // identical text twice is not re-announced; a toggled zero-width space makes it new
    flip = !flip;
    liveRegion.textContent = text + (flip ? String.fromCharCode(0x200b) : "");
}

// ── Escape: single owner ─────────────────────────────────────────────────────
// One window listener decides once per keypress and performs the whole result,
// so the outcome never depends on which listener happened to register first.
// Bubble phase, no propagation control: the host sees every Escape it always saw.
let popoverClose: (() => void) | null = null;

/** ChatPopover registers its close on mount and unregisters on unmount */
export function registerPopoverClose(fn: () => void): () => void {
    popoverClose = fn;
    return () => {
        if (popoverClose === fn) popoverClose = null;
    };
}

/** a question on screen ("start a new conversation?") takes Escape first, whatever
 *  the order: it answers no, and nothing else happens */
/** Escape's owners, newest last: a claim released hands Escape back to the one beneath */
const escapeClaims: (() => void)[] = [];
export function claimEscape(fn: () => void): () => void {
    escapeClaims.push(fn);
    return () => {
        const i = escapeClaims.lastIndexOf(fn);
        if (i >= 0) escapeClaims.splice(i, 1);
    };
}

export function escapeAction(): "clear" | "close" | "both" | "none" {
    const hl = hasHighlight();
    const pop = popoverClose !== null;
    switch (getSettings().escapeOrder) {
        case "both":
            return hl || pop ? "both" : "none";
        case "popover":
            return pop ? "close" : hl ? "clear" : "none";
        default:
            return hl ? "clear" : pop ? "close" : "none";
    }
}

function onKey(e: KeyboardEvent) {
    if (e.key !== "Escape") return;
    const claim = escapeClaims.at(-1);
    if (claim) return claim();
    const a = escapeAction();
    if (a === "clear" || a === "both") clearHighlights();
    if (a === "close" || a === "both") popoverClose?.();
}

let installed = false;
export function init() {
    if (installed) return;
    installed = true;
    window.addEventListener("keydown", onKey);
    // the pointer cue needs to know where the mouse is before the first highlight
    window.addEventListener(
        "mousemove",
        (e) => {
            pointer = { x: e.clientX, y: e.clientY };
        },
        { passive: true, capture: true },
    );
    // a dialog closing (the settings panel): what was sampled while it was open is
    // measured again on the page as it is now (the QA re-run, 2026-10-12)
    document.addEventListener("close", resampleHighlights, true);
}

/** everything outlined is measured again on the page as it is now: a dialog over it
 *  closed (the settings panel unmounts its dialog without closing it, so it says so) */
export function resampleHighlights() {
    sampledGen++;
    scheduleRelay();
}

/** what is under each outlined element now, noted just before a modal (the settings
 *  panel) makes the page inert: a choice made in it is judged against the page,
 *  whatever the mode was before (Off measures nothing) */
export function noteWhatIsUnder() {
    if (!boxes.length || modalOpen()) return;
    const look = currentLook();
    const w = bandWidth();
    for (const entry of boxes) {
        if (!entry.el.isConnected) continue;
        const r = boxOf(entry.el, measure);
        if (isEmptyBox(r)) continue;
        const outline = drawnOutline(look, Boolean(entry.badge));
        const band = outline === "band" ? 3 * w : 2 * w;
        pageUnder.set(entry, {
            bg: sampleBackgrounds(r, OUTLINE_OFFSET + band / 2, {
                el: entry.el,
            }),
            r,
        });
    }
}

// ── rendering ────────────────────────────────────────────────────────────────
function ensureLayer() {
    if (layer) return layer;
    layer = document.createElement("div");
    layer.id = "unilens-highlight-layer";
    Object.assign(layer.style, {
        position: "fixed",
        left: "0",
        top: "0",
        width: "0",
        height: "0",
        pointerEvents: "none",
        zIndex: LAYER_Z,
    });
    layer.setAttribute("data-unilens-layer", "");
    document.documentElement.appendChild(layer);
    if (!styleEl) {
        styleEl = document.createElement("style");
        styleEl.textContent = `
/* the pulse (hlPulse): a ring between black rims, so it reads on any page, growing
   out from the highlight and fading; a few times, or for as long as it shows */
[data-unilens-layer] .${CLASS}[data-pulse]::after { content: ""; position: absolute; inset: -4px; border-radius: 8px; border: 4px solid var(--ul-pulse, #ffef26); box-shadow: 0 0 0 2px #000, inset 0 0 0 2px #000; opacity: 0; pointer-events: none; animation: ${CLASS}-pulse 1.6s ease-out ${PULSES}; }
[data-unilens-layer] .${CLASS}[data-pulse="always"]::after { animation-iteration-count: infinite; }
@keyframes ${CLASS}-pulse { from { inset: -4px; opacity: 1; } 55% { opacity: 1; } to { inset: -${PULSE_REACH}px; opacity: 0; } }
@media (prefers-reduced-motion: reduce) { [data-unilens-layer] .${CLASS}[data-pulse]::after { animation: none; } }
@media (forced-colors: active) {
  [data-unilens-layer] .${CLASS}[data-pulse]::after { forced-color-adjust: none; border-color: CanvasText; box-shadow: none }
  [data-unilens-layer] .${CLASS}-deco { forced-color-adjust: none; background: CanvasText !important; stroke: CanvasText !important }
  [data-unilens-layer] .${CLASS}-deco path { stroke: CanvasText !important }
  [data-unilens-layer] .${CLASS}-cue { forced-color-adjust: none }
  [data-unilens-layer] .${CLASS}[data-outline="none"] { outline: 3px solid CanvasText !important }
  [data-unilens-layer] .${CLASS} { forced-color-adjust: none; border-color: Canvas !important; outline-color: CanvasText !important; background: transparent !important; box-shadow: none !important }
  [data-unilens-layer] .${CLASS}-dim { display: none !important }
  [data-unilens-layer] .${CLASS}-badge { forced-color-adjust: none; background: CanvasText !important; color: Canvas !important; border-color: Canvas !important }
  [data-unilens-invert] { display: none !important }
  [data-unilens-layer] .${CLASS}[data-plain] { outline: 3px solid CanvasText !important }
}`;
        document.head.appendChild(styleEl);
    }
    return layer;
}

/** the layer the highlights are drawn in, made if need be: the lasting click marks
 *  are drawn in it too, between the outlines and the numbers */
export const highlightLayer = (): HTMLDivElement => ensureLayer();

function ensureInvertLayer() {
    const main = ensureLayer();
    if (invertLayer?.isConnected) return invertLayer;
    invertLayer = document.createElement("div");
    invertLayer.id = "unilens-highlight-invert";
    Object.assign(invertLayer.style, {
        position: "fixed",
        left: "0",
        top: "0",
        width: "0",
        height: "0",
        pointerEvents: "none",
        zIndex: LAYER_Z,
        mixBlendMode: "difference",
    });
    invertLayer.setAttribute("data-unilens-invert", "");
    main.before(invertLayer);
    return invertLayer;
}

/** ring width per band in screen px: constant, or clamped to the zoom (research probe 2) */
function bandWidth(): number {
    const s = getSettings();
    if (!s.ringScale) return s.ringWidth;
    return Math.min(8, Math.max(3, s.ringWidth * getZoom().scale));
}

const currentLook = (): HighlightLook => lookFrom(getSettings());

/** the pulse: how many times "a few" is, and how far out the ring grows, px */
const PULSES = 3;
const PULSE_REACH = 28;
/** mark a drawn box to pulse (hlPulse), in the colour it is drawn in. The same
 *  value again leaves a running pulse alone; a new box pulses from the start */
function setPulse(box: HTMLElement, pulse: Settings["hlPulse"], color: string) {
    if (pulse === "off") {
        delete box.dataset.pulse;
        return;
    }
    box.dataset.pulse = pulse;
    box.style.setProperty("--ul-pulse", color);
}

const SVG_NS = "http://www.w3.org/2000/svg";

/** px from the element's edge to the box's edge, for the outline drawn */
function padFor(outline: string, w: number, look?: HighlightLook): number {
    if (outline === "ring") return OUTLINE_OFFSET + w;
    if (outline === "band") return OUTLINE_OFFSET + 3 * w;
    if (outline === "brackets") return OUTLINE_OFFSET + 2 * w;
    if (outline === "thin")
        return (
            OUTLINE_OFFSET + (look && linesAdapt(look) ? THIN_ADAPTED : THIN)
        );
    return OUTLINE_OFFSET;
}

/** the thin border and the ring's inner band take the adapted colour, or inverted
 *  are drawn in the twin (hlAdaptLine) */
const linesAdapt = (look: HighlightLook) =>
    look.colorMode !== "fixed" && getSettings().hlAdaptLine;

/** bracket corners as one path, inset by half the stroke so it stays inside the box */
function bracketPath(W: number, H: number, t: number): string {
    const L = Math.min(28, Math.max(12, 0.28 * Math.min(W, H)));
    const a = t / 2;
    return (
        `M${a} ${L + a}V${a}H${L + a}` +
        `M${W - L - a} ${a}H${W - a}V${L + a}` +
        `M${W - a} ${H - L - a}V${H - a}H${W - L - a}` +
        `M${L + a} ${H - a}H${a}V${H - L - a}`
    );
}

/** page badges wear the chat style, so the number on the page matches its chip */
const BADGE_LOOK: Record<string, Partial<CSSStyleDeclaration>> = {
    assistant: {
        background: "#2563eb",
        color: "#fff",
        border: "2px solid #fff",
        borderRadius: "12px",
    },
    audioGuide: {
        background: "#111",
        color: "#fff",
        border: "2px solid #fff",
        borderRadius: "12px",
    },
    station: {
        background: "#fff",
        color: "#111",
        border: "3px solid #0079c2",
        borderRadius: "4px",
    },
};

/** the thick band: how much of its colour covers what is under it, and its edges
 *  (dark enough to show a light colour on white, light enough to read text under) */
const BAND_ALPHA = 0.6;
/** the glow's colour over what is next to the source: dark text under it keeps 5:1
 *  (0.35 over white with #ffd400; 0.55 gave 2.9:1) */
const GLOW_ALPHA = 0.35;
const BAND_EDGE = "rgba(0, 0, 0, 0.7)";
/** the thin border's width, px (a dark line with a light edge, on any page) */
const THIN = 2;
/** the thin border drawn in the adapted colour (hlAdaptLine): wider, to carry it */
const THIN_ADAPTED = 3;
/** the badge at each size: its height, font size and how far it sits out, px */
const BADGE_SIZE = {
    small: { h: 24, font: 14, off: 14 },
    medium: { h: 32, font: 19, off: 18 },
    large: { h: 42, font: 25, off: 23 },
} as const;

/** how much a page number grows with UniLens's page zoom (hlBadgeZoom): as the text
 *  does, in tenths (a smooth zoom rebuilds it a few times, not every frame), never
 *  smaller than its size at 100% */
const badgeZoom = () =>
    getSettings().hlBadgeZoom
        ? Math.max(1, Math.round(getZoom().scale * 10) / 10)
        : 1;

function makeBadge(
    text: string,
    size: keyof typeof BADGE_SIZE = "small",
    scale = 1,
): HTMLDivElement {
    const style = getSettings().chatStyle;
    // station codes read "U1", like the chips; a folded pair reads "1·2" (or "U1·U2")
    const badge = numberLike(
        text
            .split("·")
            .map((t) => (style === "station" ? `U${t}` : t))
            .join("·"),
        size,
        scale,
    );
    badge.className = `${CLASS}-badge`;
    return badge;
}

/** a number in the page badges' look, at one of their sizes, with its text as given
 *  (the click marks' "P1" wears it too, Yotam 2026-10-12) */
export function numberLike(
    text: string,
    size: keyof typeof BADGE_SIZE = "small",
    /** times its size (the page zoom, hlBadgeZoom) */
    scale = 1,
): HTMLDivElement {
    const z = {
        h: Math.round(BADGE_SIZE[size].h * scale),
        font: Math.round(BADGE_SIZE[size].font * scale),
        off: Math.round(BADGE_SIZE[size].off * scale),
    };
    const style = getSettings().chatStyle;
    const badge = document.createElement("div");
    badge.textContent = text;
    Object.assign(
        badge.style,
        {
            position: "absolute",
            left: `-${z.off}px`,
            top: `-${z.off}px`,
            minWidth: `${z.h}px`,
            height: `${z.h}px`,
            padding: `0 ${Math.round(z.h / 5)}px`,
            boxSizing: "border-box",
            font: `700 ${z.font}px/${z.h - 4}px system-ui, sans-serif`,
            textAlign: "center",
            // above every outline, also a neighbour's drawn after it
            zIndex: "1",
        },
        BADGE_LOOK[style] ?? BADGE_LOOK.assistant,
    );
    // a round badge stays round at every size
    if (badge.style.borderRadius === "12px")
        badge.style.borderRadius = `${z.h / 2}px`;
    return badge;
}

/** (re)build a box's children for the current look: badge, brackets, underline bar */
function decorate(
    entry: Pick<Drawn, "box" | "badge" | "decoKey" | "badgeEl">,
    look: HighlightLook,
    outline: string,
    w: number,
    part: Part = "all",
) {
    const layer = entry.box.parentElement;
    const onPage = Boolean(layer?.hasAttribute("data-unilens-layer"));
    // a preview's numbers stay their size: only the page is zoomed
    const scale = onPage ? badgeZoom() : 1;
    const key = `${outline}|${look.badges}|${look.badgeSize}|${look.badgePos}|${look.color}|${w}|${getSettings().chatStyle}|${part}|${scale}`;
    if (entry.decoKey === key) return;
    entry.decoKey = key;
    entry.box.replaceChildren();
    entry.badgeEl?.remove();
    entry.badgeEl = undefined;
    (entry as { badgeSide?: BadgeSide }).badgeSide = undefined;
    if (look.badges && entry.badge && part !== "tint") {
        const badge = makeBadge(entry.badge, look.badgeSize, scale);
        if (layer && onPage) {
            // placed by paintBox, above every box
            badge.style.position = "fixed";
            // over the lasting click marks too (z-index 2 here, clickMarks.ts): a
            // source's number is never covered
            badge.style.zIndex = "3";
            badge.style.pointerEvents = "none";
            layer.appendChild(badge);
            entry.badgeEl = badge;
        } else entry.box.appendChild(badge);
    }
    // inverted, the strokes are drawn in the twin alone, white and without the edge
    if (part === "plain") return;
    const tint = part === "tint";
    if (outline === "brackets") {
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("class", `${CLASS}-brackets`);
        Object.assign(svg.style, {
            position: "absolute",
            left: "0",
            top: "0",
            width: "100%",
            height: "100%",
            overflow: "visible",
        });
        const strokes: [string, number][] = tint
            ? [["#fff", 2 * w]]
            : [
                  [EDGE, 2 * w + 2],
                  [look.color, 2 * w],
              ];
        for (const [stroke, width] of strokes) {
            const path = document.createElementNS(SVG_NS, "path");
            path.setAttribute("class", `${CLASS}-deco`);
            path.setAttribute("fill", "none");
            path.setAttribute("stroke", stroke);
            path.setAttribute("stroke-width", String(width));
            path.setAttribute("stroke-linecap", "square");
            svg.appendChild(path);
        }
        entry.box.appendChild(svg);
    }
    if (outline === "underline") {
        const bar = document.createElement("div");
        bar.className = `${CLASS}-deco`;
        Object.assign(bar.style, {
            position: "absolute",
            left: "0",
            right: "0",
            top: "100%",
            height: `${2 * w + 2}px`,
            background: tint ? "#fff" : look.color,
            outline: tint ? "none" : `1px solid ${EDGE}`,
        });
        entry.box.appendChild(bar);
    }
}

/**
 * One outline box around `r` (client px) in `look`: the drawing every highlight uses,
 * and the only one, so anything that should look like a highlight borrows it.
 */
type BadgeSide = "left" | "above" | "right" | "below" | "inside" | "corner";
/** in this order; "inside" (the element's own top-right corner) when every side has
 *  text, and only where the element has none there either */
const BADGE_SIDES: BadgeSide[] = ["left", "above", "right", "below", "inside"];
/** the gap between a number and its box, px */
const BADGE_GAP = 2;

/** the number's top-left, for a box (client px) and a side: outside the box, so it
 *  never covers the element's own text (Yotam, 2026-10-10: at medium and large the
 *  corner badge reached into it) */
function badgeAt(
    b: { left: number; top: number; right: number; bottom: number },
    h: number,
    w: number,
    side: BadgeSide,
): { x: number; y: number } {
    if (side === "left") return { x: b.left - BADGE_GAP - w, y: b.top };
    if (side === "above") return { x: b.left, y: b.top - BADGE_GAP - h };
    if (side === "right") return { x: b.right + BADGE_GAP, y: b.top };
    if (side === "below") return { x: b.left, y: b.bottom + BADGE_GAP };
    if (side === "inside")
        return {
            x: b.right - OUTLINE_OFFSET - w,
            y: b.top + OUTLINE_OFFSET,
        };
    // nowhere free: outside the box's corner, overlapping only its margin
    return { x: b.left - w + OUTLINE_OFFSET, y: b.top - h + OUTLINE_OFFSET };
}

/** page text under a rectangle (client px): a 3×3 grid of points, each asked of the
 *  page; a point counts when a letter is at it or within a few px on its line (so a
 *  point on a space between words counts too) */
function textHits(x: number, y: number, w: number, h: number): number {
    const doc = document as Document & {
        caretRangeFromPoint?: (x: number, y: number) => Range | null;
    };
    if (!doc.caretRangeFromPoint) return 0;
    const NEAR = 4;
    let hits = 0;
    for (const fx of [0.2, 0.5, 0.8])
        for (const fy of [0.25, 0.5, 0.75]) {
            const px = x + w * fx;
            const py = y + h * fy;
            const r = doc.caretRangeFromPoint(px, py);
            const node = r?.startContainer;
            if (!r || !node || node.nodeType !== Node.TEXT_NODE) continue;
            if (node.parentElement?.closest("[data-unilens-layer], .ul-chat"))
                continue;
            const text = node.textContent ?? "";
            for (const k of [
                r.startOffset - 1,
                r.startOffset,
                r.startOffset + 1,
            ]) {
                if (k < 0 || k >= text.length || !text[k].trim()) continue;
                const ch = document.createRange();
                ch.setStart(node, k);
                ch.setEnd(node, k + 1);
                const c = ch.getBoundingClientRect();
                if (
                    py >= c.top &&
                    py <= c.bottom &&
                    px >= c.left - NEAR &&
                    px <= c.right + NEAR
                ) {
                    hits++;
                    break;
                }
            }
        }
    return hits;
}

/** textHits for a settings tile: the points of the same grid that fall on its own
 *  sample words, by their boxes (a tile out of view must place its number as in
 *  view) */
function stageTextHits(
    stage: Element,
    x: number,
    y: number,
    w: number,
    h: number,
): number {
    const words = [...stage.querySelectorAll(".s-word")]
        .filter((e) => !e.closest(".s-paint"))
        .map((e) => e.getBoundingClientRect());
    let hits = 0;
    for (const fx of [0.2, 0.5, 0.8])
        for (const fy of [0.25, 0.5, 0.75]) {
            const px = x + w * fx;
            const py = y + h * fy;
            if (
                words.some(
                    (r) =>
                        px >= r.left - 4 &&
                        px <= r.right + 4 &&
                        py >= r.top &&
                        py <= r.bottom,
                )
            )
                hits++;
        }
    return hits;
}

/** where each number on the page sits now (client px), so the next avoids them */
const badgeRects = new Map<
    object,
    { x: number; y: number; w: number; h: number }
>();

/** place a number beside its box: the first side that is in bounds and covers no
 *  text, kept while it stays in bounds; `origin` turns client px into its parent's */
function placeBadge(
    badge: HTMLElement,
    entry: { badgeSide?: BadgeSide; cornerAt?: Drawn["cornerAt"] },
    b: { left: number; top: number; right: number; bottom: number },
    bounds: { left: number; top: number; right: number; bottom: number },
    origin: { x: number; y: number },
    /** a preview's own px to client px (the page's are client px already) */
    client = { x: 0, y: 0, k: 1 },
    /** "corner": always the top-left corner, clear of the element (the default);
     *  "beside": the adaptive placement below */
    mode: "corner" | "beside" = "corner",
    /** the room the outline leaves round the element, px */
    pad = OUTLINE_OFFSET,
) {
    const w =
        badge.offsetWidth || Number.parseFloat(badge.style.minWidth) || 24;
    const h = Number.parseFloat(badge.style.height) || 24;
    // on the page, a number stays on its spot by its place and leaves the screen with
    // it (Yotam's try-out, 2026-10-12: numbers held at the screen's top edge while their
    // places were cut off there); session 1 slid it in at the edge (hlBadgeClamp).
    // A preview keeps its number inside its stage
    const page = !origin.x && !origin.y;
    const previewStage = page ? null : badge.closest(".s-stage, .s-page");
    const clamp = !page || getSettings().hlBadgeClamp;
    const slide = (v: number, lo: number, hi: number) =>
        clamp ? Math.min(Math.max(v, lo), hi) : v;
    if (mode === "corner") {
        // its bottom-right at the element's top-left: over the outline's room round
        // the element, never the element's text (Yotam, 2026-10-10)
        let x = slide(b.left + pad - w, bounds.left + 1, bounds.right - 1 - w);
        let y = slide(b.top + pad - h, bounds.top + 1, bounds.bottom - 1 - h);
        // a place drawn inside another one's outline can start at its corner
        // (hlFoldOuter off): its number takes the first free spot among steps to
        // the left, then the right, then the rows below, so each stays readable.
        // Free of the numbers placed before it this frame only, so nothing stale
        // moves one; a fixed order, so it never flips between spots. Page only
        const idx = boxes.indexOf(entry as Drawn);
        if (page && idx > 0 && !getSettings().hlFoldOuter) {
            const earlier = boxes
                .slice(0, idx)
                .flatMap((o) => (o.cornerAt ? [o.cornerAt] : []));
            const hits = (nx: number, ny: number) =>
                earlier.some(
                    (o) =>
                        nx < o.x + o.w &&
                        nx + w > o.x &&
                        ny < o.y + o.h &&
                        ny + h > o.y,
                );
            const inView = (nx: number, ny: number) =>
                nx >= bounds.left + 1 &&
                nx + w <= bounds.right - 1 &&
                ny >= bounds.top + 1 &&
                ny + h <= bounds.bottom - 1;
            const free = (nx: number, ny: number) =>
                inView(nx, ny) && !hits(nx, ny);
            const steps = [0];
            for (let k = 1; k <= idx; k++) steps.push(-k);
            for (let k = 1; k <= idx; k++) steps.push(k);
            // only a number on screen whose own spot is taken moves; one off
            // screen stays with its place (hlBadgeClamp off)
            const spot = (() => {
                if (!inView(x, y) || !hits(x, y)) return null;
                for (let row = 0; row <= idx; row++)
                    for (const k of steps) {
                        const nx = x + k * (w + BADGE_GAP);
                        const ny = y + row * (h + BADGE_GAP);
                        if (free(nx, ny)) return { nx, ny };
                    }
                return null;
            })();
            if (spot) {
                x = spot.nx;
                y = spot.ny;
            }
        }
        // a hidden number (its place collapsed) leaves its spot to the others
        entry.cornerAt =
            page && badge.style.display !== "none" ? { x, y, w, h } : undefined;
        entry.badgeSide = "corner";
        badge.dataset.side = "corner";
        badge.style.left = `${x - origin.x}px`;
        badge.style.top = `${y - origin.y}px`;
        return;
    }
    /** beside the box on its side, slid along that side to stay in bounds */
    const at = (side: BadgeSide) => {
        const p = badgeAt(b, h, w, side);
        if (side === "left" || side === "right")
            p.y = slide(p.y, bounds.top + 1, bounds.bottom - 1 - h);
        else if (side === "above" || side === "below")
            p.x = slide(p.x, bounds.left + 1, bounds.right - 1 - w);
        return p;
    };
    const fits = (side: BadgeSide) => {
        const p = at(side);
        return (
            p.x >= bounds.left + 1 &&
            p.y >= bounds.top + 1 &&
            p.x + w <= bounds.right - 1 &&
            p.y + h <= bounds.bottom - 1
        );
    };
    /** another number already there (page numbers only: previews have one each) */
    const onAnother = (side: BadgeSide) => {
        if (origin.x || origin.y) return false;
        const p = at(side);
        for (const [other, o] of badgeRects)
            if (
                other !== entry &&
                p.x < o.x + o.w &&
                p.x + w > o.x &&
                p.y < o.y + o.h &&
                p.y + h > o.y
            )
                return true;
        return false;
    };
    // the corner is a stopgap (off-screen, or no room): chosen again each time.
    // Unclamped, a side chosen stays as its place leaves the screen: it is chosen
    // again only when the place is back and the side has no room
    const onScreen =
        b.right > bounds.left &&
        b.left < bounds.right &&
        b.bottom > bounds.top &&
        b.top < bounds.bottom;
    if (
        !entry.badgeSide ||
        entry.badgeSide === "corner" ||
        (!fits(entry.badgeSide) && (clamp || onScreen))
    ) {
        // the first side that covers no text and no other number; else the one that
        // covers the least text (the box's corner too), never another number
        let best: BadgeSide = "corner";
        let bestScore = Number.POSITIVE_INFINITY;
        for (const side of [...BADGE_SIDES, "corner"] as BadgeSide[]) {
            if (!fits(side)) continue;
            const p = at(side);
            // a preview counts its own sample's text, never the screen's (it may be
            // scrolled out of the panel's view: the QA check, 2026-10-12)
            const hit = previewStage
                ? stageTextHits.bind(null, previewStage)
                : textHits;
            const score =
                (onAnother(side) ? 100 : 0) +
                hit(
                    client.x + p.x * client.k,
                    client.y + p.y * client.k,
                    w * client.k,
                    h * client.k,
                );
            if (score < bestScore) {
                best = side;
                bestScore = score;
            }
            if (score === 0) break;
        }
        entry.badgeSide = best;
    }
    const p = at(entry.badgeSide);
    if (!origin.x && !origin.y) badgeRects.set(entry, { x: p.x, y: p.y, w, h });
    badge.dataset.side = entry.badgeSide;
    badge.style.left = `${p.x - origin.x}px`;
    badge.style.top = `${p.y - origin.y}px`;
}

/** a box drawn whole; or, inverted, split in two: "plain" keeps what is not in the
 *  colour (the black and white ring or border, the number) and "tint" draws the
 *  coloured parts in white in the difference layer, at the same place */
type Part = "all" | "plain" | "tint";

/** inverted, how much of the page under the fill and glow is inverted: a full
 *  inversion keeps text readable, a partial one greys it, so these stay low enough
 *  for black text on white to keep 5:1 (0.3 would leave 4:1) */
const INVERT_FILL_MAX = 0.25;
const INVERT_GLOW = 0.25;

/** each box's twin in the difference layer, while the look inverts */
const twins = new WeakMap<
    HTMLElement,
    { box: HTMLDivElement; decoKey?: string }
>();
/** a preview's twins sit beside its paint layer; each knows its box, so the twins of
 *  boxes a repaint threw away are swept */
const twinOwner = new WeakMap<HTMLElement, HTMLElement>();

/** a preview's twins whose boxes a repaint threw away */
function sweepTwins(paint: Element | null) {
    for (const t of paint?.parentElement?.querySelectorAll<HTMLElement>(
        ":scope > [data-tint]",
    ) ?? [])
        if (!twinOwner.get(t)?.isConnected) t.remove();
}

/** `box`'s twin, made where the difference blends with what is under it; null for a
 *  box drawn on its own (the click feedback's frame, animated and removed by its
 *  owner, which would leave a twin behind): that one keeps the colour */
function twinOf(box: HTMLDivElement) {
    const had = twins.get(box);
    if (had?.box.isConnected) return had;
    const paint = box.closest(".s-paint");
    if (!paint && box.parentElement !== layer) return null;
    const twin = document.createElement("div");
    twin.className = box.className;
    twin.dataset.tint = "";
    Object.assign(twin.style, {
        position: box.style.position || "absolute",
        boxSizing: "border-box",
        pointerEvents: "none",
        borderRadius: box.style.borderRadius || "4px",
    });
    if (paint) {
        // a preview: the paint layer is a stacking context, so the twin goes beside
        // it, over the sketch (and over its sample word, which sits at z-index 1)
        sweepTwins(paint);
        twin.style.mixBlendMode = "difference";
        twin.style.zIndex = "1";
        paint.before(twin);
    } else {
        twin.style.position = "fixed";
        ensureInvertLayer().appendChild(twin);
    }
    twinOwner.set(twin, box);
    const entry = { box: twin };
    twins.set(box, entry);
    return entry;
}

function dropTwin(box: HTMLElement) {
    twins.get(box)?.box.remove();
    twins.delete(box);
}

/** remove a box and its twin */
function removeBox(box: HTMLElement) {
    box.remove();
    dropTwin(box);
}

/** a box in `look`: whole, or split into its plain part and its inverted twin */
function paintParts(
    entry: Pick<Drawn, "box" | "badge" | "decoKey" | "badgeEl" | "badgeSide">,
    r: { left: number; top: number; width: number; height: number },
    look: HighlightLook,
    outline: string,
    w: number,
) {
    const twin = look.colorMode === "invert" ? twinOf(entry.box) : null;
    if (!twin) {
        dropTwin(entry.box);
        paintBox(entry, r, look, outline, w);
        return;
    }
    paintBox(entry, r, look, outline, w, "plain");
    twin.box.style.display = entry.box.style.display;
    paintBox(twin, r, look, outline, w, "tint");
}

function paintBox(
    entry: Pick<Drawn, "box" | "badge" | "decoKey" | "badgeEl" | "badgeSide">,
    r: { left: number; top: number; width: number; height: number },
    look: HighlightLook,
    outline: string,
    w: number,
    part: Part = "all",
) {
    const box = entry.box;
    const pad = padFor(outline, w, look);
    // forced colours drop fill, glow and backdrop: an outline-less look needs a ring there
    box.dataset.outline = outline;
    decorate(entry, look, outline, w, part);
    const band = outline === "band" ? 3 * w : outline === "ring" ? w : 0;
    const tint = part === "tint";
    const plain = part === "plain";
    // inverted, the coloured parts are in the twin, which forced colours hide: this
    // box then draws an outline of its own (the forced-colours styles)
    if (plain) box.dataset.plain = "";
    else delete box.dataset.plain;
    const shadows = [
        outline === "band" && part === "all"
            ? `inset 0 0 0 1px ${BAND_EDGE}`
            : "",
        // see-through too: text next to a source stays readable under its glow
        look.glow && !plain
            ? `${GLOW_SHADOW[look.glowSize]} ${tint ? `rgba(255,255,255,${look.glowAlpha ?? INVERT_GLOW})` : colorWithAlpha(look.color, look.glowAlpha ?? GLOW_ALPHA)}`
            : "",
    ].filter(Boolean);
    // with Adaptive color on, the thin border and the ring's inner band are drawn
    // in the adapted colour with a black edge, so the colour shows on any background
    // (Yotam's try-out, 2026-10-12: on a dark section they were black, and only the
    // faint glow carried the colour). Session 1 kept them black and white
    const lineColor = !tint && !plain && linesAdapt(look) ? look.color : null;
    // inverted, the lines too when they follow the adaptation (the spec of
    // 2026-10-12: the opposite of what is behind, never the chosen colour): the twin
    // draws them in white and this box keeps their black edge. Otherwise the twin
    // keeps the ring's and border's room, unpainted
    const invertLines = (tint || plain) && linesAdapt(look);
    const edged = Boolean(lineColor) || (plain && invertLines);
    const bandColor = tint
        ? outline === "ring" && !invertLines
            ? "transparent"
            : "#fff"
        : plain && (outline === "band" || invertLines)
          ? "transparent"
          : outline === "ring"
            ? (lineColor ?? RING.inner)
            : colorWithAlpha(look.color, BAND_ALPHA);
    Object.assign(box.style, {
        left: `${r.left - pad}px`,
        top: `${r.top - pad}px`,
        width: `${r.width + 2 * pad}px`,
        height: `${r.height + 2 * pad}px`,
        // real strokes, not shadows, so forced colours keep them
        // the band is see-through, so text it crosses (a neighbour's) still shows
        border: band
            ? `${band}px solid ${bandColor}`
            : outline === "thin"
              ? lineColor
                  ? `${THIN_ADAPTED}px solid ${lineColor}`
                  : invertLines
                    ? `${THIN_ADAPTED}px solid ${tint ? "#fff" : "transparent"}`
                    : `${THIN}px solid ${tint ? "transparent" : EDGE}`
              : "0",
        outline: tint
            ? "none"
            : outline === "ring"
              ? `${w}px solid ${edged ? EDGE : RING.outer}`
              : outline === "band"
                ? // no outer edge: a dark line there would cross a neighbour's text
                  "none"
                : outline === "thin"
                  ? edged
                      ? `1.5px solid ${EDGE}`
                      : `1px solid ${RING.outer}`
                  : "none",
        outlineOffset: "0",
        background:
            look.fill && !plain
                ? tint
                    ? `rgba(255,255,255,${Math.min(INVERT_FILL_MAX, look.fillAlpha)})`
                    : colorWithAlpha(look.color, look.fillAlpha)
                : "transparent",
        boxShadow: shadows.length ? shadows.join(", ") : "none",
    });
    const outer = {
        left: r.left - pad,
        top: r.top - pad,
        right: r.left + r.width + pad,
        bottom: r.top + r.height + pad,
    };
    if (entry.badgeEl) {
        // on the page: fixed, beside the box, on-screen
        entry.badgeEl.style.display = box.style.display;
        placeBadge(
            entry.badgeEl,
            entry,
            outer,
            {
                left: 0,
                top: 0,
                right: window.innerWidth,
                bottom: window.innerHeight,
            },
            { x: 0, y: 0 },
            undefined,
            look.badgePos,
            pad,
        );
    } else {
        // a preview: inside the box, placed the same way within its stage
        const inBox = box.querySelector<HTMLElement>(`.${CLASS}-badge`);
        const stage = box.closest(".s-stage") ?? box.parentElement;
        if (inBox && stage) {
            const sr = stage.getBoundingClientRect();
            const br = box.getBoundingClientRect();
            // the box's rect in client px may be scaled (a thumbnail); work in its own px
            const k =
                br.width && box.offsetWidth ? br.width / box.offsetWidth : 1;
            const toLocal = (v: number, o: number) => (v - o) / k;
            placeBadge(
                inBox,
                entry,
                {
                    left: toLocal(br.left, sr.left),
                    top: toLocal(br.top, sr.top),
                    right: toLocal(br.right, sr.left),
                    bottom: toLocal(br.bottom, sr.top),
                },
                { left: 0, top: 0, right: sr.width / k, bottom: sr.height / k },
                { x: toLocal(br.left, sr.left), y: toLocal(br.top, sr.top) },
                { x: sr.left, y: sr.top, k },
                look.badgePos,
                pad,
            );
        }
    }
    for (const path of box.querySelectorAll("path"))
        path.setAttribute(
            "d",
            bracketPath(r.width + 2 * pad, r.height + 2 * pad, 2 * w),
        );
}

/**
 * Draw `box` around `r` (client px) exactly as a highlight in the current look (or
 * `look`) would be drawn: the click feedback's frame, before the answer exists, and
 * the settings panel's previews. A badge only when given one. Unless a backdrop is
 * drawn beside it, an outline-less look shows its fill or glow; with neither, the
 * two-band ring, as a highlight on its own would.
 */
export function paintOutline(
    box: HTMLDivElement,
    r: { left: number; top: number; width: number; height: number },
    {
        look = currentLook(),
        badge,
        withBackdrop = false,
    }: { look?: HighlightLook; badge?: string; withBackdrop?: boolean } = {},
): string {
    // nothing else would show it (no number here, no fill, glow or backdrop): the ring
    let outline = drawnOutline(look, Boolean(badge));
    if (
        outline === "none" &&
        !look.fill &&
        !look.glow &&
        !withBackdrop &&
        !(look.badges && badge)
    )
        outline = "ring";
    box.style.boxSizing = "border-box";
    box.style.borderRadius = "4px";
    box.style.pointerEvents = "none";
    // a repaint threw the last boxes away: their twins go too, whatever the look now
    sweepTwins(box.closest(".s-paint"));
    const w = bandWidth();
    const entry = { box, badge };
    paintParts(entry, r, look, outline, w);
    // the colour it is drawn in: the look's, or the one adapted to what is under it
    if (!measures(look)) return look.color;
    // the colour for what is under it: measured where the box now is on screen (a
    // preview may be scaled), then drawn again in it
    const b = box.getBoundingClientRect();
    if (!b.width || !box.offsetWidth) return look.color;
    const k = b.width / box.offsetWidth;
    const pad = padFor(outline, w, look) * k;
    const root = box.getRootNode();
    const inner = {
        left: b.left + pad,
        top: b.top + pad,
        width: b.width - 2 * pad,
        height: b.height - 2 * pad,
    };
    const where = root instanceof ShadowRoot ? root : document;
    // a preview (the settings panel hangs off <html> too) reads its own stage, by
    // the geometry of its own parts, never the screen: a tile scrolled out of the
    // panel's view must look as it does in view (the QA check, 2026-10-12)
    const stage = box.closest(".s-stage, .s-page");
    const skip = stage
        ? (e: Element) => !stage.contains(e)
        : (e: Element) => !isPageElement(e);
    const stack = stage
        ? (x: number, y: number) => stagePartsAt(stage, x, y)
        : (x: number, y: number) => where.elementsFromPoint(x, y);
    // the text it outlines: the innermost element with text at its middle
    const el = stack(
        inner.left + inner.width / 2,
        inner.top + inner.height / 2,
    ).find(
        (e) =>
            !skip(e) &&
            e !== document.body &&
            e !== document.documentElement &&
            Boolean(e.textContent?.trim()),
    );
    const got = colorUnder(inner, look, outline, w * k, {
        root: where,
        skip,
        el,
        ...(stage ? { stack, base: stageBase(stage) } : {}),
    });
    if (!got) return look.color;
    const lk = adaptedLook(look, got);
    if (lk.color !== look.color || lk.glowAlpha !== look.glowAlpha)
        paintParts(entry, r, lk, outline, w);
    return got.color;
}

/** a preview stage's parts at a client point, topmost first (later in the DOM is
 *  drawn over earlier), the stage itself last; never the painter's own boxes or their inverted twins */
function stagePartsAt(stage: Element, x: number, y: number): Element[] {
    const hits: Element[] = [];
    for (const e of [stage, ...stage.querySelectorAll("*")]) {
        if (e.closest(".s-paint, [data-tint]")) continue;
        const r = e.getBoundingClientRect();
        if (x >= r.left && x < r.right && y >= r.top && y < r.bottom)
            hits.push(e);
    }
    return hits.reverse();
}

/** what a preview stage lies on: the first opaque background round it */
function stageBase(stage: Element): RGBA {
    for (let e: Element | null = stage; e; e = e.parentElement) {
        const c = parseColor(getComputedStyle(e).backgroundColor);
        if (c && c.a >= 0.999) return c;
    }
    return { r: 255, g: 255, b: 255, a: 1 };
}

/** whether the look's colour depends on what is under each box */
const adapts = (look: HighlightLook) =>
    look.colorMode === "contrast" || look.colorMode === "near";
/** whether what is under each box is measured: for an adaptive colour, or (with
 *  hlAdaptLine) for a glow that must leave the text next to it readable in every
 *  mode (the spec of 2026-10-12) */
const measures = (look: HighlightLook) =>
    adapts(look) || (look.glow && getSettings().hlAdaptLine);

/** the colour to draw a box round `r` (client px) in, for what is under it; null
 *  when nothing under it could be seen (off-screen) */
function colorUnder(
    r: Rect,
    look: HighlightLook,
    outline: string,
    w: number,
    opts: Parameters<typeof sampleBackgrounds>[2] = {},
    known?: Backgrounds,
): (Adapted & { bg: Backgrounds }) | null {
    if (!measures(look)) return null;
    // under the band, or just beyond the element where a glow or ring would be
    const band = outline === "band" ? 3 * w : 2 * w;
    const bg = known ?? sampleBackgrounds(r, OUTLINE_OFFSET + band / 2, opts);
    const all = [...bg.edge, ...bg.inside];
    if (!all.length) return null;
    // the chosen colour, or the inverted one, kept: only the glow gives way
    if (look.colorMode === "fixed")
        return {
            bg,
            color: look.color,
            dark: false,
            // the fill is the person's own: only the glow is judged
            glowAlpha: glowFor(bg, look.color, GLOW_ALPHA, 0),
        };
    if (look.colorMode === "invert")
        return {
            bg,
            color: look.color,
            dark: false,
            glowAlpha: invertGlowFor(bg, INVERT_GLOW),
        };
    // what is round it is dark: a glow there may be stronger, and the colour is
    // chosen for the glow as it will be drawn (the text under it stays readable)
    // adaptBg "main": the colour is chosen for the element's main background alone,
    // not the worst case under its ring; the glow is still judged by what is really
    // next to it. Kept, not used: Yotam compared the two on the navy menu bar and
    // kept "under-ring" (2026-10-13; .local/studies/01-guidance-codesign/
    // session-2-screenshots/adaptive-dark/menu-bar-compare.png)
    const judged = getSettings().adaptBg === "main" ? mainBackground(bg) : bg;
    const seen = [...judged.edge, ...judged.inside];
    const dark =
        seen.reduce((n, c) => n + luminance(c), 0) / seen.length <
        DARK_LUMINANCE;
    const fillAlpha = look.fill ? look.fillAlpha : 0;
    // the line carries the colour (hlAdaptLine): the colour is chosen for the page
    // behind it, and the glow then gives way as far as the text next to it needs.
    // Session 1: the colour itself gave way to the glow's 35%
    const lines = getSettings().hlAdaptLine;
    const color = chooseColor(judged, {
        base: look.color,
        mode: look.colorMode,
        range: look.colorRange,
        fillAlpha,
        glowAlpha: look.glow && !lines ? GLOW_ALPHA : 0,
    });
    return {
        bg,
        color,
        dark,
        glowAlpha:
            look.glow && lines
                ? glowFor(bg, color, glowAlphaOver(dark), fillAlpha)
                : GLOW_ALPHA,
    };
}

/** an adapted colour, whether what is round it is dark, and the glow's strength */
type Adapted = { color: string; dark: boolean; glowAlpha: number };
/** below this mean relative luminance a background counts as dark (navy, charcoal) */
const DARK_LUMINANCE = 0.2;
/** the glow over a dark background (Yotam's try-out, 2026-10-12): stronger than over
 *  a light one, where it must leave dark text readable */
const DARK_GLOW_ALPHA = 0.6;

/** the look in its adapted colour, with the stronger glow on a dark background when
 *  the line follows the adaptation (hlAdaptLine) */
function adaptedLook(look: HighlightLook, got: Adapted): HighlightLook {
    return {
        ...look,
        color: got.color,
        glowAlpha: got.glowAlpha === GLOW_ALPHA ? undefined : got.glowAlpha,
    };
}

/** the glow's strength over a background, dark or light */
const glowAlphaOver = (dark: boolean) =>
    dark && getSettings().hlAdaptLine ? DARK_GLOW_ALPHA : GLOW_ALPHA;

/** each outlined element's colour as last measured, and when: re-measured at most
 *  every RESAMPLE_MS while the page moves, and once more after it stops, so a
 *  section scrolling under it, a carousel turning or an image loading is caught */
const RESAMPLE_MS = 200;
const sampled = new WeakMap<Drawn, { got: Adapted; at: number; key: string }>();
let resampleTimer = 0;
/** what was under each outlined element when the page last answered for itself (no
 *  modal over it), and where the element was then */
const pageUnder = new WeakMap<Drawn, { bg: Backgrounds; r: Rect }>();

/** raised when everything sampled must be measured again (a dialog closed) */
let sampledGen = 0;

/** a modal dialog is open over the page */
function modalOpen(): boolean {
    try {
        return document.querySelector(":modal") !== null;
    } catch {
        return false;
    }
}

/** `el` and its ancestors whose boxes hold a client point, innermost first: what is
 *  under a point near it, without asking the screen */
function ancestorsAt(el: Element, x: number, y: number): Element[] {
    const hits: Element[] = [];
    for (let e: Element | null = el; e; e = e.parentElement) {
        const r = e.getBoundingClientRect();
        if (x >= r.left && x < r.right && y >= r.top && y < r.bottom)
            hits.push(e);
    }
    // the root holds everything: what lies under all of it
    if (!hits.includes(document.documentElement))
        hits.push(document.documentElement);
    return hits;
}

function colorFor(
    entry: Drawn,
    r: Rect,
    look: HighlightLook,
    outline: string,
    w: number,
): Adapted {
    const had = sampled.get(entry);
    const key = `${sampledGen}|${getSettings().adaptBg}|${look.colorMode}|${look.colorRange}|${look.color}|${outline}|${look.fill}|${look.fillAlpha}|${look.glow}`;
    const now = performance.now();
    if (had && had.key === key && now - had.at < RESAMPLE_MS) {
        // a frame inside the interval: measure once more when it ends
        if (!resampleTimer)
            resampleTimer = window.setTimeout(() => {
                resampleTimer = 0;
                scheduleRelay();
            }, RESAMPLE_MS);
        return had.got;
    }
    // a modal open over the page (the settings panel) makes the page inert, and the
    // screen then answers with the dialog alone (the QA re-run, 2026-10-12): what was
    // under the element just before it opened, while it has not moved; otherwise its
    // own ancestors, by their boxes (an overlay or a sibling's backdrop is missed)
    const modal = modalOpen();
    const before = modal ? pageUnder.get(entry) : undefined;
    const still =
        before &&
        Math.abs(before.r.left - r.left) <= 1 &&
        Math.abs(before.r.top - r.top) <= 1 &&
        Math.abs(before.r.width - r.width) <= 1 &&
        Math.abs(before.r.height - r.height) <= 1;
    const measured = colorUnder(
        r,
        look,
        outline,
        w,
        {
            el: entry.el,
            ...(modal
                ? {
                      stack: (x: number, y: number) =>
                          ancestorsAt(entry.el, x, y),
                  }
                : {}),
        },
        still ? before.bg : undefined,
    );
    if (measured && !modal) pageUnder.set(entry, { bg: measured.bg, r });
    const got: Adapted = measured
        ? {
              color: measured.color,
              dark: measured.dark,
              glowAlpha: measured.glowAlpha,
          }
        : had?.key === key
          ? had.got
          : { color: look.color, dark: false, glowAlpha: GLOW_ALPHA };
    sampled.set(entry, { got, at: now, key });
    return got;
}

function render() {
    const look = currentLook();
    const w = bandWidth();
    const pulse = getSettings().hlPulse;
    const gone: typeof boxes = [];
    for (const entry of boxes) {
        const { el, box } = entry;
        if (!el.isConnected) {
            entry.cornerAt = undefined;
            gone.push(entry);
            continue;
        }
        const r = boxOf(el, measure);
        lastRects.set(entry, r);
        // collapsed since it was drawn (an accordion closed): hide, never park at (0, 0)
        box.style.display = isEmptyBox(r) ? "none" : "";
        // "None" leaves only the number; one without a number keeps the ring
        const outline = drawnOutline(look, Boolean(entry.badge));
        // the thick band goes round the whole element, never between its lines,
        // where it would cross its own text (Yotam, 2026-10-10)
        const parts = (!isEmptyBox(r) &&
            outline !== "band" &&
            measureLines(el)) || [r];
        lastParts.set(entry, parts);
        syncLines(entry, parts.length - 1);
        // an adaptive colour is the element's own, for what is under it now
        const lk =
            measures(look) && !isEmptyBox(r)
                ? adaptedLook(look, colorFor(entry, r, look, outline, w))
                : look;
        paintParts(entry, parts[0], lk, outline, w);
        for (const [i, l] of entry.lines.entries())
            paintParts(l, parts[i + 1], lk, outline, w);
        for (const b of [entry.box, ...entry.lines.map((l) => l.box)])
            setPulse(b, pulse, lk.color);
    }
    for (const g of gone) {
        removeBox(g.box);
        g.badgeEl?.remove();
        badgeRects.delete(g);
        for (const l of g.lines) removeBox(l.box);
        boxes.splice(boxes.indexOf(g), 1);
        lastRects.delete(g);
        lastParts.delete(g);
    }
    if (gone.length) {
        announce(chatText().hGone);
        syncMinimap(); // the minimap must not keep a detached target
        if (!boxes.length) for (const cb of clearedListeners) cb();
    }
    renderBackdrop(look);
    renderCues(look);
    if (!boxes.length) teardownSubscriptions();
}

/**
 * Dim or spotlight: one darkened layer over the viewport with a hole per outlined
 * element (an even-odd path), so several targets all stay bright; one inside another
 * is lit by the outer one's hole alone. The spotlight
 * blurs the layer's wrapper, which feathers the holes; the path overshoots the
 * viewport so the blur never lightens the screen's own edges.
 */
function renderBackdrop(look: HighlightLook) {
    const rects = boxes
        .flatMap((b) => lastParts.get(b) ?? [boxOf(b.el, measure)])
        .filter((r) => !isEmptyBox(r));
    if (look.backdrop === "none" || !rects.length) {
        dimBox?.remove();
        dimBox = null;
        return;
    }
    if (!dimBox) {
        dimBox = document.createElement("div");
        dimBox.className = `${CLASS}-dim`;
        Object.assign(dimBox.style, {
            position: "fixed",
            left: "0",
            top: "0",
            width: "100vw",
            height: "100vh",
            pointerEvents: "none",
        });
        ensureLayer().insertBefore(dimBox, layer?.firstChild ?? null); // under the boxes
    }
    paintBackdrop(
        dimBox,
        look.backdrop,
        rects,
        window.innerWidth,
        window.innerHeight,
    );
}

/**
 * The union of rectangles as disjoint ones: horizontal bands, each run carried down
 * while the next band has the same run. An even-odd path of them lights everywhere
 * any rectangle does, with no overlap darkened twice.
 */
export function unionRects(rs: ClientRect[]): ClientRect[] {
    const ys = [...new Set(rs.flatMap((r) => [r.top, r.top + r.height]))].sort(
        (a, b) => a - b,
    );
    const out: ClientRect[] = [];
    let open = new Map<string, ClientRect>();
    for (let i = 0; i + 1 < ys.length; i++) {
        const [y0, y1] = [ys[i], ys[i + 1]];
        const runs: [number, number][] = [];
        for (const r of rs
            .filter((r) => r.top <= y0 && r.top + r.height >= y1)
            .sort((a, b) => a.left - b.left)) {
            const last = runs.at(-1);
            if (last && r.left <= last[1])
                last[1] = Math.max(last[1], r.left + r.width);
            else runs.push([r.left, r.left + r.width]);
        }
        const next = new Map<string, ClientRect>();
        for (const [a, b] of runs) {
            const key = `${a},${b}`;
            const r = open.get(key) ?? {
                left: a,
                top: y0,
                width: b - a,
                height: 0,
            };
            if (!open.has(key)) out.push(r);
            r.height = y1 - r.top;
            next.set(key, r);
        }
        open = next;
    }
    return out;
}

/**
 * The backdrop's drawing in `host` (W×H px; where it sits is the caller's): the page's,
 * and the settings panel's previews, with a feather to their scale.
 */
export function paintBackdrop(
    host: HTMLElement,
    backdrop: "dim" | "spotlight",
    rects: ClientRect[],
    W: number,
    H: number,
    feather = SPOTLIGHT_FEATHER,
) {
    if (!host.firstElementChild) {
        const shade = document.createElement("div");
        Object.assign(shade.style, { position: "absolute", inset: "0" });
        host.appendChild(shade);
    }
    const spot = backdrop === "spotlight";
    const o = spot ? 3 * feather : 0;
    // the spotlight's holes are larger than their elements: the blur darkens their edge
    const room = spot ? SPOTLIGHT_ROOM * feather : 0;
    host.style.filter = spot ? `blur(${feather}px)` : "";
    const shade = host.firstElementChild as HTMLDivElement;
    Object.assign(shade.style, {
        left: `${-o}px`,
        top: `${-o}px`,
        width: `${W + 2 * o}px`,
        height: `${H + 2 * o}px`,
        background: `rgba(0,0,0,${BACKDROP_ALPHA[backdrop]})`,
    });
    // under even-odd an overlap of two holes is dark again (a link inside its lit
    // sentence, two lines of a wrapped link once the spotlight's room is added), so
    // the holes are cut as their union: a box inside another adds nothing, the same
    // box twice cuts one, and overlapping boxes light their overlap
    const holes = unionRects(
        rects.map((r) => ({
            left: r.left + o - room,
            top: r.top + o - room,
            width: r.width + 2 * room,
            height: r.height + 2 * room,
        })),
    )
        .map((r) => `M${r.left} ${r.top}h${r.width}v${r.height}h${-r.width}Z`)
        .join("");
    shade.style.clipPath = `path(evenodd, "M0 0H${W + 2 * o}V${H + 2 * o}H0Z${holes}")`;
}

type Pt = { x: number; y: number };
type View = { w: number; h: number };
type Avoid = { left: number; top: number; right: number; bottom: number };
/** a cue: its centre, the bearing it points along (radians, true from the centre to
 *  the target), and the target's centre, so it can be re-aimed wherever it moves */
export type Cue = {
    x: number;
    y: number;
    angle: number;
    tx: number;
    ty: number;
};

/** px a cue keeps clear of the viewport edge and of the chat popover */
const CUE_MARGIN = 8;
/** where a cue centre may sit: half a cue plus the margin in from each edge */
const cueInset = (size: number) => size / 2 + CUE_MARGIN;
/** least centre-to-centre distance between two cues */
const cueGap = (size: number) => (size * 13) / 12;

const bearing = (p: Pt, tx: number, ty: number) =>
    Math.atan2(ty - p.y, tx - p.x);

/** the rectangle a cue centre may occupy (a point when the view is smaller than a cue) */
function insetBox(view: View, m: number) {
    return {
        x0: Math.min(m, view.w / 2),
        x1: Math.max(view.w - m, view.w / 2),
        y0: Math.min(m, view.h / 2),
        y1: Math.max(view.h - m, view.h / 2),
    };
}

function clampTo(view: View, m: number, p: Pt): Pt {
    const b = insetBox(view, m);
    return {
        x: Math.min(b.x1, Math.max(b.x0, p.x)),
        y: Math.min(b.y1, Math.max(b.y0, p.y)),
    };
}

/** where the ray from the view's centre toward (tx, ty) meets the inset edge */
function edgePoint(view: View, m: number, tx: number, ty: number): Pt {
    const c = { x: view.w / 2, y: view.h / 2 };
    const dx = tx - c.x;
    const dy = ty - c.y;
    const sx =
        dx > 0 ? (view.w - m - c.x) / dx : dx < 0 ? (m - c.x) / dx : Infinity;
    const sy =
        dy > 0 ? (view.h - m - c.y) / dy : dy < 0 ? (m - c.y) / dy : Infinity;
    const k = Math.max(0, Math.min(sx, sy));
    if (!Number.isFinite(k)) return c; // the target sits at the centre
    return clampTo(view, m, { x: c.x + dx * k, y: c.y + dy * k });
}

/** the inset edge as a loop, clockwise from the top-left corner: s → point, point → s */
function edgeLoop(view: View, m: number) {
    const { x0, x1, y0, y1 } = insetBox(view, m);
    const W = x1 - x0;
    const H = y1 - y0;
    const P = 2 * (W + H);
    const at = (s: number): Pt => {
        let t = P ? ((s % P) + P) % P : 0;
        if (t < W) return { x: x0 + t, y: y0 };
        t -= W;
        if (t < H) return { x: x1, y: y0 + t };
        t -= H;
        if (t < W) return { x: x1 - t, y: y1 };
        t -= W;
        return { x: x0, y: y1 - t };
    };
    const of = (p: Pt): number => {
        const x = Math.min(x1, Math.max(x0, p.x));
        const y = Math.min(y1, Math.max(y0, p.y));
        const d = [y - y0, x1 - x, y1 - y, x - x0]; // to the top, right, bottom, left edge
        const e = d.indexOf(Math.min(...d));
        if (e === 0) return x - x0;
        if (e === 1) return W + (y - y0);
        if (e === 2) return W + H + (x1 - x);
        return 2 * W + H + (y1 - y);
    };
    return { at, of, P };
}

/**
 * Where a cue sits: on the inset screen edge toward the target, or on the circle
 * round the pointer, wherever that falls (a pointer cue is pinned to the pointer,
 * never to the page). `angle` is the true bearing from there to the target's centre.
 */
export function cuePosition(
    mode: "edge" | "pointer",
    target: ClientRect,
    view: View,
    from: Pt | null,
    radius: number,
    size: number,
): Cue {
    const tx = target.left + target.width / 2;
    const ty = target.top + target.height / 2;
    let p: Pt;
    if (mode === "pointer" && from) {
        const dx = tx - from.x;
        const dy = ty - from.y;
        const len = Math.hypot(dx, dy) || 1;
        p = {
            x: from.x + (dx / len) * radius,
            y: from.y + (dy / len) * radius,
        };
    } else p = edgePoint(view, cueInset(size), tx, ty);
    return { x: p.x, y: p.y, angle: bearing(p, tx, ty), tx, ty };
}

/**
 * Settle the cues, then aim each one at its target from wherever it ended up: a
 * move never skews an arrow. Positions are cue centres; the result is in the
 * input's order.
 *
 * Pointer cues are pinned to the pointer: each sits on the circle round it, and
 * cues that crowd one direction spread round the circle. Nothing else moves them,
 * not the view's edge and not the chat (`view` and `avoid` are ignored), so they
 * follow the pointer wherever it goes; near the chat they pass under it.
 * TODO: many arrows spread far round the circle; find a better way to show a crowd.
 *
 * Edge cues keep apart and out from under the chat popover: each slides along the
 * inset edge to the nearest free place.
 */
export function settleCues<C extends Cue>(
    cues: C[],
    mode: "edge" | "pointer",
    view: View,
    avoid: Avoid | null,
    from: Pt | null,
    radius: number,
    size: number,
): C[] {
    const gap = cueGap(size);
    const out: C[] = [...cues];
    const aim = (i: number, p: Pt) => {
        const c = cues[i];
        out[i] = { ...c, x: p.x, y: p.y, angle: bearing(p, c.tx, c.ty) };
    };

    if (mode === "pointer" && from) {
        const TAU = 2 * Math.PI;
        // least angle between neighbours on the circle so their centres are a gap apart
        const step = 2 * Math.asin(Math.min(1, gap / (2 * radius)));
        const sorted = cues
            .map((c, i) => ({ i, a: Math.atan2(c.ty - from.y, c.tx - from.x) }))
            .sort((p, q) => p.a - q.a);
        // start after the widest gap, so the pair that wraps round past ±π is spaced too
        let start = 0;
        let widest = -1;
        sorted.forEach((c, k) => {
            const next = sorted[(k + 1) % sorted.length];
            const g =
                (next.a - c.a + TAU) % TAU || (sorted.length > 1 ? 0 : TAU);
            if (g > widest) {
                widest = g;
                start = (k + 1) % sorted.length;
            }
        });
        const seq = sorted.map((_, k) => {
            const j = (start + k) % sorted.length;
            return {
                i: sorted[j].i,
                a: sorted[j].a + (k > 0 && j < start ? TAU : 0),
            };
        });
        for (let k = 1; k < seq.length; k++)
            if (seq[k].a - seq[k - 1].a < step) seq[k].a = seq[k - 1].a + step;
        for (const { i, a } of seq)
            aim(i, {
                x: from.x + Math.cos(a) * radius,
                y: from.y + Math.sin(a) * radius,
            });
        return out;
    }

    const m = cueInset(size);
    const half = size / 2 + CUE_MARGIN;
    const blocked = (p: Pt) =>
        !!avoid &&
        p.x + half > avoid.left &&
        p.x - half < avoid.right &&
        p.y + half > avoid.top &&
        p.y - half < avoid.bottom;
    const placed: Pt[] = [];
    const free = (p: Pt) =>
        !blocked(p) &&
        placed.every((q) => Math.hypot(p.x - q.x, p.y - q.y) >= gap - 1e-6);
    const loop = edgeLoop(view, m);
    /** the nearest place along the inset edge from `start` that passes `ok` */
    const slide = (start: Pt, ok: (p: Pt) => boolean): Pt | null => {
        const s0 = loop.of(start);
        const step = Math.max(2, size / 16);
        for (let d = 0; d <= loop.P / 2; d += step)
            for (const s of d ? [s0 + d, s0 - d] : [s0]) {
                const p = loop.at(s);
                if (ok(p)) return p;
            }
        return null;
    };
    // settle in order along the loop, so neighbours keep their order where they can;
    // each takes somewhere free, else clear of the chat at least, else where it was
    const order = cues
        .map((c, i) => ({ i, s: loop.of(c) }))
        .sort((p, q) => p.s - q.s);
    for (const { i } of order) {
        const p =
            slide(cues[i], free) ??
            slide(cues[i], (q) => !blocked(q)) ??
            cues[i];
        placed.push(p);
        aim(i, p);
    }
    return out;
}

/** the part of the page the user actually sees: the visual viewport under pinch zoom */
function visibleBounds() {
    const vv = window.visualViewport;
    return {
        x: vv?.offsetLeft ?? 0,
        y: vv?.offsetTop ?? 0,
        w: vv?.width ?? window.innerWidth,
        h: vv?.height ?? window.innerHeight,
    };
}

/**
 * A cue drawn in a 48-unit box scaled to the cue size, pointing right before it is
 * aimed: a bold arrowhead that fills most of the box, with the number disc at its
 * tail. The group turns round the box centre; the number is placed apart so it
 * stays upright. Every shape stays within 24 units of the centre at any turn.
 */
const CUE_BOX = 48;
const CUE_TAIL = 11; // the number disc's centre, units behind the box centre
export function cueSvg(color: string, num: string): string {
    const c = CUE_BOX / 2;
    return (
        `<svg width="100%" height="100%" viewBox="0 0 ${CUE_BOX} ${CUE_BOX}" aria-hidden="true" style="display:block">` +
        `<g><path d="M46 24 L18 7 L18 41 Z" fill="${color}" stroke="${EDGE}" stroke-width="2.5" stroke-linejoin="round"/>` +
        `<circle cx="${c - CUE_TAIL}" cy="${c}" r="10" fill="${EDGE}" stroke="${color}" stroke-width="2.5"/></g>` +
        `<text text-anchor="middle" dominant-baseline="central" font-family="system-ui, sans-serif" font-weight="700" font-size="13" fill="#fff">${num}</text></svg>`
    );
}

/** turn a cue's arrow to `angle` (radians) and keep its number upright on the tail disc */
export function aimCue(el: HTMLElement, angle: number) {
    const c = CUE_BOX / 2;
    el.querySelector("g")?.setAttribute(
        "transform",
        `rotate(${(angle * 180) / Math.PI} ${c} ${c})`,
    );
    const text = el.querySelector("text");
    text?.setAttribute("x", `${c - CUE_TAIL * Math.cos(angle)}`);
    text?.setAttribute("y", `${c - CUE_TAIL * Math.sin(angle)}`);
}

/**
 * Where the cues are drawn. Edge cues sit in the highlight layer, under the chat,
 * which they keep clear of. Pointer cues get their own layer on top of everything,
 * so the chat never covers one; it never takes a click, so the chat stays usable.
 */
function ensureCueHost(top: boolean): HTMLDivElement {
    if (cueHost && (cueHost.dataset.top === "") === top) return cueHost;
    // a mode change: the old host goes, and every cue is rebuilt in the new one
    cueHost?.remove();
    cueEls.clear();
    const host = document.createElement("div");
    host.className = `${CLASS}-cues`;
    const layer = ensureLayer(); // also installs the forced-colours styles
    if (top) {
        host.dataset.top = "";
        host.setAttribute("data-unilens-layer", ""); // the forced-colours rules apply here too
        Object.assign(host.style, {
            position: "fixed",
            left: "0",
            top: "0",
            width: "0",
            height: "0",
            pointerEvents: "none",
            zIndex: POINTER_CUE_Z,
        });
        document.documentElement.appendChild(host);
    } else layer.appendChild(host);
    cueHost = host;
    return host;
}

/**
 * Off-screen cues: an arrow per outlined element that is entirely outside the
 * visible area, at its edge (a button that brings the element in) or on a circle
 * round the pointer (points only, never catches clicks). Numbered like the chips.
 * Elements are kept per target and only repositioned, so focus survives scrolling.
 */
function renderCues(look: HighlightLook) {
    const mode = getSettings().offscreenCue;
    const V = visibleBounds();
    const off =
        mode === "none"
            ? []
            : boxes
                  .map((b) => ({
                      b,
                      r: lastRects.get(b) ?? boxOf(b.el, measure),
                  }))
                  .filter(
                      ({ r }) =>
                          !isEmptyBox(r) &&
                          (r.left + r.width < V.x ||
                              r.top + r.height < V.y ||
                              r.left > V.x + V.w ||
                              r.top > V.y + V.h),
                  );
    for (const [b, c] of cueEls)
        if (!off.some((o) => o.b === b)) {
            c.el.remove();
            cueEls.delete(b);
        }
    if (!off.length) {
        cueHost?.remove();
        cueHost = null;
        return;
    }
    const cueMode = mode as "edge" | "pointer";
    const host = ensureCueHost(cueMode === "pointer");
    const { cueRadius: radius, cueSize: size } = getSettings();
    // work in visual-viewport coordinates, place in layout (fixed) coordinates
    // explicit fields: a DOMRect keeps them as prototype getters, so spreading one copies nothing
    const local = (r: ClientRect): ClientRect => ({
        left: r.left - V.x,
        top: r.top - V.y,
        width: r.width,
        height: r.height,
    });
    const from = pointer ? { x: pointer.x - V.x, y: pointer.y - V.y } : null;
    const popRect = document
        .getElementById("unilens-root")
        ?.firstElementChild?.getBoundingClientRect();
    const pop = popRect?.width
        ? {
              left: popRect.left - V.x,
              top: popRect.top - V.y,
              right: popRect.right - V.x,
              bottom: popRect.bottom - V.y,
          }
        : null;
    const view = { w: V.w, h: V.h };
    const settled = settleCues(
        off.map(({ r }, i) => ({
            ...cuePosition(cueMode, local(r), view, from, radius, size),
            i,
        })),
        cueMode,
        view,
        pop,
        from,
        radius,
        size,
    );
    for (const p of settled) {
        const { b } = off[p.i];
        // digits only: the number is written into SVG markup
        const num =
            look.badges && /^\d{1,3}$/.test(b.badge ?? "")
                ? (b.badge ?? "")
                : "";
        const sig = `${cueMode}|${look.color}|${num}`;
        let entry = cueEls.get(b);
        if (!entry || entry.sig !== sig) {
            entry?.el.remove();
            const el = document.createElement(
                cueMode === "edge" ? "button" : "div",
            );
            el.className = `${CLASS}-cue`;
            Object.assign(el.style, {
                position: "fixed",
                padding: "0",
                margin: "0",
                border: "0",
                background: "none",
                cursor: cueMode === "edge" ? "pointer" : "default",
                pointerEvents: cueMode === "edge" ? "auto" : "none",
            });
            el.innerHTML = cueSvg(look.color, num);
            if (cueMode === "edge") {
                el.setAttribute("type", "button");
                el.addEventListener("click", () => {
                    revealElement(b.el, measure);
                    announce(chatText().hBrought(chatText().hItem(b.badge)));
                });
            } else el.setAttribute("aria-hidden", "true");
            host.appendChild(el);
            entry = { el, sig };
            cueEls.set(b, entry);
        }
        const where =
            Math.abs(Math.cos(p.angle)) > Math.abs(Math.sin(p.angle))
                ? p.angle > -Math.PI / 2 && p.angle < Math.PI / 2
                    ? "to the right"
                    : "to the left"
                : p.angle > 0
                  ? "below"
                  : "above";
        if (cueMode === "edge") {
            const T = chatText();
            const label = T.hGoThere(T.hItem(b.badge), T.dir[where] ?? where);
            entry.el.setAttribute("aria-label", label);
            entry.el.title = label;
        }
        // sized every frame, not rebuilt: a size change keeps a focused edge button
        Object.assign(entry.el.style, {
            width: `${size}px`,
            height: `${size}px`,
            left: `${p.x + V.x - size / 2}px`,
            top: `${p.y + V.y - size / 2}px`,
        });
        aimCue(entry.el, p.angle);
    }
}

/** a pointer move only moves the pointer cues: nothing else on the layer changed */
let cueRaf = 0;
function scheduleCueRelay() {
    if (cueRaf || !boxes.length) return;
    cueRaf = requestAnimationFrame(() => {
        cueRaf = 0;
        renderCues(currentLook());
    });
}

function syncMinimap() {
    setTargets(
        boxes.map((b) => b.el),
        boxes.map((b) => b.badge ?? ""),
    );
}

// ── re-lay: one rAF per frame no matter how many triggers fire ───────────────
let raf = 0;
let unsubs: (() => void)[] = [];
let watcher: MutationObserver | null = null;

function scheduleRelay() {
    if (raf) return;
    raf = requestAnimationFrame(() => {
        raf = 0;
        render();
    });
}

function setupSubscriptions() {
    if (unsubs.length) return;
    // capture phase: scroll events from overflow containers do not bubble to window
    window.addEventListener("scroll", scheduleRelay, {
        passive: true,
        capture: true,
    });
    window.addEventListener("resize", scheduleRelay);
    // a lazy image arriving changes what is under an adaptive colour
    document.addEventListener("load", scheduleRelay, true);
    setImageLoadListener(scheduleRelay);
    const onPointer = () => {
        if (getSettings().offscreenCue === "pointer") scheduleCueRelay();
    };
    const vv = window.visualViewport;
    vv?.addEventListener("resize", scheduleRelay);
    vv?.addEventListener("scroll", scheduleRelay);
    window.addEventListener("mousemove", onPointer, { passive: true });
    unsubs = [
        () => window.removeEventListener("mousemove", onPointer),
        () => vv?.removeEventListener("resize", scheduleRelay),
        () => vv?.removeEventListener("scroll", scheduleRelay),
        // a colour, layer or cue change applies to the outline already on screen
        onSettingsChange(scheduleRelay),
        () =>
            window.removeEventListener("scroll", scheduleRelay, {
                capture: true,
            }),
        () => window.removeEventListener("resize", scheduleRelay),
        () => document.removeEventListener("load", scheduleRelay, true),
        () => setImageLoadListener(null),
        onViewChange(scheduleRelay),
        onZoomChange(scheduleRelay),
    ];
    // a page's own theme switch (a class on <body> or <html>) changes what is under
    // an adaptive colour; UniLens writes only their style
    const themed = (r: MutationRecord) =>
        r.type === "attributes" &&
        r.attributeName === "class" &&
        (r.target === document.body || r.target === document.documentElement);
    watcher = new MutationObserver((records) => {
        if (records.some((r) => !isOwnMutation(r) || themed(r)))
            scheduleRelay();
    });
    watcher.observe(document.documentElement, {
        attributes: true,
        attributeFilter: ["class"],
    });
    watcher.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
        attributes: true,
        attributeFilter: ["style", "class", "hidden"],
    });
}

function teardownSubscriptions() {
    for (const off of unsubs) off();
    unsubs = [];
    watcher?.disconnect();
    watcher = null;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    if (cueRaf) cancelAnimationFrame(cueRaf);
    cueRaf = 0;
    clearTimeout(resampleTimer);
    resampleTimer = 0;
}

// ── public lifecycle ─────────────────────────────────────────────────────────
export interface ShowOptions {
    /** announced as "Found: <label>"; the caller derives it from the inventory */
    label?: string;
    measure?: Measure;
    lines?: MeasureLines;
    /** a click on a chip or button: draws whatever capture the message belongs to.
     * The guard is for answers that arrive late; a click is never late */
    userInitiated?: boolean;
}

/**
 * Draw the set. Returns false (and draws nothing) when the answer is for another
 * capture or an older question than the latest issued, unless the user asked for it.
 */
function newBox(role: HighlightRole): HTMLDivElement {
    const box = document.createElement("div");
    box.className = CLASS;
    box.dataset.role = role; // TODO phase 2: style anchor/source distinctly
    Object.assign(box.style, {
        position: "fixed",
        boxSizing: "border-box",
        pointerEvents: "none",
        borderRadius: "4px",
    });
    return box;
}

/** as many extra line boxes as the element has lines after its first, right after
 *  its own box (a reflow can add or drop a line) */
function syncLines(entry: Drawn, n: number) {
    while (entry.lines.length > n) {
        const l = entry.lines.pop();
        if (l) removeBox(l.box);
    }
    while (entry.lines.length < n) {
        const box = newBox(entry.role);
        box.dataset.line = String(entry.lines.length + 2);
        const after = entry.lines.at(-1)?.box ?? entry.box;
        after.after(box);
        entry.lines.push({ box });
    }
}

export function showHighlights(
    set: Highlight[],
    registry: Map<string, Element>,
    captureId: string,
    token: number,
    opts: ShowOptions = {},
): boolean {
    if (!opts.userInitiated && !isLatest(captureId, token)) {
        console.debug("[UniLens] dropped stale highlight", {
            captureId,
            token,
        });
        return false;
    }
    clearHighlights();
    measure = opts.measure ?? defaultMeasure;
    measureLines = opts.lines ?? defaultLines;
    const host = ensureLayer();
    let unplaceable = 0;
    const placeable: (Highlight & { el: Element })[] = [];
    for (const h of set) {
        const el = registry.get(h.id);
        if (!el?.isConnected) continue;
        // nothing rendered to outline: drawing it would put the ring at the screen's
        // top-left corner (display:contents, collapsed, zero-size)
        if (isEmptyBox(boxOf(el, measure))) {
            unplaceable++;
            continue;
        }
        placeable.push({ ...h, el });
    }
    for (const h of foldNested(placeable, measure, getSettings().hlFoldOuter)) {
        const box = newBox(h.role);
        host.appendChild(box);
        boxes.push({ el: h.el, box, role: h.role, badge: h.badge, lines: [] });
    }
    if (!boxes.length) {
        if (unplaceable) announce(chatText().hNotShowing);
        return true;
    }
    render();
    setupSubscriptions();
    syncMinimap();
    logEvent("highlights_shown", {
        badges: boxes.map((b) => b.badge ?? b.role),
        onScreen: boxes.filter((b) => {
            const r = b.el.getBoundingClientRect();
            return (
                r.bottom > 0 &&
                r.right > 0 &&
                r.top < window.innerHeight &&
                r.left < window.innerWidth
            );
        }).length,
        byUser: Boolean(opts.userInitiated),
    });
    if (opts.label) announce(chatText().hFound(opts.label));
    return true;
}

/**
 * One outline per nested pair, when several are drawn at once (Yotam, 2026-09-26):
 * when one element holds another, the inner one stays if the outer adds nothing to it
 * (the same text, or the inner covers at least 90% of it); otherwise the outer one
 * stays. The one kept carries both numbers ("1·2"). Pairs fold until none is left, so
 * chains (a in b in c) fold too. The same element twice counts as a pair.
 * A link or a button inside a sentence is never folded away (Yotam, 2026-09-27): it
 * is the thing to press, so it keeps its own outline inside the sentence's.
 * `outer` false (hlFoldOuter, session 2 from P02): only pairs whose outer adds
 * nothing fold; any other inner place keeps its own outline and number inside the
 * outer one's, as a link does.
 */
export function foldNested<T extends { el: Element; badge?: string }>(
    items: T[],
    measureEl: Measure,
    outer = true,
): T[] {
    const list = [...items];
    const text = (e: Element) =>
        (e.textContent ?? "").replace(/\s+/g, " ").trim();
    const area = (e: Element) => {
        const r = measureEl(e);
        return r.width * r.height;
    };
    const byNumber = (x: string, y: string) =>
        Number(x) - Number(y) || x.localeCompare(y);
    const pressable = (e: Element) => {
        const r = roleOf(e);
        return r === "link" || r === "button";
    };
    // a link's box is no measure of what it covers: wrapped onto two lines, it spans
    // nearly its whole paragraph; for one, only the same text counts as nothing added
    const addsNothing = (outer: Element, inner: Element) =>
        text(outer) === text(inner) ||
        (!pressable(inner) && area(inner) >= 0.9 * area(outer));
    const folds = (a: Element, b: Element) =>
        a.contains(b) &&
        (a === b || (outer && !pressable(b)) || addsNothing(a, b));
    for (;;) {
        let pair: [T, T] | null = null;
        for (const a of list)
            for (const b of list)
                if (a !== b && folds(a.el, b.el)) {
                    pair = [a, b];
                    break;
                }
        if (!pair) return list;
        const [outer, inner] = pair;
        const [keep, drop] = addsNothing(outer.el, inner.el)
            ? [inner, outer]
            : [outer, inner];
        const badges = [keep.badge, drop.badge]
            .flatMap((b) => (b ? b.split("·") : []))
            .sort(byNumber);
        list.splice(list.indexOf(drop), 1);
        list[list.indexOf(keep)] = {
            ...keep,
            badge: badges.length ? badges.join("·") : undefined,
        };
    }
}

export function clearHighlights() {
    const had = boxes.length > 0;
    if (had) logEvent("highlights_cleared", { count: boxes.length });
    for (const b of boxes) {
        removeBox(b.box);
        b.badgeEl?.remove();
        badgeRects.delete(b);
        for (const l of b.lines) removeBox(l.box);
    }
    boxes = [];
    dimBox?.remove();
    dimBox = null;
    cueHost?.remove();
    cueHost = null;
    cueEls.clear();
    lastRects = new Map();
    lastParts = new Map();
    teardownSubscriptions();
    setTargets([]);
    if (had) for (const cb of clearedListeners) cb();
}

/** synchronous re-lay, for tests and for callers that just moved the view themselves */
export function relayNow() {
    if (boxes.length) render();
}
