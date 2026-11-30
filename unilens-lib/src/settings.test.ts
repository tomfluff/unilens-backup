import { describe, expect, it } from "vitest";
import {
    type BoolSettingKey,
    CATALOGUE_KEYS,
    clampSetting,
    ENUM_CHOICES,
    exportSettings,
    getSettings,
    importSettings,
    mergeForTest,
    NUMBER_KNOBS,
    type NumSettingKey,
    PANEL_TABS,
    PARTICIPANT_PANEL,
    SELECT_CHOICES,
    type Settings,
    TOGGLE_LABELS,
    useSettings,
} from "./settings";
import {
    CHOICES_JA,
    NAMES_JA,
    OWN_CHOICES,
    OWN_SETTINGS,
} from "./settingsText";

// Fresh jsdom, empty localStorage: the store holds DEFAULTS. Copied, because the
// hydration test replaces the state object.
const defaults = { ...getSettings() };
const keys = Object.keys(defaults) as (keyof Settings)[];

describe("settings tables", () => {
    it("bounds every numeric knob and its default lies within them", () => {
        // edgeZone is a hidden preset value, with no panel row
        const numKeys = keys.filter(
            (k) => typeof defaults[k] === "number" && k !== "edgeZone",
        ) as NumSettingKey[];
        expect(numKeys.length).toBeGreaterThan(0);
        for (const key of numKeys) {
            const knob = NUMBER_KNOBS[key];
            expect(knob, key).toBeDefined();
            expect(knob.label, key).not.toBe("");
            expect(knob.min, key).toBeLessThanOrEqual(knob.max);
            expect(knob.step, key).toBeGreaterThan(0);
            const value = defaults[key];
            expect(value, key).toBeGreaterThanOrEqual(knob.min);
            expect(value, key).toBeLessThanOrEqual(knob.max);
        }
    });

    it("labels every boolean toggle", () => {
        const boolKeys = keys.filter(
            (k) => typeof defaults[k] === "boolean",
        ) as BoolSettingKey[];
        expect(boolKeys.length).toBeGreaterThan(0);
        for (const key of boolKeys) {
            expect(TOGGLE_LABELS[key], key).toBeTruthy();
        }
    });

    it("puts every panel control in exactly one group", () => {
        const controls = [
            ...Object.keys(TOGGLE_LABELS),
            ...Object.keys(ENUM_CHOICES),
            ...Object.keys(NUMBER_KNOBS),
            ...CATALOGUE_KEYS,
            "hlColor",
        ];
        const placed = PANEL_TABS.flatMap((t) =>
            t.groups.flatMap((g) => [...g.first, ...g.more] as string[]),
        );
        expect(new Set(placed).size, "a key in two groups").toBe(placed.length);
        expect([...placed].sort()).toEqual([...new Set(controls)].sort());
    });
});

describe("the panel in Japanese", () => {
    const placed = PANEL_TABS.flatMap((t) =>
        t.groups.flatMap((g) => [...g.first, ...g.more]),
    );
    it("names every setting", () => {
        const unnamed = placed.filter(
            (k) => !OWN_SETTINGS[k]?.label.ja && !NAMES_JA[k],
        );
        expect(unnamed).toEqual([]);
    });
    it("names every choice", () => {
        const values = (k: keyof Settings): string[] =>
            Object.hasOwn(SELECT_CHOICES, k)
                ? SELECT_CHOICES[k as keyof typeof SELECT_CHOICES].map((c) =>
                      String(c.value),
                  )
                : Object.keys(
                      ENUM_CHOICES[k as keyof typeof ENUM_CHOICES]?.choices ??
                          {},
                  );
        const missing = placed.flatMap((k) =>
            values(k)
                .filter((v) => !OWN_CHOICES[k]?.[v]?.ja && !CHOICES_JA[k]?.[v])
                .map((v) => `${k}.${v}`),
        );
        expect(missing).toEqual([]);
    });
    it("lists Off, None or Never first wherever a choice has one (item 21)", () => {
        const late = Object.entries(ENUM_CHOICES).flatMap(([k, v]) => {
            const values = Object.keys(v.choices);
            const i = values.findIndex((x) =>
                ["off", "none", "never"].includes(x),
            );
            const own = Object.keys(OWN_CHOICES[k as keyof Settings] ?? {});
            const j = own.findIndex((x) =>
                ["off", "none", "never"].includes(x),
            );
            return i > 0 || j > 0 ? [k] : [];
        });
        expect(late).toEqual([]);
    });
});

