/** One call of the tool: its questions, the answers so far, and where the user stands. */

export interface Option {
	label: string;
	description: string;
	preview?: string;
}

export interface Question {
	question: string;
	header: string;
	options: Option[];
	multiSelect?: boolean;
}

export interface Answer {
	/** The indexes of the options that the user picked. */
	picked: number[];
	/** What the user typed, in place of an option or next to the picked ones. */
	text?: string;
}

export interface Outcome {
	/** By question. A question that the user skipped has none. */
	answers: (Answer | undefined)[];
	/** What the user typed on the review of several questions. */
	remark?: string;
	/** The user closed the questions without an answer. */
	dismissed?: true;
}

export class Asking {
	/** The question on screen, or `questions.length` for the review of several ones. */
	at = 0;
	/** The row on which the cursor stands: an option, or `options.length` for the submit row of a multiple choice. */
	row = 0;
	readonly answers: (Answer | undefined)[];
	/** Some text of the question does not fit on screen, so the transcript shows the whole of it. */
	cut = false;

	constructor(
		readonly id: string,
		readonly questions: Question[],
		private readonly finish: (outcome: Outcome) => void,
	) {
		this.answers = questions.map(() => undefined);
	}

	get question(): Question | undefined {
		return this.questions[this.at];
	}

	get rows(): number {
		const { question } = this;
		return question ? question.options.length + (question.multiSelect ? 1 : 0) : 1;
	}

	move(by: number): void {
		this.row = (this.row + by + this.rows) % this.rows;
	}

	/** Shows another question, or the review after the last one. */
	turn(by: number): void {
		if (this.questions.length > 1) this.show((this.at + by + this.questions.length + 1) % (this.questions.length + 1));
	}

	/** Takes the row of the cursor: the option of a single choice is the answer, that of a multiple choice is a tick. */
	take(row = this.row): void {
		const { question } = this;
		if (!question) return this.submit();
		this.row = row;
		const before = this.answers[this.at];
		if (!question.multiSelect) return this.answer({ picked: [row] });
		if (row === question.options.length) return this.answer(before ?? { picked: [] });
		const picked = before?.picked ?? [];
		this.answers[this.at] = {
			...before,
			picked: picked.includes(row) ? picked.filter((one) => one !== row) : [...picked, row].sort((a, b) => a - b),
		};
	}

	/** Takes what the user typed, with the ticks of a multiple choice. */
	say(text: string): void {
		if (!this.question) return this.submit(text);
		this.answer({ picked: (this.question.multiSelect && this.answers[this.at]?.picked) || [], text });
	}

	dismiss(): void {
		this.finish({ answers: this.answers, dismissed: true });
	}

	private submit(remark?: string): void {
		this.finish({ answers: this.answers, ...(remark && { remark }) });
	}

	private answer(answer: Answer): void {
		this.answers[this.at] = answer;
		if (this.questions.length === 1) return this.submit();
		const after = this.answers.findIndex((one, index) => !one && index > this.at);
		const open = after < 0 ? this.answers.findIndex((one) => !one) : after;
		this.show(open < 0 ? this.questions.length : open);
	}

	private show(at: number): void {
		this.at = at;
		this.row = this.answers[at]?.picked[0] ?? 0;
	}
}

/** The label without the number of its own place, which the list already shows. */
export function labelOf(option: Option, index: number): string {
	const [, number, label] = option.label.match(/^\s*(\d+)\s*[.):]\s+(.+)$/s) ?? [];
	return Number(number) === index + 1 ? label : option.label;
}

/** The answer in words, for the review and the transcript. */
export function wordsOf(question: Question, answer: Answer | undefined): string {
	if (!answer) return "no answer";
	const picked = answer.picked.map((index) => labelOf(question.options[index], index));
	return [...picked, ...(answer.text ? [answer.text] : [])].join(", ") || "none of the options";
}

/** What the model reads. */
export function reportOf(questions: Question[], { answers, remark, dismissed }: Outcome): string {
	if (dismissed) return "The user closed the question without an answer. Stop here: their next message says how to go on.";
	const lines = questions.map(({ header, options }, index) => {
		const answer = answers[index];
		if (!answer) return `[${header}] no answer`;
		const picked = answer.picked.map((one) => options[one].label).join(" + ");
		return `[${header}] ${[picked, answer.text && `typed by the user: ${answer.text}`].filter(Boolean).join(" + ") || "none of the options"}`;
	});
	if (remark) lines.push(`Typed by the user about all of it: ${remark}`);
	if (remark || answers.some((answer) => answer?.text))
		lines.push("Typed words can be a question or another direction instead of an answer: take them first.");
	return lines.join("\n");
}
