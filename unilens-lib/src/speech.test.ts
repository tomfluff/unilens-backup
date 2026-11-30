import { afterEach, describe, expect, it, vi } from "vitest";
import { updateSetting } from "./settings";
import {
    listen,
    micKind,
    pauseSpeaking,
    resumeSpeaking,
    speak,
    speakSample,
    stopSpeaking,
    unlockAudioOnPress,
} from "./speech";

/** the study log's events, kept for the test to read */
const logged = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("./studyLog", () => ({
    logEvent: (type: string, fields: Record<string, unknown> = {}) =>
        logged.push({ type, ...fields }),
    studyUrl: (u: string) => u,
}));

/** a stand-in for the browser's SpeechRecognition that the test drives by hand */
class FakeRecognition {
    static last: FakeRecognition;
    lang = "";
    interimResults = false;
    onresult: (e: unknown) => void = () => {};
    onend: () => void = () => {};
    onerror: () => void = () => {};
    start = vi.fn();
    stop = vi.fn(() => this.onend());
    abort = vi.fn();
    constructor() {
        FakeRecognition.last = this;
    }
}

const w = window as unknown as { SpeechRecognition?: unknown };
afterEach(() => {
    w.SpeechRecognition = undefined;
    vi.unstubAllGlobals();
});

describe("listen", () => {
    it("ends once when the browser fires error and then end", () => {
        w.SpeechRecognition = FakeRecognition;
        const onEnd = vi.fn();
        listen(() => {}, onEnd);
        FakeRecognition.last.onerror();
        FakeRecognition.last.onend();
        expect(onEnd).toHaveBeenCalledTimes(1);
    });

    it("delivers on stop, and cancels without delivering", () => {
        w.SpeechRecognition = FakeRecognition;
        const onEnd = vi.fn();
        const stop = listen(() => {}, onEnd);
        stop?.();
        expect(onEnd).toHaveBeenCalledTimes(1);

        const onEnd2 = vi.fn();
        const cancel = listen(() => {}, onEnd2);
        cancel?.(true);
        expect(FakeRecognition.last.abort).toHaveBeenCalled();
        // whatever the browser fires after an abort, nothing is sent
        FakeRecognition.last.onend();
        expect(onEnd2).not.toHaveBeenCalled();
    });

    it("says it is live once the browser starts hearing, not at the press", () => {
        w.SpeechRecognition = FakeRecognition;
        logged.length = 0;
        const onLive = vi.fn();
        listen(
            () => {},
            () => {},
            "en",
            onLive,
        );
        expect(onLive).not.toHaveBeenCalled();
        const rec = FakeRecognition.last as unknown as {
            onstart?: () => void;
            onaudiostart: () => void;
        };
        // start comes while the mic is still being set up: not yet
        rec.onstart?.();
        expect(onLive).not.toHaveBeenCalled();
        rec.onaudiostart();
        rec.onaudiostart();
        expect(onLive).toHaveBeenCalledTimes(1);
        expect(logged).toEqual([
            expect.objectContaining({
                type: "mic",
                action: "live",
                engine: "browser",
            }),
        ]);
        // a browser without the start events: the first words say it hears
        const onLive2 = vi.fn();
        listen(
            () => {},
            () => {},
            "en",
            onLive2,
        );
        FakeRecognition.last.onresult({ results: [[{ transcript: "hi" }]] });
        expect(onLive2).toHaveBeenCalledTimes(1);
    });

    it("says nothing more once Stop is pressed, and drops a transcript after a cancel", () => {
        w.SpeechRecognition = FakeRecognition;
        const onLive = vi.fn();
        const stop = listen(
            () => {},
            () => {},
            "en",
            onLive,
        );
        const rec = FakeRecognition.last as unknown as {
            stop: ReturnType<typeof vi.fn>;
            onaudiostart: () => void;
        };
        // this browser's end comes later than the stop
        rec.stop.mockImplementation(() => {});
        stop?.();
        rec.onaudiostart();
        expect(onLive).not.toHaveBeenCalled();

        const onResult = vi.fn();
        const cancel = listen(onResult, () => {}, "en");
        cancel?.(true);
        FakeRecognition.last.onresult({ results: [[{ transcript: "late" }]] });
        expect(onResult).not.toHaveBeenCalled();
    });
});

