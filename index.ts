/**
 * Questions for Pi, in its own prompt: the tool `ask_user_question`, with the input of Claude Code's AskUserQuestion.
 *
 * The question stands above the prompt, so a typed answer is written in the prompt itself: dictation, paste, completion
 * and commands work in it as they always do.
 */

import { setTimeout as sleep } from "node:timers/promises";
import { CustomEditor, type ExtensionAPI, getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { type Component, isKeyRelease, Markdown, Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";
import { Asking, labelOf, type Outcome, type Question, reportOf, wordsOf } from "./asking.ts";
import { askAbove } from "./prompt.ts";

const NAME = "ask_user_question";
/** A question waits until the user has typed nothing for this many ms, so that it takes no key meant for a message. */
const QUIET = 1200;

const PARAMETERS = Type.Object({
	questions: Type.Array(
		Type.Object({
			question: Type.String({ description: "The complete question, in Markdown. It ends with a question mark." }),
			header: Type.String({ description: "A very short name for the question, at most 16 characters, such as: Auth method" }),
			options: Type.Array(
				Type.Object({
					label: Type.String({ description: "The choice, in 1 to 5 words" }),
					description: Type.String({ description: "What the choice means, or what happens if it is taken" }),
					preview: Type.Optional(
						Type.String({ description: "Markdown to compare side by side, such as a mockup, code or a configuration" }),
					),
				}),
				{ minItems: 2, maxItems: 4 },
			),
			multiSelect: Type.Optional(Type.Boolean({ description: "Let the user pick several options" })),
		}),
		{ minItems: 1, maxItems: 4 },
	),
});

interface Details extends Outcome {
	questions: Question[];
}

/** The whole question in Markdown, for the transcript. */
function whole({ question, options }: Question): string {
	const choices = options.map((option, index) => {
		const preview = option.preview ? `\n\n${option.preview}` : "";
		return `**${index + 1}. ${labelOf(option, index)}**\n${option.description}${preview}`;
	});
	return [question, ...choices].join("\n\n");
}

export default function (pi: ExtensionAPI) {
	let typed = 0;
	let asking: Asking | undefined;

	pi.on("session_start", (_event, ctx) => {
		// Elsewhere nobody can answer, so the model does not get the tool.
		if (ctx.mode !== "tui") return pi.setActiveTools(pi.getActiveTools().filter((name) => name !== NAME));
		ctx.ui.onTerminalInput((data) => {
			if (!isKeyRelease(data)) typed = Date.now();
			return undefined;
		});
	});

	pi.on("input", (event) => {
		if (!asking || event.source !== "interactive" || event.streamingBehavior === "followUp") return;
		asking.say(event.text);
		return { action: "handled" };
	});

	/** The call in the transcript. While its question is open, it shows only what the prompt has no room for. */
	const row = (id: string, questions: unknown, theme: Theme, pad: number): Component => {
		// While the model still writes the call, any part of it can be missing.
		const headers = Array.isArray(questions) ? questions.map((one) => one?.header).filter(Boolean) : [];
		const title = new Text(theme.fg("toolTitle", theme.bold(`Question: ${headers.join(", ")}`)), pad, 0);
		return {
			render(width) {
				if (asking?.id !== id) return title.render(width);
				const { cut, question } = asking;
				return cut && question ? new Markdown(whole(question), pad, 0, getMarkdownTheme()).render(width) : [];
			},
			invalidate: () => title.invalidate(),
		};
	};

	pi.registerTool<typeof PARAMETERS, Details>({
		name: NAME,
		label: "Question",
		description:
			"Ask the user 1 to 4 questions and wait for the answers: a decision that is theirs, or a requirement that is missing. The user picks an option, or types any other answer, so add no option such as Other. Put the option that you recommend first and end its label with (Recommended). The text that you write before the call stays readable above the question.",
		promptSnippet: "Ask the user 1 to 4 questions, each with 2 to 4 options",
		promptGuidelines: [`Ask related questions in one call of ${NAME}, not in several calls in a row.`],
		parameters: PARAMETERS,
		// The codemode tool then leaves it to the model, also when it hides the other tools.
		exposure: "model-only",
		executionMode: "sequential",
		prepareArguments(args) {
			// Some models send the list as a JSON string.
			const { questions } = args as { questions: unknown };
			return (typeof questions === "string" ? { questions: JSON.parse(questions) } : args) as never;
		},
		renderShell: "self",
		renderCall: (args, theme, { toolCallId, outputPad }) => row(toolCallId, args.questions, theme, outputPad),
		renderResult({ details, content }, { expanded }, theme, { outputPad }) {
			const told = (text: string) => new Text(text, outputPad, 0);
			if (!details?.questions) return told(content.flatMap((one) => (one.type === "text" ? [one.text] : [])).join("\n"));
			if (details.dismissed) return told(theme.fg("warning", "Closed without an answer"));
			const lines = details.questions.flatMap((question, index) => [
				...(expanded ? [theme.fg("muted", whole(question)), ""] : [theme.fg("muted", question.question.replace(/\s+/g, " ").slice(0, 160))]),
				`${theme.fg("success", "→")} ${wordsOf(question, details.answers[index])}`,
			]);
			return told([...lines, ...(details.remark ? [`${theme.fg("success", "→")} ${details.remark}`] : [])].join("\n"));
		},

		async execute(id, { questions }, signal, _onUpdate, ctx) {
			while (Date.now() - typed < QUIET) await sleep(100, undefined, { signal });
			const { ui } = ctx;
			const [draft, editor] = [ui.getEditorText(), ui.getEditorComponent()];
			ui.setEditorText("");
			let close = () => {};
			let outcome: Outcome;
			try {
				outcome = await new Promise<Outcome>((resolve, reject) => {
					signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
					asking = new Asking(id, questions, resolve);
					const now = asking;
					// The prompt that another extension installed keeps its look: a new one of it takes the question.
					ui.setEditorComponent((tui, theme, keys) => {
						const prompt = editor?.(tui, theme, keys) ?? new CustomEditor(tui, theme, keys, { embedWorkingStatus: true });
						return askAbove(prompt, tui, keys, now, ui.theme);
					});
					ui.setWorkingMessage("Waiting for your answer");
					// An empty overlay: only an overlay or a dialog can report to the terminal that Pi waits for the user.
					void ui.custom<void>(
						(_tui, _theme, _keys, done) => {
							close = done;
							return { render: () => [], invalidate() {} };
						},
						{
							overlay: true,
							overlayOptions: { nonCapturing: true },
							blocked: { kind: "question", message: questions.map((one) => one.header).join(", ") },
						},
					);
				});
			} finally {
				asking = undefined;
				close();
				ui.setWorkingMessage();
				const rest = ui.getEditorText();
				ui.setEditorComponent(editor);
				ui.setEditorText([draft, rest].filter(Boolean).join("\n"));
			}
			return {
				content: [{ type: "text", text: reportOf(questions, outcome) }],
				details: { questions, ...outcome },
				// As in Claude Code, to close the question ends the turn: the user takes over.
				terminate: outcome.dismissed,
			};
		},
	});
}