describe("the click marks' old settings", () => {
    it("are not read: what they marked starts at None", async () => {
        const { mergeForTest } = await import("./settings");
        // the default since 2026-11-30 (A4), not what the old keys said
        expect(
            mergeForTest({ clickMarks: true, clickMarkTarget: "spot" })
                .clickMark,
        ).toBe("element");
        expect(mergeForTest({ clickMark: "both" }).clickMark).toBe("both");
    });
});

describe("clampSetting", () => {
    it("reads a saved solid dot as the see-through one (four styles, 2026-10-13)", () => {
        expect(mergeForTest({ clickMarkStyle: "tag" }).clickMarkStyle).toBe(
            "tagClear",
        );
        expect(mergeForTest({ clickMarkStyle: "halo" }).clickMarkStyle).toBe(
            "halo",
        );
        expect(mergeForTest({}).clickMarkStyle).toBe("tagClear");
    });

    it("takes both of adaptBg's values and nothing else", () => {
        expect(clampSetting("adaptBg", "main")).toBe("main");
        expect(clampSetting("adaptBg", "under-ring")).toBe("under-ring");
        expect(clampSetting("adaptBg", "ring")).toBe("under-ring");
    });

    it("clamps numbers into their NUMBER_KNOBS bounds", () => {
        const { min, max } = NUMBER_KNOBS.ringWidth;
        expect(clampSetting("ringWidth", min - 5)).toBe(min);
        expect(clampSetting("ringWidth", max + 5)).toBe(max);
        expect(clampSetting("ringWidth", min)).toBe(min);
    });

    it("falls back to the default for a non-finite number", () => {
        expect(clampSetting("inventoryMaxNodes", Number.NaN)).toBe(
            defaults.inventoryMaxNodes,
        );
    });

    it("falls back to the default for an unknown enum value", () => {
        const stale = "gone" as Settings["escapeOrder"];
        expect(clampSetting("escapeOrder", stale)).toBe(defaults.escapeOrder);
        expect(clampSetting("escapeOrder", "both")).toBe("both");
        expect(clampSetting("autoHighlight", "always")).toBe("always");
        expect(clampSetting("autoHighlight", "toString")).toBe(
            defaults.autoHighlight,
        );
        const gone = "neon" as Settings["hlOutline"];
        expect(clampSetting("hlOutline", gone)).toBe(defaults.hlOutline);
        expect(clampSetting("hlOutline", "brackets")).toBe("brackets");
        expect(clampSetting("hlBackdrop", "spotlight")).toBe("spotlight");
        expect(clampSetting("offscreenCue", "pointer")).toBe("pointer");
        expect(clampSetting("moveToEvidence", "sideways")).toBe(
            defaults.moveToEvidence,
        );
    });

    it("coerces numeric strings before clamping", () => {
        expect(clampSetting("inventoryMaxDepth", "99")).toBe(
            NUMBER_KNOBS.inventoryMaxDepth.max,
        );
        expect(clampSetting("inventoryMaxDepth", "abc")).toBe(
            defaults.inventoryMaxDepth,
        );
    });

    it("rejects a select knob value outside its option set", () => {
        expect(clampSetting("captureRes", 0.75)).toBe(defaults.captureRes);
        expect(clampSetting("captureRes", "0.5")).toBe(0.5);
        expect(clampSetting("chatFontSize", 15)).toBe(defaults.chatFontSize);
    });

    it("never treats a prototype key as a table entry", () => {
        expect(clampSetting("hlOutline", "constructor")).toBe(
            defaults.hlOutline,
        );
        expect(clampSetting("escapeOrder", "toString")).toBe(
            defaults.escapeOrder,
        );
    });

    it("accepts only a hex highlight colour", () => {
        expect(clampSetting("hlColor", "#ff00aa")).toBe("#ff00aa");
        expect(clampSetting("hlColor", "#f0a")).toBe("#f0a");
        for (const bad of ["red", "#ff00aa;background:url(x)", 7, "#12345"])
            expect(clampSetting("hlColor", bad)).toBe(defaults.hlColor);
    });

    it("passes booleans and pinnedPos through, defaulting a non-boolean", () => {
        expect(clampSetting("zoom", false)).toBe(false);
        expect(clampSetting("zoom", "yes")).toBe(defaults.zoom);
        expect(clampSetting("pinnedPos", null)).toBeNull();
    });
});