describe("the mic's kind, for the log", () => {
    it("names the kind, never the owner", () => {
        expect(micKind("Ken's AirPods Pro")).toBe("headset");
        expect(micKind("ZoomAudioDevice")).toBe("virtual");
        expect(micKind("Default - MacBook Pro Microphone (Built-in)")).toBe(
            "built-in",
        );
        expect(micKind("Yeti Stereo Microphone (USB Audio)")).toBe("usb");
        expect(micKind("")).toBe("unknown");
        expect(micKind("Ken's mic")).toBe("other");
    });
});

/** a stand-in for WebAudio: pieces are recorded, and end when the test says so */
class FakeSource {
    buffer: { duration: number } | null = null;
    onended: (() => void) | null = null;
    startedAt = -1;
    stopped = false;
    connect() {}
    start(at: number) {
        this.startedAt = at;
    }
    stop() {
        this.stopped = true;
    }
}
class FakeAudioContext {
    static last: FakeAudioContext;
    currentTime = 0;
    state = "running";
    destination = {};
    sources: FakeSource[] = [];
    closed = false;
    constructor() {
        FakeAudioContext.last = this;
    }
    resume = vi.fn(async () => {
        this.state = "running";
    });
    suspend = vi.fn(async () => {
        this.state = "suspended";
    });
    close = vi.fn(async () => {
        this.closed = true;
        this.state = "closed";
    });
    createBuffer(_c: number, n: number, rate: number) {
        return {
            duration: n / rate,
            getChannelData: () => new Float32Array(n),
        };
    }
    createBufferSource() {
        const src = new FakeSource();
        this.sources.push(src);
        return src;
    }
}

/** a streamed PCM answer: the chunks, then the end */
const pcm = (...chunks: number[]) =>
    new Response(
        new ReadableStream({
            start(c) {
                for (const n of chunks) c.enqueue(new Uint8Array(n));
                c.close();
            },
        }),
        { headers: { "X-Audio-Sample-Rate": "24000" } },
    );

describe("speakSample", () => {
    afterEach(() => vi.unstubAllGlobals());
    it("fetches each voice and speed once, then plays it from what it kept", async () => {
        vi.stubGlobal("speechSynthesis", {
            speak: vi.fn(),
            cancel: vi.fn(),
            pause: vi.fn(),
        });
        vi.stubGlobal("SpeechSynthesisUtterance", class {});
        vi.stubGlobal("AudioContext", class extends FakeAudioContext {});
        const fetcher = vi.fn(async () => pcm(4800));
        vi.stubGlobal("fetch", fetcher);
        updateSetting("ttsSpeed", "normal");
        const states: string[] = [];
        await speakSample("a sample", (s) => states.push(s));
        await speakSample("a sample");
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(states).toEqual(["loading", "playing", "idle"]);
        // another speed: its own sample
        updateSetting("ttsSpeed", "fast");
        await speakSample("a sample");
        expect(fetcher).toHaveBeenCalledTimes(2);
        await speakSample("a sample");
        expect(fetcher).toHaveBeenCalledTimes(2);
        updateSetting("ttsSpeed", "normal");
    });
});

describe("speakSample, the browser holding the audio", () => {
    afterEach(() => vi.unstubAllGlobals());
    it("reads with the browser's voice instead of playing silence", async () => {
        const synth = { speak: vi.fn(), cancel: vi.fn(), pause: vi.fn() };
        vi.stubGlobal("speechSynthesis", synth);
        vi.stubGlobal("SpeechSynthesisUtterance", class {});
        class Held extends FakeAudioContext {
            override resume = vi.fn(async () => {});
            override state = "suspended" as AudioContextState;
        }
        vi.stubGlobal("AudioContext", Held);
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(4800)),
        );
        updateSetting("ttsSpeed", "slow");
        await speakSample("held");
        expect(synth.speak).toHaveBeenCalled();
        updateSetting("ttsSpeed", "normal");
    });
});

