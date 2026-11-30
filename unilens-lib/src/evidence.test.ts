import { describe, expect, it } from "vitest";
import {
    asksToLocate,
    asksToZoom,
    getLastEvidenceDebug,
    gotoAsked,
    mdLite,
    navCommand,
    placeLiveMarkers,
    placeSlots,
    recordEvidence,
    renderCited,
    sourcesIn,
    speakable,
    speakableWithSources,
    zoomAsked,
} from "./evidence";

const known = (id: string) => ["n3", "n12", "n40"].includes(id);
const label = (id: string) => `label of ${id}`;

describe("renderCited", () => {
    it("numbers citations by first appearance and reuses the number for a repeat", () => {
        const r = renderCited(
            "Starter is $9 [[n12]], Team $29 [[n40]]; Starter again [[n12]].",
            known,
            label,
        );
        expect(r.ids).toEqual(["n12", "n40"]);
        const chips = [...r.html.matchAll(/data-cite="(n\d+)"[^>]*>(\d+)</g)];
        expect(chips.map((c) => [c[1], c[2]])).toEqual([
            ["n12", "1"],
            ["n40", "2"],
            ["n12", "1"],
        ]);
        expect(r.html).not.toContain("[[");
    });

    it("drops markers the inventory does not know, with their leading space", () => {
        const r = renderCited("Price $9 [[n99]].", known, label);
        expect(r.ids).toEqual([]);
        expect(r.html).toBe("Price $9.");
    });

    it("hides an unfinished marker at the end of a stream only", () => {
        for (const tail of [" [", " [[", " [[n", " [[n1", " [[n12]"])
            expect(renderCited(`Price${tail}`, known, label, true).html).toBe(
                "Price",
            );
        expect(renderCited("a [b", known, label, false).html).toBe("a [b");
        expect(renderCited("Price [[n12]]", known, label, true).ids).toEqual([
            "n12",
        ]);
    });

    it("escapes model text and labels, so only our own tags reach the bubble", () => {
        const r = renderCited(
            "<img src=x onerror=alert(1)> **ok** [[n3]]",
            known,
            () => '"><script>x</script>',
        );
        expect(r.html).not.toMatch(/<img|<script/);
        expect(r.html).toContain("<b>ok</b>");
        expect(r.html).toContain("&quot;&gt;&lt;script&gt;");
    });

    it("strips the slot char so model text cannot forge a chip slot", () => {
        const r = renderCited("x \uE0FF1\uE0FF [[n3]]", known, label);
        expect(r.ids).toEqual(["n3"]);
        expect(r.html.match(/unilens-cite/g)).toHaveLength(1);
    });
});

describe("joined markers (Gemini's [[n42], [n43]])", () => {
    const chips = (html: string) =>
        [...html.matchAll(/data-cite="(n\d+)"[^>]*>(\d+)</g)].map((c) => c[1]);

    it("become one chip per id, in either form", () => {
        for (const text of [
            "Starter is $9 [[n12], [n40]].",
            "Starter is $9 [[n12, n40]].",
        ]) {
            const r = renderCited(text, known, label);
            expect(r.ids).toEqual(["n12", "n40"]);
            expect(chips(r.html)).toEqual(["n12", "n40"]);
            expect(r.html).not.toContain("[");
        }
    });

    it("stay hidden while they stream in, and are never read aloud", () => {
        for (const tail of [
            " [[n12],",
            " [[n12], [n4",
            " [[n12], [n40]",
            " [[n12, n",
        ])
            expect(
                renderCited(`Starter is $9${tail}`, known, label, true).html,
            ).toBe("Starter is $9");
        expect(speakable("Starter is $9 [[n12], [n40]].")).toBe(
            "Starter is $9.",
        );
    });
});

describe("a marker closed with one bracket (P03, 2026-10-17)", () => {
    const text =
        "The keep is open {{9:00–17:00, with last entry at 16:30}}[[n476], except {{29–31 December}}[[n476]. During the Lantern Festival weekend, it stays open until {{20:00}}[[n476].";

    it("is a citation, and never shows or is read aloud", () => {
        const r = renderCited(text, (id) => id === "n476", label);
        expect(r.ids).toEqual(["n476"]);
        expect(r.html).not.toContain("[");
        expect(speakable(text)).not.toContain("[");
    });

    it("still waits while a marker streams in", () => {
        const ids = (s: string) => renderCited(s, known, label, true).ids;
        expect(ids("Here [[n12]")).toEqual([]);
        expect(ids("Here [[zoom:n12]")).toEqual([]);
        expect(ids("Here [[goto:n12]")).toEqual([]);
        // an unfinished joined marker never takes the go-to's citation away
        expect(ids("Here [[goto:n12]] and [[n12], [n3")).toEqual(["n12"]);
    });
});

