import { describe, expect, expectTypeOf, it } from "vitest";
import { APIError, box, choice, noul, score, typesafe } from "../src/api.ts";

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });

describe("typesafe api", () => {
  it("posts questions and returns typed answers", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const client = typesafe({
      apiKey: "k",
      baseURL: "https://example.test/",
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init! });
        return json({
          model: "jev-latest",
          answers: {
            billing: { type: "noul", noul: 0.9 },
            tone: {
              type: "choice",
              choice: "calm",
              confidence: 0.8,
              probabilities: { calm: 0.8, angry: 0.2 },
            },
            urgency: {
              type: "score",
              score: 1.5,
              confidence: 0.7,
              legend: { 0: "low", 1: "high" },
              probabilities: { 0: 0.5, 1: 0.5 },
            },
          },
          usage: { input_tokens: 1, output_tokens: 2 },
        });
      },
    });

    const { answers } = await client.systemOne({
      state: "I was charged twice",
      questions: {
        billing: noul("Is this about billing?"),
        tone: choice("Tone?", { calm: null, angry: null }),
        urgency: score("Urgency?", ["low", "high"]),
      },
    });

    expect(answers.billing.noul).toBe(0.9);
    expect(answers.tone.choice).toBe("calm");
    expect(answers.urgency.legend[1]).toBe("high");

    const { url, init } = calls[0]!;
    expect(url).toBe("https://example.test/v1/systemone");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer k");
    expect(JSON.parse(init.body as string).model).toBe("jev-latest");
  });

  it("lists models", async () => {
    const client = typesafe({
      apiKey: "k",
      fetch: async () => json({ models: [{ name: "jev-latest" }] }),
    });
    expect(await client.models()).toEqual([{ name: "jev-latest" }]);
  });

  it("throws APIError on non-2xx", async () => {
    const client = typesafe({
      apiKey: "k",
      fetch: async () =>
        json({ error: { message: "bad key" } }, 401, { "x-typesafe-request-id": "req_1" }),
    });
    const err = await client.systemOne({ state: null, questions: { q: noul() } }).catch((e) => e);
    expect(err).toBeInstanceOf(APIError);
    expect(err.status).toBe(401);
    expect(err.requestId).toBe("req_1");
    expect(err.message).toBe("401 bad key");
  });

  it("reads TYPESAFE_* env variables when options are omitted", async () => {
    const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
    const saved = g.process;
    g.process = {
      env: {
        TYPESAFE_API_KEY: " env-key ",
        TYPESAFE_BASE_URL: "https://env.test",
        TYPESAFE_DEFAULT_MODEL: "env-model",
      },
    };
    try {
      let seen: { url: string; init: RequestInit } | undefined;
      const client = typesafe({
        fetch: async (url, init) => {
          seen = { url: String(url), init: init! };
          return json({ model: "m", answers: {}, usage: { input_tokens: 0, output_tokens: 0 } });
        },
      });
      await client.systemOne({ state: null, questions: { q: noul() } });
      expect(seen!.url).toBe("https://env.test/v1/systemone");
      expect((seen!.init.headers as Record<string, string>).Authorization).toBe("Bearer env-key");
      expect(JSON.parse(seen!.init.body as string).model).toBe("env-model");

      g.process = { env: { TYPESAFE_API_KEY: "  " } };
      expect(() => typesafe()).toThrow(/TYPESAFE_API_KEY/);
    } finally {
      g.process = saved;
    }
  });

  it("routes through AI Gateway when only AI_GATEWAY_API_KEY is set", async () => {
    const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
    const saved = g.process;
    g.process = { env: { AI_GATEWAY_API_KEY: "gw-key", TYPESAFE_DEFAULT_MODEL: "ignored" } };
    try {
      let seen: { url: string; init: RequestInit } | undefined;
      const client = typesafe({
        fetch: async (url, init) => {
          seen = { url: String(url), init: init! };
          return json({
            answers: {
              billing: { type: "boolean", probability: 0.9 },
              tone: { type: "choice", choice: "calm", probabilities: { calm: 0.8, angry: 0.2 } },
              urgency: { type: "score", score: 1.5, probabilities: { 0: 0.5, 1: 0.5 } },
              bare: { type: "choice", choice: "a" },
            },
            usage: { inputTokens: 1, outputTokens: 2 },
          });
        },
      });
      const result = await client.systemOne({
        state: null,
        questions: {
          billing: noul(),
          tone: choice("Tone?", { calm: null, angry: null }),
          urgency: score("Urgency?", ["low", "high"]),
          bare: choice("Bare?", { a: null, b: null }),
        },
      });
      expect(result).toEqual({
        model: "typesafe-ai/jev",
        answers: {
          billing: { type: "noul", noul: 0.9 },
          tone: {
            type: "choice",
            choice: "calm",
            confidence: 0.6,
            probabilities: { calm: 0.8, angry: 0.2 },
          },
          bare: { type: "choice", choice: "a", confidence: 0, probabilities: {} },
          urgency: {
            type: "score",
            score: 1.5,
            confidence: 0,
            legend: { 0: "low", 1: "high" },
            probabilities: { 0: 0.5, 1: 0.5 },
          },
        },
        usage: { input_tokens: 1, output_tokens: 2 },
      });

      expect(seen!.url).toBe("https://ai-gateway.vercel.sh/v4/ai/evaluation-model");
      expect(seen!.init.headers).toMatchObject({
        Authorization: "Bearer gw-key",
        "ai-gateway-protocol-version": "0.0.1",
        "ai-gateway-auth-method": "api-key",
        "ai-evaluation-model-specification-version": "4",
        "ai-model-id": "typesafe-ai/jev",
      });
      expect(JSON.parse(seen!.init.body as string)).toEqual({
        state: "",
        questions: {
          billing: { type: "boolean", instructions: "" },
          tone: { type: "choice", instructions: "Tone?", criteria: { calm: null, angry: null } },
          urgency: { type: "score", instructions: "Urgency?", criteria: ["low", "high"] },
          bare: { type: "choice", instructions: "Bare?", criteria: { a: null, b: null } },
        },
      });
      await expect(client.models()).rejects.toThrow(/not available/);
      expect(() => typesafe({ provider: "typesafe" })).toThrow(/TYPESAFE_API_KEY/);
    } finally {
      g.process = saved;
    }
  });

  it("uses VERCEL_OIDC_TOKEN when no key is set", async () => {
    const g = globalThis as { process?: { env?: Record<string, string | undefined> } };
    const saved = g.process;
    g.process = { env: { VERCEL_OIDC_TOKEN: "oidc-token" } };
    try {
      let seen: RequestInit | undefined;
      const client = typesafe({
        fetch: async (_url, init) => {
          seen = init!;
          return json({ answers: { q: { type: "boolean", probability: 0.5 } } });
        },
      });
      await client.systemOne({ state: "x", questions: { q: noul("Q?") } });
      expect(seen!.headers).toMatchObject({
        Authorization: "Bearer oidc-token",
        "ai-gateway-auth-method": "oidc",
      });

      g.process = { env: { VERCEL_OIDC_TOKEN: "oidc-token", AI_GATEWAY_API_KEY: "gw-key" } };
      await typesafe({
        fetch: async (_url, init) => ((seen = init!), json({ answers: {} })),
      }).systemOne({ state: "x", questions: { q: noul("Q?") } });
      expect(seen!.headers).toMatchObject({
        Authorization: "Bearer gw-key",
        "ai-gateway-auth-method": "api-key",
      });
    } finally {
      g.process = saved;
    }
  });

  it("supports explicit provider options", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const client = typesafe({
      apiKey: "gw-key",
      provider: "vercel",
      baseURL: "https://gw.test/",
      model: "typesafe-ai/custom",
      vercel: { zeroDataRetention: true },
      fetch: async (url, init) => {
        seen = { url: String(url), init: init! };
        return json({ answers: { q: { type: "boolean", probability: 0.5 } } });
      },
    });
    const { usage, model } = await client.systemOne(
      { state: "x", questions: { q: noul("Q?") }, model: "jev" },
      { headers: { "ai-gateway-auth-method": "custom" } },
    );
    expect(usage).toEqual({ input_tokens: 0, output_tokens: 0 });
    expect(model).toBe("typesafe-ai/jev");
    expect(seen!.url).toBe("https://gw.test/evaluation-model");
    expect(seen!.init.headers).toMatchObject({
      "ai-model-id": "typesafe-ai/jev",
      "ai-gateway-auth-method": "custom",
    });
    expect(JSON.parse(seen!.init.body as string).providerOptions).toEqual({
      gateway: { zeroDataRetention: true },
    });
  });

  it("sends the long context header when enabled", async () => {
    const headers: Record<string, string>[] = [];
    const fetch: typeof globalThis.fetch = async (_url, init) => {
      headers.push(init!.headers as Record<string, string>);
      return json({ model: "m", answers: {}, usage: { input_tokens: 0, output_tokens: 0 } });
    };
    const req = { state: null, questions: { q: noul() } };
    const client = typesafe({ apiKey: "k", longContext: true, fetch });
    await client.systemOne(req);
    await client.systemOne(req, { headers: { "TypeSafe-Danger-Zone-Long-Context": "false" } });
    await typesafe({ apiKey: "k", fetch }).systemOne(req);
    expect(headers[0]).toMatchObject({
      "TypeSafe-Danger-Zone-Long-Context": "true",
      Authorization: "Bearer k",
    });
    expect(headers[1]!["TypeSafe-Danger-Zone-Long-Context"]).toBe("false");
    expect(headers[2]).not.toHaveProperty("TypeSafe-Danger-Zone-Long-Context");
    expect(() => typesafe({ apiKey: "k", provider: "vercel", longContext: true })).toThrow(
      /longContext/,
    );
  });

  it("gzips large bodies for the TypeSafe API only", async () => {
    const sent: RequestInit[] = [];
    const fetch: typeof globalThis.fetch = async (_url, init) => {
      sent.push(init!);
      return json({ model: "m", answers: {}, usage: { input_tokens: 0, output_tokens: 0 } });
    };
    const big = { state: "x".repeat(2000), questions: { q: noul("Q?") } };
    const small = { state: "x", questions: { q: noul("Q?") } };
    await typesafe({ apiKey: "k", fetch }).systemOne(big);
    await typesafe({ apiKey: "k", fetch }).systemOne(small);
    await typesafe({ apiKey: "k", fetch, compress: false }).systemOne(big);
    await typesafe({ apiKey: "k", fetch, provider: "vercel" }).systemOne(big);

    const encoding = sent.map((i) => (i.headers as Record<string, string>)["Content-Encoding"]);
    expect(encoding).toEqual(["gzip", undefined, undefined, undefined]);
    expect((sent[0]!.headers as Record<string, string>)["Content-Type"]).toBe("application/json");
    const body = sent[0]!.body as ArrayBuffer;
    expect(body.byteLength).toBeLessThan(1000);
    const text = await new Response(
      new Response(body).body!.pipeThrough(new DecompressionStream("gzip")),
    ).text();
    expect(JSON.parse(text)).toEqual({ ...big, model: "jev-latest" });
    expect(typeof sent[1]!.body).toBe("string");
    expect(typeof sent[2]!.body).toBe("string");
    expect(typeof sent[3]!.body).toBe("string");
  });

  it("rejects non-finite numbers before sending", async () => {
    const fetch = () => Promise.reject(new Error("no"));
    const client = typesafe({ apiKey: "k", fetch });
    const q = { q: noul("Q?") };
    await expect(
      client.systemOne({ state: { items: [{ price: NaN }] }, questions: q }),
    ).rejects.toThrow("Expected a finite number at state.items.0.price, got NaN.");
    await expect(
      client.systemOne({ state: null, questions: { q: noul({ limit: -Infinity }) } }),
    ).rejects.toThrow(/questions\.q\.instructions\.limit, got -Infinity/);
    const gateway = typesafe({ apiKey: "k", provider: "vercel", fetch });
    await expect(gateway.systemOne({ state: [1, Infinity], questions: q })).rejects.toThrow(
      /state\.1, got Infinity/,
    );
  });

  it("uploads images as multipart parts referenced in the request", async () => {
    const sent: RequestInit[] = [];
    const client = typesafe({
      apiKey: "k",
      fetch: async (_url, init) => {
        sent.push(init!);
        return json({
          model: "m",
          answers: {
            mug: {
              type: "box",
              box: { top: 0.2, bottom: 0.6, left: 0.1, right: 0.5 },
              confidence: 0.9,
            },
            gesture: { type: "choice", choice: "fist", confidence: 0.5, probabilities: {} },
          },
          usage: { input_tokens: 0, output_tokens: 0 },
        });
      },
    });
    const photo = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
    const thumb = new Uint8Array([4, 5]);
    // A Node.js Buffer has `toJSON`; the image is still found.
    class Buffer extends Uint8Array {
      toJSON() {
        return { type: "Buffer" };
      }
    }
    const fist = new Buffer([6]);
    const { answers } = await client.systemOne({
      state: { photo, again: photo, long: "x".repeat(2000) },
      questions: {
        mug: box(["the mug in `photo`, like", thumb]),
        gesture: choice("Gesture?", { thumbs_up: thumb, fist: { examples: [fist] } }),
      },
    });
    expectTypeOf(answers.mug.box.top).toEqualTypeOf<number>();
    expectTypeOf(answers.mug.confidence).toEqualTypeOf<number | null>();
    expectTypeOf(answers.gesture.choice).toEqualTypeOf<"thumbs_up" | "fist">();

    const init = sent[0]!;
    const headers = init.headers as Record<string, string>;
    expect(headers["TypeSafe-Danger-Zone-Images"]).toBe("true");
    expect(headers).not.toHaveProperty("Content-Type");
    expect(headers).not.toHaveProperty("Content-Encoding");
    const form = init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    const names = [...form.keys()];
    expect(names).toHaveLength(4);
    expect(names[0]).toBe("request");
    const request = form.get("request") as Blob;
    expect(request.type).toBe("application/json");
    const body = JSON.parse(await request.text());
    const [p, t, f] = names.slice(1);
    expect(body.state).toEqual({ photo: p, again: p, long: "x".repeat(2000) });
    expect(body.questions).toEqual({
      mug: { type: "box", instructions: ["the mug in `photo`, like", t] },
      gesture: {
        type: "choice",
        instructions: "Gesture?",
        criteria: { thumbs_up: t, fist: { examples: [f] } },
      },
    });
    expect(body.assets).toEqual({
      [p!]: { type: "image", part: p },
      [t!]: { type: "image", part: t },
      [f!]: { type: "image", part: f },
    });
    expect(p).toMatch(/^[\da-f]{8}-[\da-f]{4}-/);
    expect(new Uint8Array(await (form.get(p!) as Blob).arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect((form.get(p!) as Blob).type).toBe("image/png");
    expect(new Uint8Array(await (form.get(t!) as Blob).arrayBuffer())).toEqual(thumb);
    expect(new Uint8Array(await (form.get(f!) as Blob).arrayBuffer())).toEqual(new Uint8Array([6]));
  });

  it("sends the images header for box questions and keeps JSON without images", async () => {
    const sent: RequestInit[] = [];
    const fetch: typeof globalThis.fetch = async (_url, init) => {
      sent.push(init!);
      return json({ model: "m", answers: {}, usage: { input_tokens: 0, output_tokens: 0 } });
    };
    const client = typesafe({ apiKey: "k", fetch });
    await client.systemOne({ state: "a3f1-photo", questions: { mug: box("the mug") } });
    await client.systemOne(
      { state: "x", questions: { mug: box("the mug") } },
      { headers: { "TypeSafe-Danger-Zone-Images": "false" } },
    );
    await client.systemOne({ state: "x", questions: { q: noul("Q?") } });
    const headers = sent.map((i) => i.headers as Record<string, string>);
    expect(headers[0]).toMatchObject({
      "TypeSafe-Danger-Zone-Images": "true",
      "Content-Type": "application/json",
    });
    expect(headers[1]!["TypeSafe-Danger-Zone-Images"]).toBe("false");
    expect(headers[2]).not.toHaveProperty("TypeSafe-Danger-Zone-Images");
    expect(JSON.parse(sent[0]!.body as string)).toEqual({
      state: "a3f1-photo",
      questions: { mug: { type: "box", instructions: "the mug" } },
      model: "jev-latest",
    });
  });

  it("rejects images and box questions through AI Gateway", async () => {
    const gateway = typesafe({
      apiKey: "k",
      provider: "vercel",
      fetch: () => Promise.reject(new Error("no")),
    });
    expect(() => gateway.systemOne({ state: null, questions: { mug: box("the mug") } })).toThrow(
      /Box questions are not available/,
    );
    await expect(
      gateway.systemOne({ state: new Blob([]), questions: { q: noul("Q?") } }),
    ).rejects.toThrow(/Images are not available/);
  });

  it("maps jev aliases to the gateway model ID", async () => {
    const ids: string[] = [];
    const client = typesafe({
      apiKey: "gw-key",
      provider: "vercel",
      fetch: async (_url, init) => {
        ids.push((init!.headers as Record<string, string>)["ai-model-id"]!);
        return json({ answers: {} });
      },
    });
    for (const model of ["jev-latest", "jev-preview", "jev-1.14.0", "typesafe-ai/jev-latest"])
      await client.systemOne({ state: "x", questions: { q: noul("Q?") }, model });
    expect(ids).toEqual([
      "typesafe-ai/jev",
      "typesafe-ai/jev",
      "typesafe-ai/jev-1.14.0",
      "typesafe-ai/jev-latest",
    ]);
  });

  it("validates questions before sending", () => {
    const client = typesafe({ apiKey: "k", fetch: () => Promise.reject(new Error("no")) });
    expect(() => client.systemOne({ state: null, questions: {} })).toThrow(/at least one/i);
    expect(() =>
      client.systemOne({
        state: null,
        questions: { s: { type: "score", criteria: ["one"] as never } },
      }),
    ).toThrow(/2 to 10 levels/);
    expect(() =>
      client.systemOne({
        state: null,
        questions: { c: { type: "choice", criteria: { a: null } } },
      }),
    ).toThrow(/2 to 255 options/);
  });
});
