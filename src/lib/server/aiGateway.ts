import { z } from "zod";
import { config } from "./config";

export const GATEWAY_URL = "https://ai-gateway.vercel.sh/v1";

export function isGateway(baseURL: string) {
	return baseURL?.replace(/\/$/, "") === GATEWAY_URL;
}

// Resolve credentials against the actual destination, including per-model endpoint overrides.
// The Gateway key must never become an HF_TOKEN (also used for Hub and transcription calls).
export function inferenceKey(baseURL: string) {
	if (isGateway(baseURL)) {
		if (!config.AI_GATEWAY_API_KEY) {
			throw new Error(
				"Set AI_GATEWAY_API_KEY in .env.local and restart Chat UI to use Vercel AI Gateway."
			);
		}
		return config.AI_GATEWAY_API_KEY;
	}
	return config.OPENAI_API_KEY || config.HF_TOKEN;
}

export function userAuthHeaders(
	baseURL: string,
	locals: App.Locals | undefined
): Record<string, string> {
	return !isGateway(baseURL) && config.USE_USER_TOKEN === "true" && locals?.token
		? { Authorization: `Bearer ${locals.token}` }
		: {};
}

const gatewayCatalog = z.object({
	data: z.array(
		z.object({
			id: z.string(),
			type: z.string(),
			name: z.string().optional(),
			description: z.string().optional(),
			context_window: z.number().optional(),
			tags: z.array(z.string()).optional(),
			modalities: z
				.object({
					input: z.array(z.string()),
					output: z.array(z.string()),
				})
				.optional(),
			reasoning_options: z
				.array(
					z.object({
						type: z.string(),
						values: z.array(z.string()).optional(),
					})
				)
				.optional(),
		})
	),
});

export function gatewayModels(json: unknown, preferred?: string) {
	const models = gatewayCatalog
		.parse(json)
		.data.filter(
			(m) =>
				m.type === "language" &&
				!m.id.endsWith("-batch") &&
				(!m.modalities ||
					(m.modalities.input.includes("text") && m.modalities.output.includes("text")))
		);
	const index = models.findIndex((m) => m.id === preferred);
	if (index > 0) models.unshift(...models.splice(index, 1));
	return models.map((m) => ({
		id: m.id,
		name: m.id,
		displayName: m.name || m.id,
		description: m.description,
		contextLength: m.context_window && m.context_window > 0 ? m.context_window : undefined,
		multimodal: m.modalities?.input.includes("image") ?? m.tags?.includes("vision") ?? false,
		supportsTools: m.tags?.includes("tool-use") ?? false,
		// The UI offers these three levels. Some reasoning models only support a toggle.
		supportsReasoning:
			m.reasoning_options?.some(
				(o) => o.type === "effort" && ["low", "medium", "high"].every((v) => o.values?.includes(v))
			) ?? false,
	}));
}