describe("sourcesIn (a chosen source, sent with a newer capture)", () => {
    const a = document.createElement("p");
    const b = document.createElement("p");

    it("goes by its id in the capture the question goes with", () => {
        const now = new Map<string, Element>([
            ["n39", document.createElement("tr")],
            ["n42", a],
        ]);
        expect(sourcesIn([{ id: "n39", label: "¥1,000", el: a }], now)).toEqual(
            [{ id: "n42", label: "¥1,000" }],
        );
    });

    it("goes by its label when that capture does not hold it, and a place as it is", () => {
        expect(
            sourcesIn(
                [{ id: "n41", label: "Events", el: b }, { label: "P2 · 内容" }],
                new Map([["n41", a]]),
            ),
        ).toEqual([{ label: "Events" }, { label: "P2 · 内容" }]);
    });
});

describe("speakable", () => {
    it("removes every marker and the space before it", () => {
        expect(speakable("It is $9 [[n12]] and $29 [[n40]].")).toBe(
            "It is $9 and $29.",
        );
    });
});

describe("mdLite", () => {
    it("keeps the bubble formatting", () => {
        expect(mdLite("- a\n**b** `c`")).toContain("• a\n<b>b</b> <code");
    });
});

describe("navCommand", () => {
    it.each([
        ["next", { kind: "next" }],
        ["Show me the next one.", { kind: "next" }],
        ["previous", { kind: "prev" }],
        ["back", { kind: "return" }],
        ["go back", { kind: "return" }],
        ["戻る", { kind: "return" }],
        ["where I clicked", { kind: "place" }],
        ["take me to where I asked", { kind: "place" }],
        ["クリックした場所", { kind: "place" }],
        ["show all", { kind: "all" }],
        ["all of them", { kind: "all" }],
        ["clear", { kind: "clear" }],
        ["hide highlights", { kind: "clear" }],
        ["show the second one", { kind: "nth", n: 2 }],
        ["the 3rd", { kind: "nth", n: 3 }],
        ["number 4", { kind: "nth", n: 4 }],
        ["#2", { kind: "nth", n: 2 }],
        ["take me to the second one", { kind: "nth", n: 2 }],
        ["Take me to the next one.", { kind: "next" }],
        ["go to number 3", { kind: "nth", n: 3 }],
        ["scroll to the first one", { kind: "nth", n: 1 }],
        // Japanese, typed or as speech recognition writes it
        ["2番目に連れて行って", { kind: "nth", n: 2 }],
        ["２番目に連れてって", { kind: "nth", n: 2 }],
        ["二つ目を見せてください。", { kind: "nth", n: 2 }],
        ["3つ目", { kind: "nth", n: 3 }],
        ["1番目の場所に移動して", { kind: "nth", n: 1 }],
        ["次", { kind: "next" }],
        ["次へ", { kind: "next" }],
        ["次のに行って", { kind: "next" }],
        ["前の", { kind: "prev" }],
        ["全部見せて", { kind: "all" }],
        ["ハイライトを消して", { kind: "clear" }],
    ])("reads %s", (msg, cmd) => {
        expect(navCommand(msg)).toEqual(cmd);
    });

    it("leaves real questions to the model", () => {
        for (const q of [
            "what's next on this page?",
            "show me the image",
            "where is the second price?",
            "all prices please",
            "take me to the shop",
            "2番目の料金はいくら？",
            "次の電車は何時？",
            "全部でいくら？",
            "前払いとは？",
        ])
            expect(navCommand(q)).toBeNull();
    });
});

describe("asksToLocate", () => {
    it("spots find/see requests, in English and a few Japanese forms", () => {
        for (const q of [
            "Where is the contact form?",
            "show me the image",
            "find the price",
            "料金はどこ？",
        ])
            expect(asksToLocate(q)).toBe(true);
        expect(asksToLocate("How much does it cost?")).toBe(false);
    });
});

