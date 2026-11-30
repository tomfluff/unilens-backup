import { beforeEach, describe, expect, it, vi } from "vitest";
import {
    aliasPlace,
    clearPlaces,
    goToPlace,
    latestPlace,
    placeNumber,
    placeOf,
    recordPlace,
} from "./places";
import { updateSetting } from "./settings";

beforeEach(() => {
    // no edge zone (the default is 0.2 since 2026-11-27)
    updateSetting("edgeZone", 0);
    // moves land within the call, so the test can read them
    updateSetting("motion", "instant");
    clearPlaces();
    window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
});

describe("places", () => {
    it("keeps the latest place and finds one by capture id", () => {
        recordPlace({ captureId: "a", at: 1, x: 10, y: 20, label: "first" });
        recordPlace({ captureId: "b", at: 2, x: 30, y: 40, label: "second" });
        expect(latestPlace()?.label).toBe("second");
        expect(placeOf("a")?.label).toBe("first");
        expect(placeOf(undefined)).toBeUndefined();
    });

    it("numbers places in order, and a view re-capture stays the same place", () => {
        recordPlace({ captureId: "a", at: 1, x: 10, y: 20, label: "first" });
        recordPlace({ captureId: "b", at: 2, x: 30, y: 40, label: "second" });
        aliasPlace("b2", "b");
        const b = placeOf("b");
        expect(b && placeNumber(b)).toBe(2);
        // the chat compares places by identity to draw one entry per place
        expect(placeOf("b2")).toBe(b);
        clearPlaces();
        expect(placeOf("b2")).toBeUndefined();
    });

    it("centres the exact clicked point, and stays put when it is on screen", () => {
        const far = { captureId: "a", at: 1, x: 100, y: 3000, label: "x" };
        expect(goToPlace(far)).toBe("moved");
        // jsdom: 1024x768 viewport, zoom 1, view at (0, 0)
        expect(window.scrollTo).toHaveBeenLastCalledWith({
            left: 100 - 512,
            top: 3000 - 384,
            behavior: "instant",
        });
        const near = { captureId: "b", at: 2, x: 100, y: 300, label: "y" };
        expect(goToPlace(near)).toBe("in-view");
    });
});

describe("an area, not a thing", () => {
    it("is a drawn box or the floating button's window", async () => {
        const { isArea } = await import("./places");
        expect(isArea({ byRegion: true })).toBe(true);
        expect(isArea({ byButton: true })).toBe(true);
        expect(isArea({})).toBe(false);
    });
});
