/** The installed prompt with a question above it: one prompt, so that all that works in it also works for a typed answer. */

import { getMarkdownTheme, type KeybindingsManager, type Theme } from "@earendil-works/pi-coding-agent";
import {
	type Component,
	type Container,
	decodePrintableKey,
	type Editor,
	type EditorComponent,
	Markdown,
	matchesKey,
	truncateToWidth,
	type TUI,
	type TuiMouseEvent,
	type TuiMouseEventResult,
	visibleWidth,
	wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { type Asking, labelOf, type Question, wordsOf } from "./asking.ts";

/** From this width on, a preview stands beside the options. */
const BESIDE = 100;
/** A preview gets at least this many rows before a description gives way. */
const PREVIEW = 6;
/** The rows that the widgets and the footer may take when the layout of Pi cannot be read. */
const OTHERS = 8;

/** A row of the question: the option that a click on it chooses, if any. */
interface Row {
	text: string;
	option?: number;
}

/** Puts the question above `editor`, a prompt that nothing else holds: the keys and clicks of the question stop there. */
export function askAbove(editor: EditorComponent, tui: TUI, keys: KeybindingsManager, asking: Asking, colors: Theme): EditorComponent {
	const question = new QuestionPrompt(
		{ input: editor.handleInput.bind(editor), render: editor.render.bind(editor), mouse: editor.handleMouse?.bind(editor) },
		editor,
		tui,
		keys,
		asking,
		colors,
	);
	editor.handleInput = (data) => question.handleInput(data);
	editor.handleMouse = (event) => question.handleMouse(event);
	editor.render = (width) => question.render(width);
	return editor;
}

class QuestionPrompt {
	private shown: Row[] = [];
	/** While the user reads the conversation above in a short terminal, the question folds into one row. */
	private folded = false;
	/** The fold made room, which can bring the end of the conversation in view: that is no reason to unfold. */
	private fresh = false;
	private following = true;
	private top = 0;
	/** How many spaces in a row have just ticked the option of the cursor or taken its tick back. */
	private spaces = 0;

	constructor(
		private readonly prompt: {
			input: (data: string) => void;
			render: (width: number) => readonly string[];
			mouse: Component["handleMouse"];
		},
		private readonly editor: EditorComponent & Partial<Pick<Editor, "isShowingAutocomplete">>,
		private readonly tui: TUI,
		private readonly keys: KeybindingsManager,
		private readonly asking: Asking,
		private readonly colors: Theme,
	) {}

	handleInput(data: string): void {
		const { asking, keys, spaces } = this;
		this.spaces = 0;
		if (this.editor.isShowingAutocomplete?.()) return this.prompt.input(data);
		if (keys.matches(data, "app.interrupt")) return asking.dismiss();
		if (this.editor.getText()) return this.prompt.input(data);
		if (keys.matches(data, "app.clear")) return asking.dismiss();

		const several = asking.questions.length > 1;
		const choice = Number(decodePrintableKey(data) ?? data) - 1;
		const act = keys.matches(data, "tui.select.up")
			? () => asking.move(-1)
			: keys.matches(data, "tui.select.down")
				? () => asking.move(1)
				: keys.matches(data, "tui.select.confirm")
					? () => asking.take()
					: asking.question?.options[choice]
						? () => asking.take(choice)
						: several && (matchesKey(data, "tab") || matchesKey(data, "right"))
							? () => asking.turn(1)
							: several && (matchesKey(data, "shift+tab") || matchesKey(data, "left"))
								? () => asking.turn(-1)
								: asking.question?.multiSelect && asking.question.options[asking.row] && matchesKey(data, "space")
									? () => {
											this.spaces = spaces + 1;
											asking.take();
										}
									: // A dictation takes back the spaces that started it.
										spaces && matchesKey(data, "backspace")
										? () => {
												this.spaces = spaces - 1;
												asking.take();
											}
										: undefined;
		const { folded } = this;
		this.folded = false;
		if (!act) this.prompt.input(data);
		else if (!folded) act(); // else the key only brings the question back: nobody answers what they do not see
	}

	handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
		const rows = this.shown.length;
		if (event.y >= rows) return this.prompt.mouse?.({ ...event, y: event.y - rows, height: event.height - rows });
		const option = this.shown[event.y]?.option;
		if (event.type !== "click" || (option === undefined && !this.folded)) return undefined;
		this.folded = false;
		if (option !== undefined) this.asking.row = option;
		return { handled: true, render: true };
	}

	render(width: number): string[] {
		const prompt = this.prompt.render(width);
		const free = this.tui.terminal.rows - this.others(width) - prompt.length;
		const open = this.asking.question ? this.ask(this.asking.question, width, free) : this.review(width);
		this.fold(free - open.length < this.tui.terminal.rows / 2);
		if (this.folded) this.asking.cut = true;
		this.shown = this.folded ? [this.rule(width), this.hint("the question waits here: any key brings it back")] : open;
		return [...this.shown.map((row) => truncateToWidth(row.text, width)), ...prompt];
	}

	private fold(short: boolean): void {
		// Only the fullscreen mode has them: elsewhere the terminal scrolls, and the question stays as it is.
		const { isFollowingOutput: following = true, viewportTop: top = 0 } = this.tui as {
			isFollowingOutput?: boolean;
			viewportTop?: number;
		};
		if (short && !following && top < this.top) [this.folded, this.fresh] = [true, true];
		else if (this.fresh) this.fresh = false;
		else if (following && !this.following) this.folded = false;
		[this.following, this.top] = [following, top];
	}

	/** The rows of the widgets, the footer and the queue, which Pi would else take from the question. */
	private others(width: number): number {
		// Pi tells a component no height, so this reads its layout: the root is private in the fullscreen mode.
		const root = (this.tui as { layoutRoot?: Container }).layoutRoot ?? (this.tui as unknown as Container);
		const parts = (one: Component) => (one as Partial<Container>).children ?? [];
		const slot = (one: Component) => parts(one).includes(this.editor);
		const dock = [root, ...root.children].find((one) => parts(one).some(slot));
		if (!dock) return OTHERS;
		const conversation = dock === root ? 1 : 0;
		return parts(dock)
			.slice(conversation)
			.reduce((sum, one) => sum + (slot(one) ? 0 : one.render(width).length), 0);
	}

	private rule(width: number): Row {
		const { asking, colors } = this;
		const line = (text: string) => colors.fg("accent", text);
		const tab = (name: string, at: number, mark: string) =>
			at === asking.at ? colors.style(` ${mark}${name} `, { fg: "accent", bold: true, inverse: several }) : ` ${mark}${name} `;
		const several = asking.questions.length > 1;
		const room = Math.max(6, Math.floor((width - (several ? 14 : 4)) / asking.questions.length) - 5);
		const tabs = asking.questions.map(({ header }, at) =>
			tab(truncateToWidth(header.replace(/\s+/g, " "), room, "…"), at, several ? (asking.answers[at] ? "☒ " : "☐ ") : ""),
		);
		if (several) tabs.push(tab("Submit", asking.questions.length, ""));
		const head = line("──") + tabs.join(line("─"));
		return { text: head + line("─".repeat(Math.max(0, width - visibleWidth(head)))) };
	}

	private hint(...parts: string[]): Row {
		return { text: this.colors.fg("dim", ` ${parts.join(" · ")}`) };
	}

	private review(width: number): Row[] {
		const { asking, colors } = this;
		return [
			this.rule(width),
			...asking.questions.map((question, at) => {
				const answer = wordsOf(question, asking.answers[at]).replace(/\s+/g, " ");
				return { text: ` ${colors.fg("muted", question.header)}  ${asking.answers[at] ? answer : colors.fg("warning", answer)}` };
			}),
			{ text: colors.fg("accent", " ❯ Submit"), option: 0 },
			this.hint("Enter submit", "← change an answer", "or type a remark", "Esc dismiss"),
		];
	}

	/** The question in the fullest form for which the conversation keeps some rows. Each label always shows. */
	private ask(question: Question, width: number, free: number): Row[] {
		const { asking, colors } = this;
		const { options, multiSelect } = question;
		const previews = options.some((option) => option.preview);
		const beside = previews && width >= BESIDE;
		const column = beside ? Math.floor(width * 0.42) : width;
		const asked = new Markdown(question.question.trim(), 1, 0, getMarkdownTheme()).render(width);

		const marked = asking.answers[asking.at];
		const indent = multiSelect ? 9 : 6;
		const labels = options.map((option, index): Row[] => {
			const here = index === asking.row;
			const picked = marked?.picked.includes(index);
			const mark = multiSelect ? (picked ? "[✔] " : "[ ] ") : "";
			return wrapTextWithAnsi(labelOf(option, index) + (picked && !multiSelect ? " ✔" : ""), column - indent).map((text, line) => ({
				text: colors.style((line ? " ".repeat(indent) : ` ${here ? "❯" : " "} ${index + 1}. ${mark}`) + text, {
					fg: here ? "accent" : "text",
					bold: here,
				}),
				option: index,
			}));
		});
		if (multiSelect) {
			const here = asking.row === options.length;
			labels.push([{ text: colors.fg(here ? "accent" : "text", ` ${here ? "❯" : " "} Submit`), option: options.length }]);
		}
		const details = options.map((option, index): Row[] =>
			wrapTextWithAnsi(option.description.trim(), column - indent).map((text) => ({
				text: " ".repeat(indent) + colors.fg("muted", text),
				option: index,
			})),
		);
		const side = beside ? width - column - 3 : width - indent - 2;
		const shots = options.map((option) =>
			option.preview ? new Markdown(option.preview, 0, 0, getMarkdownTheme()).render(side).map((line) => line.trimEnd()) : [],
		);

		const count = (rows: readonly (readonly unknown[])[]) => rows.reduce((sum, one) => sum + one.length, 0);
		const most = (rows: readonly (readonly unknown[])[]) => Math.max(0, ...rows.map((one) => one.length));
		const said = marked?.text ? 1 : 0;
		const needs = (all: boolean, gaps: number) => {
			const list = count(labels) + (all ? count(details) : most(details));
			const shot = Math.min(PREVIEW, most(shots));
			return 2 + gaps + asked.length + said + (beside ? Math.max(list, shot) : list + shot);
		};
		const { rows } = this.tui.terminal;
		const forms = [
			{ all: true, gaps: 2, keep: Math.floor(rows / 4) },
			{ all: true, gaps: 0, keep: 3 },
			{ all: false, gaps: 0, keep: 2 },
		];
		const form = forms.find(({ all, gaps, keep }) => needs(all, gaps) <= free - keep);
		const { all, gaps, keep } = form ?? { all: false, gaps: 0, keep: 1 };
		const room = free - keep;

		// What does not fit gives way in this order: the preview, the description, then the question.
		const fixed = 2 + gaps + said + count(labels);
		const detail = all ? count(details) : Math.min(most(details), Math.max(2, room - fixed - asked.length));
		// What a question asks stands at its end.
		const size = Math.min(asked.length, Math.max(2, room - fixed - detail));
		const text = size < asked.length ? [colors.fg("dim", " …"), ...asked.slice(asked.length - size + 1)] : asked;
		const shot = Math.max(0, Math.min(most(shots), room - 2 - gaps - said - text.length - (beside ? 0 : count(labels) + detail)));
		const at = Math.min(asking.row, options.length - 1);
		asking.cut = !all || size < asked.length || most(shots) > shot;

		const clip = (lines: string[], size: number) =>
			lines.length > size ? [...lines.slice(0, Math.max(0, size - 1)), colors.fg("dim", `… ${lines.length - size + 1} more lines`)].slice(0, size) : lines;
		const pad = (lines: Row[], size: number): Row[] => [...lines, ...Array.from({ length: size - lines.length }, () => ({ text: "" }))];
		const bar = colors.fg("borderMuted", "│ ");
		const list = labels.flatMap((label, index) => {
			const own = details[index] ?? [];
			const told = all ? own : index === at ? own.slice(0, detail) : [];
			if (told.length < own.length && told.length) told.push({ ...told.pop()!, text: `${" ".repeat(indent)}${colors.fg("dim", "…")}` });
			const seen = !beside && index === at ? clip(shots[at], shot).map((line) => ({ text: " ".repeat(indent) + bar + line })) : [];
			return [...label, ...told, ...seen];
		});
		// The same height for each option, so that nothing jumps when the cursor moves.
		const height = count(labels) + detail + (beside ? 0 : shot);
		let body = pad(list, height);
		if (beside) {
			const seen = clip(shots[at], shot);
			body = pad(body, shot).map((row, index) => {
				const left = truncateToWidth(row.text, column, "…", true);
				return { ...row, text: `${left} ${index < shot ? bar : "  "}${seen[index] ?? ""}` };
			});
		}
		const gap = gaps ? [{ text: "" }] : [];
		const digits = `1-${options.length}`;
		const lines: Row[] = [
			this.rule(width),
			...text.map((line) => ({ text: line })),
			...gap,
			...body,
			...(said ? [{ text: `   ${colors.fg("success", "✔")} ${marked!.text!.replace(/\s+/g, " ")}` }] : []),
			...gap,
			this.hint(
				multiSelect ? `${digits} or space tick` : `${digits} or ↑↓ Enter`,
				"or type an answer",
				...(asking.questions.length > 1 ? ["Tab next"] : []),
				"Esc dismiss",
				...(asking.cut ? ["PgUp read all"] : []),
			),
		];
		// A terminal too short for the labels themselves keeps the row of the cursor.
		const over = lines.length - Math.max(1, room);
		if (over <= 0) return lines;
		const cursor = lines.findIndex((row) => row.option === asking.row);
		const from = Math.max(0, Math.min(over, cursor - 1));
		return lines.slice(from, from + Math.max(1, room));
	}
}