describe("recordEvidence", () => {
    it("records ids, labels and how many cited ids were unknown", () => {
        recordEvidence("a [[n12]] b [[n99]] c [[n12]]", ["n12"], label);
        expect(getLastEvidenceDebug()).toMatchObject({
            ids: ["n12"],
            labels: ["label of n12"],
            dropped: 1,
        });
    });
});

describe("renderCited with phrases (Associate response text)", () => {
    const known = (id: string) => ["n12", "n13"].includes(id);
    const label = (id: string) => `label ${id}`;
    /** each source's underlined words, its spans joined (the last word is its own) */
    const spans = (html: string) => {
        const out: [string, string][] = [];
        for (const m of html.matchAll(
            /<span class="unilens-cite-text" data-cite="(n\d+)">([^<]*)<\/span>/g,
        )) {
            const last = out[out.length - 1];
            if (last && last[0] === m[1]) last[1] += m[2];
            else out.push([m[1], m[2]]);
        }
        return out;
    };

    it("underlines nothing for numbers gathered after a sentence (bug 5)", () => {
        const on = (text: string) =>
            spans(
                renderCited(
                    text,
                    known,
                    label,
                    false,
                    undefined,
                    undefined,
                    true,
                ).html,
            );
        // several numbers after the full stop: no words can be told apart
        expect(
            on(
                "You must hold 100 shares for one year or longer. [[n12]] [[n13]]",
            ),
        ).toEqual([]);
        expect(on("100株以上を1年以上保有。[[n12]][[n13]]")).toEqual([]);
        // one number right after its words still gets the last words
        expect(on("You must hold 100 shares for one year [[n12]].")).toEqual([
            ["n12", "shares for one year"],
        ]);
    });

    it("underlines the phrase the model marked, right before its chip", () => {
        const r = renderCited(
            "Shareholders get {{¥1,000 of PayPay Money Lite}}[[n12]], and more.",
            known,
            label,
            false,
            undefined,
            undefined,
            true,
        );
        expect(spans(r.html)).toEqual([["n12", "¥1,000 of PayPay Money Lite"]]);
        expect(r.html).toMatch(
            /<span class="unilens-cite-end"><span[^>]*>Lite<\/span><button[^>]*data-cite="n12"[^>]*>1<\/button><\/span>/,
        );
        expect(r.html).not.toContain("{{");
    });

    it("falls back to the last few words of the clause when there are no braces", () => {
        const r = renderCited(
            "Yes, you qualify. The benefit is described in the table [[n13]].",
            known,
            label,
            false,
            undefined,
            undefined,
            true,
        );
        expect(spans(r.html)).toEqual([["n13", "described in the table"]]);
    });

    it("finds Japanese words too", () => {
        const r = renderCited(
            "対象は、100株以上保有の株主さまです[[n12]]。",
            known,
            label,
            false,
            undefined,
            undefined,
            true,
        );
        const [[, words]] = spans(r.html);
        expect(words.length).toBeGreaterThan(0);
        expect("100株以上保有の株主さまです".endsWith(words)).toBe(true);
    });

    it("drops the braces when the setting is off, and never shows a half-written one", () => {
        const off = renderCited("Get {{¥1,000}}[[n12]].", known, label);
        expect(off.html).not.toContain("{{");
        expect(spans(off.html)).toEqual([]);
        const streaming = renderCited(
            "Get {{¥1,0",
            known,
            label,
            true,
            undefined,
            undefined,
            true,
        );
        expect(streaming.html).toBe("Get ¥1,0");
    });

    it("reads aloud without braces", () => {
        expect(speakable("Get {{¥1,000}}[[n12]].")).toBe("Get ¥1,000.");
    });
});

