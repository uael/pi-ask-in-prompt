/** A model with no API, for ask.py: it asks the questions of the file ASK_CASE, and logs each request to ASK_LOG. */

import { appendFileSync, readFileSync } from "node:fs";
import { createAssistantMessageEventStream, getCurrentTools } from "@earendil-works/pi-ai";

export default function (pi: any) {
	const none = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
	// What a dictation does: it writes in the prompt through Pi.
	pi.registerShortcut("ctrl+y", {
		description: "dictate",
		handler: (ctx: any) => (ctx.ui.getEditorText() ? ctx.ui.pasteToEditor(" and dictated") : ctx.ui.setEditorText("dictated words")),
	});
	pi.registerCommand("hello", { handler: (_args: string, ctx: any) => ctx.ui.notify("COMMAND RAN") });
	pi.registerProvider("fake", {
		baseUrl: "http://127.0.0.1:1",
		apiKey: "none",
		api: "fake",
		models: [{ id: "fake", name: "fake", reasoning: false, input: ["text"], cost: none, contextWindow: 1e6, maxTokens: 8192 }],
		streamSimple(model: any, context: any) {
			const stream = createAssistantMessageEventStream();
			const last = context.messages.at(-1);
			const tools = getCurrentTools(context.messages)?.map((tool: any) => tool.name);
			const results = context.messages.filter((one: any) => one.role === "toolResult").map((one: any) => one.content[0].text);
			appendFileSync(process.env.ASK_LOG!, `${JSON.stringify({ role: last.role, tools, results, last: last.content })}\n`);
			const { text, calls } = JSON.parse(readFileSync(process.env.ASK_CASE!, "utf8"));
			const asks = last.role === "user" && !results.length;
			const content = [
				{ type: "text", text: asks ? text : "END" },
				...(asks ? calls.map((one: any, index: number) => ({ type: "toolCall", id: `call${index}`, name: "ask_user_question", arguments: one })) : []),
			];
			const stopReason = asks ? "toolUse" : "stop";
			const message: any = {
				role: "assistant", content, api: model.api, provider: model.provider, model: model.id, stopReason,
				usage: { ...none, totalTokens: 0, cost: { ...none, total: 0 } }, timestamp: Date.now(),
			};
			setTimeout(() => {
				stream.push({ type: "start", partial: message });
				stream.push({ type: "done", reason: stopReason, message });
				stream.end();
			}, Number(process.env.ASK_DELAY ?? 0));
			return stream;
		},
	});
}
