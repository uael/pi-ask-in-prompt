# pi-ask-in-prompt

Questions for [Pi](https://pi.dev) in its own prompt. It gives the model the tool `ask_user_question`, with the input of Claude Code's AskUserQuestion: 1 to 4 questions, each with a header, 2 to 4 options with a description and an optional preview, and `multiSelect`.

```
 I measured both stores. Redis answers in 2 ms, and Memcached in 1 ms but it
 loses its data at a restart.

── Cache ─────────────────────────────────────────────────────────────────────
 Which cache do we use?

 ❯ 1. Redis (Recommended)
      It keeps the data at a restart, and the team already runs one.
   2. Memcached
      It is a little faster, and starts empty after each restart.

 1-2 or ↑↓ Enter · or type an answer · Esc dismiss
── ⠧ Waiting for your answer ─────────────────────────────────────────────────

──────────────────────────────────────────────────────────────────────────────
```

- **Your answer is a prompt like any other.** The question stands above Pi's prompt instead of in its place, also when another extension draws that prompt. So a typed answer has all that your prompt has: dictation, paste, completion, history and `/commands`.
- **Every option is in view.** In a short terminal the descriptions of the other options give way, and never a label. Nothing is lost: the transcript then holds the whole question.
- **You can read what came before.** Scroll up in a short terminal, and the question folds into one row. Any key brings it back, and answers nothing.
- **It takes no key meant for something else.** The question waits until you stop typing, and gives an unsent message back after your answer.

## Install

```sh
pi install git:github.com/uael/pi-ask-in-prompt
```

Remove any other package that gives the tool `ask_user_question`.

## Use

The model calls `ask_user_question` itself. You answer with these keys:

| Key | What it does |
| --- | --- |
| `1` to `4` | Take this option, or tick it when several can be picked. |
| `↑` `↓`, then `Enter` | The same with the cursor. A click moves the cursor too. |
| `Space` | Tick, when several can be picked. `Enter` on *Submit* sends the ticks. |
| Any text, then `Enter` | Answer in your own words, next to the ticks if there are some. |
| `Tab` or `→`, `Shift+Tab` or `←` | Go to another question. Several questions end on a review, where you can type a remark. |
| `PgUp` or the wheel | Read the conversation above. |
| `Esc` | Close the question and end the turn. What you typed stays in the prompt. |

A digit takes its option at once, so to answer `2 weeks` to a question with one choice, type a space first.

A label that starts with the number of its own place, such as `2. Memcached`, shows that number once, and the model gets the label as it wrote it.

The tool exists only in Pi's terminal interface, since nobody can answer elsewhere.

## Check

`npm run check` checks the types. `uvx --with pyte python probes/ask.py` runs each situation in the real Pi with a fake model.