describe("renderCited phrases: the review's edge cases", () => {
    const known = (id: string) => ["n12", "n13"].includes(id);
    const label = (id: string) => `label ${id}`;
    const on = (text: string, streaming = false) =>
        renderCited(text, known, label, streaming, undefined, undefined, true);
    const words = (html: string) =>
        [
            ...html.matchAll(
                /<span class="unilens-cite-text" data-cite="n\d+">([^<]*)<\/span>/g,
            ),
        ]
            .map((m) => m[1])
            .join("");

    it("keeps an amount whole in the fallback", () => {
        expect(words(on("The amount is $1,000 [[n12]].").html)).toBe(
            "The amount is $1,000",
        );
        expect(words(on("It costs $1,000.00 [[n12]].").html)).toContain(
            "1,000.00",
        );
    });

    it("keeps side-by-side numbers with the words before the first", () => {
        const { html } = on("Get {{foo}}[[n12]][[n13]].");
        expect(html).toMatch(
            /<span class="unilens-cite-end"><span[^>]*>foo<\/span><button[^>]*n12[^>]*>1<\/button><button[^>]*n13[^>]*>2<\/button><\/span>/,
        );
    });

    it("never cuts a word or an emoji to keep the last word with its number", () => {
        expect(on("See {{PayPay}}[[n12]].").html).toContain(
            '<span class="unilens-cite-end"><span class="unilens-cite-text" data-cite="n12">PayPay</span>',
        );
        expect(on("Hi {{👩‍💻}}[[n12]].").html).toContain("👩‍💻");
    });

    it("keeps a phrase with markup whole in the group", () => {
        expect(on("See {{**PayPay Money Lite**}}[[n12]].").html).toContain(
            '<span class="unilens-cite-end"><span class="unilens-cite-text" data-cite="n12"><b>PayPay Money Lite</b></span><button',
        );
    });

    it("never shows a lone brace mid-stream", () => {
        expect(on("Get {", true).html).toBe("Get ");
        expect(on("Get {{foo}", true).html).toBe("Get foo");
    });

    it("renders chips exactly as before with the setting off", () => {
        const off = renderCited(
            "A [[n12]][[n13]] and B [[n12]].",
            known,
            label,
        );
        expect(off.html.match(/<button/g)?.length).toBe(3);
        expect(off.html).not.toContain("unilens-cite-end");
    });
});

describe("placeLiveMarkers (Live's numbers in its spoken words)", () => {
    const words =
        "Shareholders get ¥1,000 of PayPay Money Lite. It is in the table under 内容.";
    const second = words.indexOf("It is");
    const none = (_: string) => "";
    const place = (
        points: { id: string; at: number }[],
        labelOf: (id: string) => string = none,
    ) => placeLiveMarkers(words, points, labelOf);

    it("pointed before any words: after the sentence said next", () => {
        expect(place([{ id: "n1", at: 0 }])).toBe(
            "Shareholders get ¥1,000 of PayPay Money Lite [[n1]]. It is in the table under 内容.",
        );
    });

    it("pointed mid-sentence: at that sentence's end; between sentences: the next", () => {
        expect(place([{ id: "n2", at: second + 6 }])).toBe(
            "Shareholders get ¥1,000 of PayPay Money Lite. It is in the table under 内容 [[n2]].",
        );
        expect(place([{ id: "n2", at: second - 1 }])).toBe(
            "Shareholders get ¥1,000 of PayPay Money Lite. It is in the table under 内容 [[n2]].",
        );
    });

    it("the sentence that names it wins, and the order it pointed in holds", () => {
        const label = (id: string) => (id === "n9" ? "the table" : "");
        expect(place([{ id: "n9", at: 0 }], label)).toBe(
            "Shareholders get ¥1,000 of PayPay Money Lite. It is in the table under 内容 [[n9]].",
        );
        // n2 was pointed at after n9: never before it
        expect(
            place(
                [
                    { id: "n9", at: 0 },
                    { id: "n2", at: 0 },
                ],
                label,
            ),
        ).toBe(
            "Shareholders get ¥1,000 of PayPay Money Lite. It is in the table under 内容 [[n9]] [[n2]].",
        );
    });

    it("a sentence that named it before it pointed does not take its number", () => {
        const w = "Apply is in the menu. Choose Apply when you are ready.";
        const label = () => "Apply";
        expect(
            placeLiveMarkers(
                w,
                [{ id: "n6", at: w.indexOf("Choose") + 3 }],
                label,
            ),
        ).toBe("Apply is in the menu. Choose Apply when you are ready [[n6]].");
    });

    it("pointed once every word is in (Gemini's words run ahead): the last sentence", () => {
        expect(place([{ id: "n5", at: words.length }])).toBe(
            "Shareholders get ¥1,000 of PayPay Money Lite. It is in the table under 内容 [[n5]].",
        );
    });

    it("a sentence still being spoken: at the end for now; Japanese sentences too", () => {
        expect(
            placeLiveMarkers("It is in the", [{ id: "n3", at: 5 }], none),
        ).toBe("It is in the [[n3]]");
        expect(
            placeLiveMarkers(
                "1,000円分が進呈されます。詳しくはタブにあります。",
                [{ id: "n4", at: 0 }],
                none,
            ),
        ).toBe("1,000円分が進呈されます [[n4]]。詳しくはタブにあります。");
    });
});