describe("hydration", () => {
    it("sanitises every stored key and drops unknown ones", async () => {
        localStorage.setItem(
            "unilens-settings",
            JSON.stringify({
                state: {
                    hlOutline: "nope",
                    hlColor: "javascript:alert(1)",
                    escapeOrder: "x",
                    inventoryMaxDepth: "99",
                    captureRes: 0.75,
                    ringWidth: 4,
                    zoom: "yes",
                    bogusKey: 1,
                    hlBadges: "constructor",
                },
                version: 0,
            }),
        );
        await useSettings.persist.rehydrate();
        const s = getSettings();
        expect(s.hlOutline).toBe(defaults.hlOutline);
        expect(s.hlColor).toBe(defaults.hlColor);
        expect(s.escapeOrder).toBe(defaults.escapeOrder);
        expect(s.inventoryMaxDepth).toBe(NUMBER_KNOBS.inventoryMaxDepth.max);
        expect(s.captureRes).toBe(defaults.captureRes);
        expect(s.ringWidth).toBe(4);
        expect(s.zoom).toBe(defaults.zoom);
        expect(s.hlBadges).toBe(defaults.hlBadges);
        expect(Object.hasOwn(s, "bogusKey")).toBe(false);
        expect(Object.keys(s).sort()).toEqual(Object.keys(defaults).sort());
        localStorage.removeItem("unilens-settings");
        useSettings.setState(defaults);
    });

    it("carries an older minimap shape and dim switch into the new layers", async () => {
        localStorage.setItem(
            "unilens-settings",
            JSON.stringify({
                state: { mmShape: "outlined", mmDim: true },
                version: 0,
            }),
        );
        await useSettings.persist.rehydrate();
        const s = getSettings();
        expect(s.mmOutline).toBe("band");
        expect(s.mmFill).toBe(false);
        expect(s.mmBackdrop).toBe("dim");
        localStorage.removeItem("unilens-settings");
        useSettings.setState(defaults);
    });
});

describe("settings files", () => {
    const reset = () => useSettings.setState({ ...defaults });

    it("exports every setting, and importing the file restores them", () => {
        reset();
        useSettings.setState({
            chatStyle: "station",
            cueSize: 96,
            sounds: false,
        });
        const file = exportSettings();
        const parsed = JSON.parse(file);
        expect(parsed.kind).toBe("unilens-settings");
        expect(Object.keys(parsed.settings).sort()).toEqual([...keys].sort());
        reset();
        expect(getSettings().chatStyle).toBe(defaults.chatStyle);
        const { applied, ignored } = importSettings(file);
        expect(applied).toBe(keys.length);
        expect(ignored).toEqual([]);
        expect(getSettings()).toMatchObject({
            chatStyle: "station",
            cueSize: 96,
            sounds: false,
        });
        reset();
    });

    it("checks an imported file like stored settings, and keeps what it leaves out", () => {
        reset();
        useSettings.setState({ motion: "instant" });
        const { applied, ignored } = importSettings(
            JSON.stringify({
                cueSize: 9999,
                chatStyle: "not a style",
                sounds: "yes",
                somethingNew: 1,
                mmShape: "outlined",
            }),
        );
        const s = getSettings();
        expect(s.cueSize).toBe(NUMBER_KNOBS.cueSize.max);
        expect(s.chatStyle).toBe(defaults.chatStyle);
        expect(s.sounds).toBe(defaults.sounds);
        // a bare object of settings works, old keys still migrate, the rest stays
        expect(s.mmOutline).toBe("band");
        expect(s.motion).toBe("instant");
        expect(applied).toBe(3);
        expect(ignored).toEqual(["somethingNew"]);
        reset();
    });

    it("reads the minimap of older files, a switch, as off or while zoomed", () => {
        reset();
        importSettings('{"minimap": false}');
        expect(getSettings().minimap).toBe("off");
        importSettings('{"minimap": true}');
        expect(getSettings().minimap).toBe("zoomed");
        importSettings('{"minimap": "always"}');
        expect(getSettings().minimap).toBe("always");
        reset();
    });

    it("refuses a file that is not settings, and changes nothing", () => {
        reset();
        const before = { ...getSettings() };
        for (const text of [
            "not json",
            "[1,2]",
            "42",
            '{"kind":"unilens-settings","settings":[]}',
        ])
            expect(() => importSettings(text)).toThrow();
        expect(getSettings()).toEqual(before);
    });
});

describe("the reading speed on the browser's own voice (Yotam, 2026-10-10)", () => {
    it("has a rate per browser, as each maps it", async () => {
        const { nativeRate } = await import("./settings");
        const chrome =
            "Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 Safari/537.36";
        const edge = `${chrome} Edg/131.0`;
        expect(
            ["slow", "normal", "fast", "fastest"].map((s) =>
                nativeRate(s as "slow", chrome),
            ),
        ).toEqual([0.5, 1, 2, 4]);
        expect(
            ["slow", "normal", "fast", "fastest"].map((s) =>
                nativeRate(s as "slow", edge),
            ),
        ).toEqual([0.6, 1, 1.7, 2.2]);
    });
});

