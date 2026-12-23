import { afterEach, describe, expect, it, vi } from "vitest";
import { GATEWAY_URL, gatewayModels, inferenceKey } from "./aiGateway";
import { config } from "./config";

vi.mock("$lib/server/database", () => ({ collections: {}, ready: Promise.resolve() }));
vi.mock("$lib/server/config", () => ({
	config: {
		OPENAI_BASE_URL: "https://ai-gateway.vercel.sh/v1/",
		AI_GATEWAY_API_KEY: "gateway-test",
		OPENAI_API_KEY: "other-test",
		HF_TOKEN: "hub-test",
		USE_USER_TOKEN: "true",
	},
}));

afterEach(() => vi.unstubAllGlobals());

describe("Vercel AI Gateway", () => {
	it("lists chat models, promotes the preferred model and maps capabilities", () => {
		const models = gatewayModels(
			{
				data: [
					{ id: "video", type: "video" },
					{ id: "embed", type: "embedding" },
					{ id: "a/chat-batch", type: "language" },
					{ id: "a/text", type: "language", reasoning_options: [{ type: "toggle" }] },
					{
						id: "b/chat",
						type: "language",
						name: "Chat",
						context_window: 64000,
						modalities: { input: ["text", "image"], output: ["text"] },
						tags: ["tool-use"],
						reasoning_options: [{ type: "effort", values: ["low", "medium", "high"] }],
					},
				],
			},
			"b/chat"
		);
		expect(models.map((m) => m.id)).toEqual(["b/chat", "a/text"]);
		expect(models[0]).toMatchObject({
			displayName: "Chat",
			contextLength: 64000,
			multimodal: true,
			supportsTools: true,
			supportsReasoning: true,
		});
		expect(models[1]).toMatchObject({
			multimodal: false,
			supportsTools: false,
			supportsReasoning: false,
		});
	});

	it("keeps keys isolated and fails clearly when no Gateway key is configured", () => {
		expect(inferenceKey("https://other.test/v1")).toBe("other-test");
		expect(inferenceKey(GATEWAY_URL + "/")).toBe("gateway-test");
		config.AI_GATEWAY_API_KEY = "";
		try {
			expect(() => inferenceKey(GATEWAY_URL)).toThrow("AI_GATEWAY_API_KEY");
		} finally {
			config.AI_GATEWAY_API_KEY = "gateway-test";
		}
	});

	it("streams through the chat endpoint without sending a signed-in user's token", async () => {
		const { endpointOai } = await import("./endpoints/openai/endpointOai");
		const fetchMock = vi.fn(
			async (_url: string, _init: RequestInit) =>
				new Response(
					'data: {"id":"1","object":"chat.completion.chunk","created":0,"model":"b/chat","choices":[{"index":0,"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
					{ headers: { "content-type": "text/event-stream" } }
				)
		);
		vi.stubGlobal("fetch", fetchMock);
		const endpoint = await endpointOai({
			type: "openai",
			baseURL: GATEWAY_URL,
			model: { id: "b/chat", parameters: {} },
		});
		const stream = await endpoint({
			messages: [{ from: "user", content: "hey" }],
			locals: { token: "user-test" } as App.Locals,
		});
		let answer = "";
		for await (const event of stream) answer += event.token.text;
		expect(answer).toBe("hi");
		const [url, init] = fetchMock.mock.calls[0];
		expect(String(url)).toBe(GATEWAY_URL + "/chat/completions");
		expect(new Headers(init.headers).get("Authorization")).toBe("Bearer gateway-test");
		expect(JSON.parse(String(init.body))).toMatchObject({ model: "b/chat", stream: true });
	});
});