describe("the zoom marker (R1 of the 2026-09-27 report)", () => {
    it("says what zoom the answer asks for, the first one", () => {
        expect(zoomAsked("Here it is, larger [[zoom:n12]].")).toEqual({
            id: "n12",
        });
        expect(zoomAsked("Zooming in [[zoom:in]]. [[zoom:out]]")).toEqual({
            change: "in",
        });
        expect(zoomAsked("No zoom here [[n12]].")).toBeNull();
    });

    it("never shows or reads the marker; a zoom into an element is its source", () => {
        const r = renderCited(
            "Here it is [[zoom:n12]]. Back [[zoom:reset]].",
            known,
            label,
        );
        expect(r.ids).toEqual(["n12"]);
        expect(r.html).not.toContain("zoom");
        expect(
            renderCited("Zooming in [[zoom:i", known, label, true).html,
        ).toBe("Zooming in");
        expect(speakable("Zooming in [[zoom:in]].")).toBe("Zooming in.");
    });
});

describe("asksToZoom: the assistant zooms only when asked", () => {
    it("hears a zoom request in English and Japanese", () => {
        for (const q of [
            "Can you zoom into that?",
            "Make it bigger, please",
            "zoom back out to normal",
            "そこを拡大して",
            "もっと大きくして",
            "元の大きさに戻して",
        ])
            expect(asksToZoom(q)).toBe(true);
    });

    it("does not hear one in other questions", () => {
        for (const q of [
            "What do shareholders get?",
            "Quote the page's text exactly",
            "株主優待は何ですか？",
            "What does zoom mean on this page?",
            "What does [[zoom:in]] mean?",
        ])
            expect(asksToZoom(q)).toBe(false);
    });
});