describe("the session-2 outcomes, the defaults (2026-11-30)", () => {
    const was = {
        voiceInput: false,
        edgeZone: 0,
        asideFold: true,
        outlineClicked: false,
        hlColorMode: "fixed",
        readSources: false,
        floatingButton: "off",
        clickMark: "none",
        sourceStyle: "inline",
        citePlacement: "inline",
        associateText: false,
    };
    const now = {
        voiceInput: true,
        edgeZone: 0.2,
        asideFold: false,
        outlineClicked: true,
        hlColorMode: "contrast",
        readSources: true,
        floatingButton: "bar",
        clickMark: "element",
        sourceStyle: "underline",
        citePlacement: "inline",
        associateText: true,
    };

    it("are the defaults, and the rest stays as main had it", () => {
        expect(defaults).toMatchObject(now);
        expect(defaults).toMatchObject({
            autoRead: false,
            autoHighlight: "where",
            sourceStyleButton: false,
            hlOutline: "ring",
            highContrast: false,
            minimap: "zoomed",
            chatTextScale: 120,
            chatFontSize: 17,
        });
    });

    it("replace the old defaults in a browser's own record from before", () => {
        expect(mergeForTest({ ...was, _gen: 3 }, true)).toMatchObject(now);
    });

    it("leave a value the user changed", () => {
        const kept = mergeForTest(
            { ...was, edgeZone: 0.1, clickMark: "both" },
            true,
        );
        expect(kept).toMatchObject({
            edgeZone: 0.1,
            clickMark: "both",
            outlineClicked: true,
        });
    });

    it("carry a chosen source style over as Yotam listed", () => {
        const style = (
            sourceStyle: string,
            citePlacement: string,
            associateText: boolean,
        ) => mergeForTest({ sourceStyle, citePlacement, associateText }, true);
        expect(style("underline", "inline", true)).toMatchObject({
            citePlacement: "inline",
            associateText: true,
        });
        expect(style("end", "end", false)).toMatchObject({
            citePlacement: "end",
            associateText: false,
        });
        expect(style("both", "both", false)).toMatchObject({
            citePlacement: "both",
            associateText: false,
        });
    });

    it("name a record from before the style had a name", () => {
        expect(
            mergeForTest({ citePlacement: "end", associateText: false }, true),
        ).toMatchObject({ sourceStyle: "end" });
        // still at the old default: the new one
        expect(
            mergeForTest(
                { citePlacement: "inline", associateText: false },
                true,
            ),
        ).toMatchObject({ sourceStyle: "underline", associateText: true });
    });

    it("leave a record written since, and a settings file", () => {
        expect(mergeForTest({ ...was, _defaults: 1 }, true)).toMatchObject(was);
        expect(mergeForTest(was)).toMatchObject(was);
    });

    it("are written into each record", () => {
        useSettings.setState({ sounds: !defaults.sounds });
        useSettings.setState({ sounds: defaults.sounds });
        const record = JSON.parse(
            localStorage.getItem("unilens-settings") ?? "{}",
        );
        expect(record.state._defaults).toBe(1);
    });
});

describe("the source style as two settings (B2, 2026-11-30)", () => {
    it("keeps both with the underline, named both", () => {
        useSettings.setState({ citePlacement: "both", associateText: true });
        expect(getSettings()).toMatchObject({
            citePlacement: "both",
            associateText: true,
            sourceStyle: "both",
        });
        useSettings.setState({ citePlacement: "end" });
        expect(getSettings().sourceStyle).toBe("end");
        useSettings.setState({ ...defaults });
    });

    it("a chosen style still sets the two as before", () => {
        useSettings.setState({ sourceStyle: "both" });
        expect(getSettings()).toMatchObject({
            citePlacement: "both",
            associateText: false,
        });
        useSettings.setState({ sourceStyle: "underline" });
        expect(getSettings()).toMatchObject({
            citePlacement: "inline",
            associateText: true,
        });
        useSettings.setState({ ...defaults });
    });
});

describe("the participants' panel without a preset", () => {
    it("lists only real settings, once each", () => {
        expect(new Set(PARTICIPANT_PANEL).size).toBe(PARTICIPANT_PANEL.length);
        for (const k of PARTICIPANT_PANEL) expect(k in defaults).toBe(true);
    });
});