describe("speak", () => {
    afterEach(() => {
        stopSpeaking(); // no reading carries into the next test
        vi.unstubAllGlobals();
    });
    const setup = () => {
        const synth = {
            speak: vi.fn(),
            cancel: vi.fn(),
            pause: vi.fn(),
            speaking: false,
            paused: false,
        };
        vi.stubGlobal("speechSynthesis", synth);
        vi.stubGlobal("SpeechSynthesisUtterance", class {});
        // a context of its own: every reading in the test shares it
        vi.stubGlobal("AudioContext", class extends FakeAudioContext {});
        return synth;
    };

    it("plays the reading as it arrives, then ends", async () => {
        setup();
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(14400, 14400, 2000)),
        );
        const states: string[] = [];
        await speak("hello", (s) => states.push(s));
        const ctx = FakeAudioContext.last;
        expect(states).toEqual(["loading", "playing"]);
        expect(ctx.sources.length).toBeGreaterThan(0);
        // pieces back to back, never in the past
        const starts = ctx.sources.map((s) => s.startedAt);
        expect(starts).toEqual([...starts].sort((a, b) => a - b));
        for (const src of ctx.sources) src.onended?.();
        expect(states.at(-1)).toBe("idle");
        // kept for the next reading (Safari: P04, P06)
        expect(ctx.closed).toBe(false);
    });

    it("asks with a POST and plays whole samples only", async () => {
        setup();
        const fetcher = vi.fn(async () => pcm(14401, 1));
        vi.stubGlobal("fetch", fetcher);
        await speak("hello");
        expect((fetcher.mock.calls[0] as unknown[])[0]).toMatch(
            /\/api\/tts\/stream$/,
        );
        expect(
            ((fetcher.mock.calls[0] as unknown[])[1] as RequestInit).method,
        ).toBe("POST");
        const total = FakeAudioContext.last.sources.reduce(
            (n, s) => n + (s.buffer?.duration ?? 0) * 24000,
            0,
        );
        expect(Math.round(total)).toBe(7201);
    });

    it("drops a reading stopped while its answer was on the way", async () => {
        const synth = setup();
        let arrive: (r: Response) => void = () => {};
        vi.stubGlobal(
            "fetch",
            vi.fn(() => new Promise<Response>((r) => (arrive = r))),
        );
        const reading = speak("hello");
        const ctx = FakeAudioContext.last;
        stopSpeaking();
        arrive(pcm(20000));
        await reading;
        expect(ctx.sources).toHaveLength(0);
        expect(synth.speak).not.toHaveBeenCalled();
    });

    it("hands over to the browser's voice when the backend's cannot start, and pauses it", async () => {
        const synth = setup();
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response("{}", { status: 502 })),
        );
        const states: string[] = [];
        await speak("hello", (s) => states.push(s));
        expect(synth.speak).toHaveBeenCalled();
        expect(states).not.toContain("idle");
        synth.speaking = true;
        pauseSpeaking();
        expect(synth.pause).toHaveBeenCalled();
    });

    it("uses the <audio> route of a backend without the streamed reading", async () => {
        setup();
        const fetcher = vi.fn(async (url: string) =>
            url.endsWith("/api/tts/stream")
                ? new Response("{}", { status: 404 })
                : new Response(JSON.stringify({ id: "x" })),
        );
        vi.stubGlobal("fetch", fetcher);
        const made: string[] = [];
        class OldAudio {
            paused = false;
            constructor(src: string) {
                made.push(src);
            }
            play() {
                return Promise.resolve();
            }
            pause() {
                this.paused = true;
            }
            removeAttribute() {}
            load() {}
        }
        vi.stubGlobal("Audio", OldAudio);
        await speak("hello");
        expect(made).toEqual(["/api/tts/x.mp3"]);
        expect(FakeAudioContext.last.sources).toEqual([]);
    });

    it("reads with the browser's voice when the browser keeps the audio suspended", async () => {
        const synth = setup();
        class BlockedContext extends FakeAudioContext {
            state = "suspended";
            resume = vi.fn(() => new Promise<void>(() => {}));
        }
        vi.stubGlobal("AudioContext", BlockedContext);
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(14400)),
        );
        const states: string[] = [];
        await speak("hello", (s) => states.push(s));
        expect(states).not.toContain("playing");
        expect(synth.speak).toHaveBeenCalled();
        expect(FakeAudioContext.last.sources).toEqual([]);
    });

    it("hands over to the browser's voice when the stream breaks before a sound", async () => {
        const synth = setup();
        vi.stubGlobal(
            "fetch",
            vi.fn(
                async () =>
                    new Response(
                        new ReadableStream({
                            start(c) {
                                c.enqueue(new Uint8Array(14400));
                            },
                            pull(c) {
                                c.error(new Error("connection lost"));
                            },
                        }),
                    ),
            ),
        );
        await speak("hello");
        // the first piece was scheduled 20 ms ahead and the context's clock has not moved
        expect(synth.speak).toHaveBeenCalled();
    });

    it("pauses and resumes the playing reading", async () => {
        setup();
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(14400)),
        );
        const states: string[] = [];
        await speak("hello", (s) => states.push(s));
        const ctx = FakeAudioContext.last;
        pauseSpeaking();
        expect(ctx.suspend).toHaveBeenCalled();
        expect(states.at(-1)).toBe("paused");
        resumeSpeaking();
        expect(ctx.resume).toHaveBeenCalled();
        expect(states.at(-1)).toBe("playing");
    });

    it("stops the pieces and closes the stream of a stopped reading", async () => {
        setup();
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(14400, 14400)),
        );
        await speak("hello");
        const ctx = FakeAudioContext.last;
        stopSpeaking();
        expect(ctx.sources.every((s) => s.stopped)).toBe(true);
        expect(ctx.closed).toBe(false);
    });

    it("plays a new reading while a pause is still taking effect", async () => {
        setup();
        /** suspend and resume take effect later, in the order they were asked */
        const asked: string[] = [];
        class Slow extends FakeAudioContext {
            override suspend = vi.fn(async () => {
                asked.push("suspended");
            });
            override resume = vi.fn(async () => {
                asked.push("running");
            });
            settle() {
                if (asked.length) this.state = asked.at(-1) as string;
                asked.length = 0;
            }
        }
        vi.stubGlobal("AudioContext", Slow);
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(14400)),
        );
        await speak("first");
        const ctx = FakeAudioContext.last as Slow;
        ctx.settle();
        pauseSpeaking(); // still "running" until it settles
        await speak("second");
        ctx.settle();
        expect(ctx.state).toBe("running");
    });

    it("resumes on Play while the pause is still taking effect", async () => {
        setup();
        const asked: string[] = [];
        class Slow extends FakeAudioContext {
            override suspend = vi.fn(async () => {
                asked.push("suspended");
            });
            override resume = vi.fn(async () => {
                asked.push("running");
            });
        }
        vi.stubGlobal("AudioContext", Slow);
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(14400)),
        );
        await speak("hello");
        asked.length = 0;
        pauseSpeaking();
        resumeSpeaking(); // the context still says "running"
        expect(asked).toEqual(["suspended", "running"]);
    });

    it("makes a new context in place of one iOS interrupted", async () => {
        setup();
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(14400)),
        );
        await speak("hello");
        const first = FakeAudioContext.last;
        first.state = "interrupted";
        await speak("again");
        expect(FakeAudioContext.last).not.toBe(first);
        expect(first.close).toHaveBeenCalled();
    });

    it("plays an automatic reading in the audio a press started (Safari)", async () => {
        const synth = setup();
        /** Safari (WebKit): a context starts only inside a press; started once,
         *  it plays, and resumes after a pause without one */
        let pressing = false;
        class SafariContext extends FakeAudioContext {
            override state = "suspended" as AudioContextState;
            unlocked = false;
            override resume = vi.fn(async () => {
                if (pressing) this.unlocked = true;
                if (this.unlocked) this.state = "running";
            });
        }
        vi.stubGlobal("AudioContext", SafariContext);
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(14400)),
        );
        unlockAudioOnPress();
        pressing = true;
        document.body.dispatchEvent(new MouseEvent("click", { bubbles: true }));
        pressing = false;
        const pressed = FakeAudioContext.last;
        await vi.waitFor(() => expect(pressed.state).toBe("running"));
        // the answer comes seconds later, outside the press
        const states: string[] = [];
        await speak("the answer", (s) => states.push(s));
        expect(FakeAudioContext.last).toBe(pressed);
        expect(states).toContain("playing");
        expect(synth.speak).not.toHaveBeenCalled();
        // paused, then stopped: the next reading still plays
        pauseSpeaking();
        stopSpeaking();
        await speak("the next answer");
        expect(FakeAudioContext.last).toBe(pressed);
        expect(synth.speak).not.toHaveBeenCalled();
    });

    it("keeps the new reading when the stopped one's piece reports its end late", async () => {
        setup();
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => pcm(14400)),
        );
        await speak("first");
        const first = FakeAudioContext.last;
        const states: string[] = [];
        await speak("second", (s) => states.push(s));
        const second = FakeAudioContext.last;
        first.sources[0].onended?.();
        expect(states.at(-1)).toBe("playing");
        pauseSpeaking();
        expect(second.suspend).toHaveBeenCalled();
    });
});