describe("citation placement (co-design initial prototype: numbers out of the sentences)", () => {
    const S = (n: number) => `\uE0FF${n}\uE0FF`;
    it("sentence: each sentence's numbers after its full stop, once each, in order", () => {
        expect(
            placeSlots(
                `Starter is $9 ${S(1)} and Team $29 ${S(2)}. Starter again ${S(1)}.`,
                "sentence",
            ),
        ).toBe(
            `Starter is $9 and Team $29.${S(1)} ${S(2)} Starter again.${S(1)}`,
        );
    });

    it("sentence: Japanese full stops and closing brackets", () => {
        expect(
            placeSlots(
                `料金は月3,300円です${S(1)}。「割引あり${S(2)}。」次へ。`,
                "sentence",
            ),
        ).toBe(`料金は月3,300円です。${S(1)}「割引あり。」${S(2)}次へ。`);
    });

    it("sentence: numbers gathered after a sentence stay with it; leading ones go forward", () => {
        expect(
            placeSlots(`One. ${S(1)} ${S(2)} Two ${S(3)}.`, "sentence"),
        ).toBe(`One.${S(1)} ${S(2)} Two.${S(3)}`);
        expect(placeSlots(`${S(1)} First words. Next.`, "sentence")).toBe(
            `First words.${S(1)} Next.`,
        );
    });

    it("leaves no stray space where a number was: Japanese, punctuation, line ends", () => {
        // a real answer (2026-10-06): the model spaced the marker in Japanese
        expect(placeSlots(`月額4,378円 ${S(1)} なので不要です。`, "end")).toBe(
            `月額4,378円なので不要です。\n\n${S(1)}`,
        );
        expect(placeSlots(`Starter is $9 ${S(1)} , then`, "end")).toBe(
            `Starter is $9, then\n\n${S(1)}`,
        );
        expect(placeSlots(`Starter is $9${S(1)} and up`, "end")).toBe(
            `Starter is $9 and up\n\n${S(1)}`,
        );
    });

    it("sentence: after closing curly quotes and the end of bold", () => {
        expect(
            placeSlots(`It says “open daily ${S(1)}.” Then more.`, "sentence"),
        ).toBe(`It says “open daily.”${S(1)} Then more.`);
        expect(
            placeSlots(`**It costs $9 ${S(1)}.** Then more.`, "sentence"),
        ).toBe(`**It costs $9.**${S(1)} Then more.`);
    });

    it("sentence: a decimal point is not a sentence end; a line end is", () => {
        expect(
            placeSlots(
                `• Plan A 3.5 GB ${S(1)}\n• Plan B ${S(2)}\nDone`,
                "sentence",
            ),
        ).toBe(`• Plan A 3.5 GB${S(1)}\n• Plan B${S(2)}\nDone`);
    });

    it("end: every number once, in order, on a line of its own", () => {
        expect(
            placeSlots(`A ${S(1)}, B ${S(2)}.\nC ${S(1)}. ${S(3)}\n`, "end"),
        ).toBe(`A, B.\nC.\n\n${S(1)} ${S(2)} ${S(3)}`);
        expect(placeSlots("No sources.", "end")).toBe("No sources.");
    });

    it("both (#27): the numbers where the model put them, and all again after", () => {
        const text =
            "Starter is {{$9}} [[n12]] and Team $29 [[n40]]. Starter again [[n12]].";
        const r = renderCited(
            text,
            known,
            label,
            false,
            undefined,
            undefined,
            false,
            "both",
        );
        expect(r.ids).toEqual(["n12", "n40"]);
        // three in the text, then 1 and 2 once each after the answer
        expect(r.html.match(/class="unilens-cite"/g)).toHaveLength(5);
        expect(r.html).not.toContain("unilens-cite-text");
        // with the underline asked for (B2, 2026-11-30), the words are underlined too,
        // and the row after the answer is the same
        const u = renderCited(
            text,
            known,
            label,
            false,
            undefined,
            undefined,
            true,
            "both",
        );
        expect(u.html).toContain("unilens-cite-text");
        expect(u.html.match(/class="unilens-cite"/g)).toHaveLength(5);
        expect(u.html).not.toContain("{{");
        expect(u.html).toMatch(
            /<button[^>]*>1<\/button> <button[^>]*>2<\/button>$/,
        );
        // mid-stream, a phrase still waiting for its number shows no brace
        for (const tail of ["{{next}}", "{{next}", "{{ne", "{{", "{"])
            expect(
                renderCited(
                    `First {{one}} [[n12]]. Then ${tail}`,
                    known,
                    label,
                    true,
                    undefined,
                    undefined,
                    true,
                    "both",
                ).html,
                tail,
            ).not.toMatch(/[{}]/);
        // a single brace, as in code, stays while it streams and after
        for (const streaming of [true, false])
            expect(
                renderCited(
                    "First {{one}} [[n12]]. Then `{id}` here",
                    known,
                    label,
                    streaming,
                    undefined,
                    undefined,
                    true,
                    "both",
                ).html,
            ).toContain("{id}");
        expect(r.html).toMatch(
            /again\s?<button[^>]*>1<\/button>\.\n\n<button[^>]*>1<\/button> <button[^>]*>2<\/button>$/,
        );
        // mid-stream, a half-written brace stays hidden before the row
        for (const tail of ["{", "}", "{{9:30}}", "{{9:30}", "{{9"])
            expect(
                renderCited(
                    `First [[n12]]. Next ${tail}`,
                    known,
                    label,
                    true,
                    undefined,
                    undefined,
                    false,
                    "both",
                ).html,
            ).not.toMatch(/[{}]/);
        // no sources, nothing added
        expect(
            renderCited(
                "Nothing cited.",
                known,
                label,
                false,
                undefined,
                undefined,
                false,
                "both",
            ).html,
        ).toBe("Nothing cited.");
    });

    it("renderCited: chips move, ids and numbers stay; no underline away from the words", () => {
        const text =
            "Starter is {{$9}} [[n12]] and Team $29 [[n40]]. Starter again [[n12]].";
        const inline = renderCited(text, known, label);
        for (const placement of ["sentence", "end"] as const) {
            const r = renderCited(
                text,
                known,
                label,
                false,
                undefined,
                undefined,
                true,
                placement,
            );
            expect(r.ids).toEqual(inline.ids);
            expect(r.html).not.toContain("unilens-cite-text");
            expect(r.html).not.toContain("{{");
            expect(r.html).toMatch(/Starter is \$9 and Team \$29\./);
        }
        const end = renderCited(
            text,
            known,
            label,
            false,
            undefined,
            undefined,
            false,
            "end",
        );
        expect(end.html.match(/class="unilens-cite"/g)).toHaveLength(2);
        expect(end.html).toMatch(
            /again\.\n\n<button[^>]*>1<\/button> <button[^>]*>2<\/button>$/,
        );
    });

    it("renderCited: a streaming answer keeps its numbers at the end while it grows", () => {
        const r = renderCited(
            "Starter is $9 [[n12]] and Team [[n4",
            known,
            label,
            true,
            undefined,
            undefined,
            false,
            "end",
        );
        expect(r.html).toMatch(/and Team\n\n<button[^>]*>1<\/button>$/);
    });
});

describe("the go-to marker (co-design study, 2026-10-09)", () => {
    it("names the element the answer takes the user to", () => {
        expect(gotoAsked("The centre is here [[goto:n12]] [[n12]].")).toBe(
            "n12",
        );
        expect(gotoAsked("No marker [[n12]].")).toBeNull();
    });

    it("is a citation in the chat and gone from what is read aloud", () => {
        const r = renderCited("The centre is here [[goto:n12]].", known, label);
        expect(r.ids).toEqual(["n12"]);
        expect(r.html).not.toContain("goto");
        expect(speakable("Here [[goto:n12]].")).toBe("Here.");
    });

    it("adds no second number when the answer cites the element too", () => {
        // P02's "take me to the notise", through a tunnel: the model wrote both
        const chips = (t: string) =>
            renderCited(t, known, label).html.match(/class="unilens-cite"/g)
                ?.length ?? 0;
        expect(chips("In Service Info. [[n12]] [[goto:n12]]")).toBe(1);
        expect(chips("In Service Info [[goto:n12]] [[n12]].")).toBe(1);
        expect(chips("In Service Info [[goto:n12]] [[n3, n12]].")).toBe(2);
        // another element cited: the go-to still counts as its own source
        expect(chips("In Service Info [[n3]] [[goto:n12]].")).toBe(2);
        expect(
            renderCited("Here [[n12]] [[goto:n12]]", known, label).ids,
        ).toEqual(["n12"]);
        expect(chips("In Service Info [[goto:n12]] [[n3], [n12]].")).toBe(2);
        // a malformed citation is none: the go-to stays the element's number
        for (const t of [
            "Here [[goto:n12]] [n12].",
            "Here [[goto:n12]] [[n12 n3]].",
        ]) {
            expect(chips(t), t).toBe(1);
            expect(renderCited(t, known, label).ids, t).toEqual(["n12"]);
        }
    });

    it("never shows half a marker while the answer streams", () => {
        const r = renderCited("The centre is here [[got", known, label, true);
        expect(r.html).toBe("The centre is here");
    });
});

describe("speakableWithSources (#28: read aloud says the numbers)", () => {
    const say = (t: string, p?: "inline" | "sentence" | "end" | "both") =>
        speakableWithSources(t, known, p);
    it("says each number where the chat shows it, numbered as the chips", () => {
        expect(say("Starter is {{$9}} [[n12]] and Team $29 [[n40]].")).toBe(
            "Starter is $9 (source 1) and Team $29 (source 2).",
        );
        // side by side, again, and an unknown id dropped
        expect(say("Both [[n12]] [[n40]]. Again [[n12]][[n99]].")).toBe(
            "Both (sources 1 and 2). Again (source 1).",
        );
    });
    it("after a sentence, and as a row of its own after the answer", () => {
        expect(say("Opens at 9:30 [[n12]]. Closes late.", "sentence")).toBe(
            "Opens at 9:30. (source 1) Closes late.",
        );
        expect(say("A [[n12]], B [[n40]], C [[n3]].", "end")).toBe(
            "A, B, C.\n\nSources: 1, 2 and 3.",
        );
        expect(say("Only A [[n12]].", "end")).toBe("Only A.\n\nSource: 1.");
    });
    it("both: once, in the text", () => {
        expect(say("A [[n12]] and B [[n40]].", "both")).toBe(
            "A (source 1) and B (source 2).",
        );
    });
    it("in Japanese", () => {
        expect(say("開館は{{9時30分}} [[n12]]です。")).toBe(
            "開館は9時30分（根拠1）です。",
        );
        expect(say("開館は9時 [[n12]]、閉館は5時 [[n40]]です。", "end")).toBe(
            "開館は9時、閉館は5時です。\n\n根拠：1と2。",
        );
    });
    it("never takes a slot character from the reply", () => {
        expect(say("Price $9 \uE0FF9\uE0FF [[n12]].")).toBe(
            "Price $9 9 (source 1).",
        );
    });
    it("numbers only the markers the chat shows", () => {
        expect(say("Price [[{{n12}}]]. Team [[n40]].")).toBe(
            "Price [[n12]]. Team (source 1).",
        );
    });
    it("an English answer with a full-width sign stays English", () => {
        expect(say("The price is ￥4,378 [[n12]].")).toBe(
            "The price is ￥4,378 (source 1).",
        );
    });
    it("no sources: as speakable", () => {
        expect(say("Nothing cited [[n99]].")).toBe(
            speakable("Nothing cited [[n99]]."),
        );
    });
});