describe("a voice message the server turns into text", () => {
    /** a MediaRecorder the test drives: stop() flushes one chunk, then fires onstop */
    class FakeRecorder {
        static last: FakeRecorder | undefined;
        static isTypeSupported = () => true;
        state = "inactive";
        mimeType = "audio/webm";
        ondataavailable: (e: { data: Blob }) => void = () => {};
        onstop: () => void = () => {};
        constructor() {
            FakeRecorder.last = this;
        }
        onstart: () => void = () => {};
        start() {
            this.state = "recording";
            queueMicrotask(() => this.onstart());
        }
        stop = vi.fn(() => {
            this.state = "inactive";
            this.ondataavailable({ data: new Blob(["x"]) });
            queueMicrotask(() => this.onstop());
        });
    }
    const track = { stop: vi.fn() };
    /** the module with a mic and a recorder (read once, when it loads) */
    async function withMic() {
        FakeRecorder.last = undefined;
        track.stop.mockClear();
        vi.stubGlobal("MediaRecorder", FakeRecorder);
        Object.defineProperty(navigator, "mediaDevices", {
            configurable: true,
            value: { getUserMedia: async () => ({ getTracks: () => [track] }) },
        });
        vi.resetModules();
        return import("./speech");
    }
    afterEach(() => {
        Reflect.deleteProperty(navigator, "mediaDevices");
    });

    it("drops the message when Stop is pressed while it is being turned into text", async () => {
        const sp = await withMic();
        const fetch = vi.fn(
            (_url: string, init: RequestInit) =>
                new Promise((_res, reject) =>
                    init.signal?.addEventListener("abort", () =>
                        reject(new DOMException("aborted", "AbortError")),
                    ),
                ),
        );
        vi.stubGlobal("fetch", fetch);
        const onResult = vi.fn();
        const onEnd = vi.fn();
        const onError = vi.fn();
        const stop = sp.listenVoice(onResult, onEnd, "en", {
            engine: "openai",
            endOnPause: false,
            onError,
        });
        await vi.waitFor(() =>
            expect(FakeRecorder.last?.state).toBe("recording"),
        );
        stop?.(); // the message ends: it goes to the server
        await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
        stop?.(); // Stop again, while it is being turned into text
        await vi.waitFor(() => expect(onEnd).toHaveBeenCalledWith(true));
        await new Promise((r) => setTimeout(r));
        expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
        expect(onEnd).toHaveBeenCalledTimes(1);
        expect(onResult).not.toHaveBeenCalled();
        expect(onError).not.toHaveBeenCalled();
    });

    it("says it is live once the mic is granted, and logs its kind and peak", async () => {
        const sp = await withMic();
        logged.length = 0;
        let grant: (s: unknown) => void = () => {};
        const audioTrack = { stop: vi.fn(), label: "Ken's AirPods" };
        Object.defineProperty(navigator, "mediaDevices", {
            configurable: true,
            value: {
                getUserMedia: () =>
                    new Promise((r) => {
                        grant = r;
                    }),
            },
        });
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response(JSON.stringify({ text: "" }))),
        );
        const onLive = vi.fn();
        const onEnd = vi.fn();
        const stop = sp.listenVoice(() => {}, onEnd, "en", {
            engine: "openai",
            endOnPause: false,
            onLive,
        });
        // the browser is still asking for the mic: not live yet
        await new Promise((r) => setTimeout(r));
        expect(onLive).not.toHaveBeenCalled();
        grant({
            getTracks: () => [audioTrack],
            getAudioTracks: () => [audioTrack],
        });
        await vi.waitFor(() => expect(onLive).toHaveBeenCalledTimes(1));
        stop?.();
        await vi.waitFor(() => expect(onEnd).toHaveBeenCalled());
        const mic = logged.filter((e) => e.type === "mic");
        expect(mic[0]).toMatchObject({
            action: "live",
            engine: "server",
            device: "headset",
        });
        expect(mic[0].waitMs).toEqual(expect.any(Number));
        // jsdom has no WebAudio: the level isn't measured, and the message still goes
        expect(mic[1]).toMatchObject({
            action: "level",
            peak: null,
            speech: null,
        });
        expect(JSON.stringify(logged)).not.toContain("Ken");
    });

    it("says the level wasn't measured when the message ends before the first reading", async () => {
        const sp = await withMic();
        logged.length = 0;
        vi.stubGlobal(
            "AudioContext",
            class {
                state = "running";
                resume = async () => {};
                close = async () => {};
                createAnalyser = () => ({
                    fftSize: 0,
                    getFloatTimeDomainData: (b: Float32Array) => b.fill(0.1),
                });
                createMediaStreamSource = () => ({ connect: () => {} });
            },
        );
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response(JSON.stringify({ text: "hi" }))),
        );
        const onEnd = vi.fn();
        const stop = sp.listenVoice(() => {}, onEnd, "en", {
            engine: "openai",
            endOnPause: false,
        });
        await vi.waitFor(() =>
            expect(FakeRecorder.last?.state).toBe("recording"),
        );
        stop?.(); // within the first 100 ms
        await vi.waitFor(() => expect(onEnd).toHaveBeenCalled());
        expect(logged.find((e) => e.action === "level")).toMatchObject({
            peak: null,
            speech: null,
        });
    });

    it("logs the recording's peak level, and closes its audio", async () => {
        const sp = await withMic();
        logged.length = 0;
        const close = vi.fn(async () => {});
        vi.stubGlobal(
            "AudioContext",
            class {
                state = "running";
                resume = async () => {};
                close = close;
                createAnalyser = () => ({
                    fftSize: 0,
                    getFloatTimeDomainData: (b: Float32Array) => b.fill(0.1),
                });
                createMediaStreamSource = () => ({ connect: () => {} });
            },
        );
        vi.stubGlobal(
            "fetch",
            vi.fn(async () => new Response(JSON.stringify({ text: "hi" }))),
        );
        const onEnd = vi.fn();
        const stop = sp.listenVoice(() => {}, onEnd, "en", {
            engine: "openai",
            endOnPause: false,
        });
        await vi.waitFor(() =>
            expect(FakeRecorder.last?.state).toBe("recording"),
        );
        await new Promise((r) => setTimeout(r, 250)); // the level is read every 100 ms
        stop?.();
        await vi.waitFor(() => expect(onEnd).toHaveBeenCalled());
        expect(logged.find((e) => e.action === "level")).toMatchObject({
            peak: 0.1,
            speech: true,
        });
        expect(close).toHaveBeenCalled();
    });

    it("turns the mic off when the pause check cannot be set up", async () => {
        const sp = await withMic();
        vi.stubGlobal(
            "AudioContext",
            vi.fn(() => {
                throw new Error("no audio context");
            }),
        );
        const fetch = vi.fn();
        vi.stubGlobal("fetch", fetch);
        const onEnd = vi.fn();
        const onError = vi.fn();
        sp.listenVoice(() => {}, onEnd, "en", {
            engine: "openai",
            endOnPause: true,
            onError,
        });
        await vi.waitFor(() => expect(onEnd).toHaveBeenCalledTimes(1));
        expect(onError).toHaveBeenCalledTimes(1);
        expect(track.stop).toHaveBeenCalled();
        expect(FakeRecorder.last?.stop).toHaveBeenCalled();
        await new Promise((r) => setTimeout(r));
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe("the browser's family, for the read-aloud fallback log", () => {
    it("names the family only", async () => {
        const { browserFamily } = await import("./speech");
        const chrome =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
        expect(browserFamily(chrome)).toBe("Chrome");
        expect(browserFamily(`${chrome} Edg/131.0`)).toBe("Edge");
        expect(
            browserFamily(
                "Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
            ),
        ).toBe("Safari");
        expect(
            browserFamily(
                "Mozilla/5.0 (X11; Linux) Gecko/20100101 Firefox/131.0",
            ),
        ).toBe("Firefox");
    });
});