describe("a source cited several times in a row: only the last number (Yotam, 2026-10-17)", () => {
    const k = (id: string) => ["n3", "n12", "n476"].includes(id);
    const chips = (html: string) =>
        [...html.matchAll(/class="unilens-cite" data-cite="(n\d+)"/g)].map(
            (c) => c[1],
        );
    const p03 =
        "The keep is open {{daily from 9:00 to 17:00}}[[n476]], with {{last entry at 16:30}}[[n476]]. It is closed {{29–31 December}}[[n476]], and stays open until {{20:00 during the Lantern Festival weekend}}[[n476]].";

    it("one number at the run's end; every phrase keeps its underline", () => {
        const r = renderCited(p03, k, label, false, undefined, undefined, true);
        expect(chips(r.html)).toEqual(["n476"]);
        expect(r.html.match(/class="unilens-cite-end"/g)).toHaveLength(4);
        expect(r.html).toMatch(
            /weekend<\/span><button[^>]*>1<\/button><\/span>\.$/,
        );
        expect(r.html).toContain(">00</span></span>, with");
    });

    it("another source between, or a new paragraph or list item, starts a new run", () => {
        const r = (t: string) => chips(renderCited(t, k, label).html);
        expect(r("A [[n3]], B [[n12]], C [[n3]].")).toEqual([
            "n3",
            "n12",
            "n3",
        ]);
        expect(r("A [[n3]].\n\nB [[n3]].")).toEqual(["n3", "n3"]);
        expect(r("- A [[n3]]\n- B [[n3]]")).toEqual(["n3", "n3"]);
        expect(r("A [[n3]], B [[n3]] [[n12]].")).toEqual(["n3", "n12"]);
    });

    it("both keeps its row; sentence and end are as before", () => {
        const both = renderCited(
            "A [[n3]], B [[n3]].",
            k,
            label,
            false,
            undefined,
            undefined,
            false,
            "both",
        );
        expect(chips(both.html)).toEqual(["n3", "n3"]); // once in the text, once in the row
        const sentence = renderCited(
            "A [[n3]], B [[n3]]. C [[n3]].",
            k,
            label,
            false,
            undefined,
            undefined,
            false,
            "sentence",
        );
        expect(chips(sentence.html)).toEqual(["n3", "n3"]);
    });

    it("is read aloud the same way", () => {
        expect(speakableWithSources("A [[n3]], B [[n3]].", k)).toBe(
            "A, B (source 1).",
        );
        expect(speakableWithSources("A [[n3]].\n\nB [[n3]].", k)).toBe(
            "A (source 1).\n\nB (source 1).",
        );
        // the words keep the gap the number leaves (Codex review)
        const say = (t: string) => speakableWithSources(t, k);
        expect(say("A [[n3]]B [[n3]].")).toBe("A B (source 1).");
        expect(say("A [[n3]] , B [[n3]].")).toBe("A, B (source 1).");
        // a shown number right before a run's start: one space, not two (checker)
        expect(say("Low price [[n3]] [[n12]] and free shipping [[n12]].")).toBe(
            "Low price (source 1) and free shipping (source 2).",
        );
        const html = renderCited(
            "Low price [[n3]] [[n12]] and free shipping [[n12]].",
            k,
            label,
        ).html;
        expect(html).not.toMatch(/\s\s/);
        expect(html).toMatch(/<\/button>\sand free/); // one (no-break) space
        expect(say("月額4,378円 [[n3]] なので安い[[n3]]。")).toBe(
            "月額4,378円なので安い（根拠1）。",
        );
        // a line break before a line-leading number starts a new run
        expect(say("A [[n3]]\n[[n3]] B")).toBe("A (source 1)\n(source 1) B");
    });
});
