"""Questions in the real Pi, off screen, with a fake model: no request, no cost.

    uvx --with pyte python probes/ask.py              # each situation
    uvx --with pyte python probes/ask.py show 80x24   # the screen of a question at this size
"""

import fcntl
import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import sys
import tempfile
import termios
import time

import pyte

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UP, DOWN, LEFT, RIGHT, TAB, ENTER, ESC = "\x1b[A", "\x1b[B", "\x1b[D", "\x1b[C", "\t", "\r", "\x1b"
PAGE_UP, PAGE_DOWN, DICTATE, BACKSPACE = "\x1b[5~", "\x1b[6~", "\x19", "\x7f"
LONG = "Each request now waits for the slowest store. A cache answers at once, and can be late by a minute. "


def question(header="Cache", options=3, many=False, text="Which cache do we use?", words=1):
    names = ["Redis (Recommended)", "Memcached", "In memory", "None"]
    return {
        "question": text, "header": header, "multiSelect": many,
        "options": [{"label": f"{i + 1}. {name}", "description": f"{name} detail{i}. " + LONG * words + f"end{i}"} for i, name in enumerate(names[:options])],
    }


class Pi:
    def __init__(self, *questions, size=(80, 24), calls=None, text="The message above the question.", settings=None, arguments=(), delay=0):
        self.folder = tempfile.mkdtemp()
        self.log = f"{self.folder}/log"
        open(self.log, "w").close()
        case, agent = f"{self.folder}/case", f"{self.folder}/agent"
        os.mkdir(agent)
        with open(case, "w") as f:
            json.dump({"text": text, "calls": calls or [{"questions": list(questions)}]}, f)
        with open(f"{agent}/settings.json", "w") as f:
            json.dump({"defaultProvider": "fake", "defaultModel": "fake", "quietStartup": True, **(settings or {})}, f)
        self.screen = pyte.Screen(*size)
        self.stream, self.raw = pyte.ByteStream(self.screen), b""
        env = {k: os.environ[k] for k in ("USER", "PATH")} | {
            "HOME": self.folder, "PI_CODING_AGENT_DIR": agent, "PI_OFFLINE": "1", "TERM": "xterm-256color", "ASK_CASE": case, "ASK_LOG": self.log, "ASK_DELAY": str(delay), "PI_PROGRAM_STATUS": "1"}
        command = ["pi", "--no-session", "--no-extensions", "--approve", "-e", f"{HERE}/probes/model.ts", "-e", HERE, *arguments]
        self.pid, self.fd = pty.fork()
        if self.pid == 0:
            os.chdir(self.folder)
            fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", size[1], size[0], 0, 0))
            os.execvpe("pi", command, env)

    def __enter__(self):
        return self

    def __exit__(self, *_):
        os.kill(self.pid, signal.SIGKILL)
        os.close(self.fd)
        os.waitpid(self.pid, 0)
        shutil.rmtree(self.folder, ignore_errors=True)

    def run(self, seconds, until=None):
        end = time.time() + seconds
        while time.time() < end:
            if select.select([self.fd], [], [], 0.02)[0]:
                try:
                    data = os.read(self.fd, 65536)
                except OSError:
                    return self
                self.raw += data
                self.stream.feed(data)
                if b"\x1b[?u" in data:
                    os.write(self.fd, b"\x1b[?7u")
            elif until and until in self.text:
                break
        return self

    def key(self, *keys, wait=0.3):
        for key in keys:
            os.write(self.fd, key.encode())
            self.run(wait)
        return self

    def ask(self):
        self.run(15, "fake").run(0.5).key("go").key(ENTER, wait=0)
        return self.run(6, "Esc dismiss").run(0.3)

    def resize(self, columns, rows):
        self.screen.resize(rows, columns)
        fcntl.ioctl(self.fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, columns, 0, 0))
        return self.run(0.6)

    @property
    def text(self):
        return "\n".join(row.rstrip() for row in self.screen.display)

    @property
    def prompt(self):
        rows = self.text.split("\n")
        rules = [i for i, row in enumerate(rows) if row.startswith("──")]
        return "\n".join(rows[rules[-2] + 1 : rules[-1]]).strip()

    @property
    def requests(self):
        with open(self.log) as f:
            return [json.loads(line) for line in f]

    @property
    def state(self):
        return re.findall(rb"\x1b\]7501;state=(\w+)", self.raw)[-1].decode()

    @property
    def results(self):
        return self.requests[-1]["results"]


def check(name, good, pi):
    print("ok  " if good else "FAIL", name, flush=True)
    if not good:
        failed.append(name)
        print(pi.text, "\n", pi.requests[-1:])


failed = []
if sys.argv[1:2] == ["show"]:
    size = tuple(map(int, sys.argv[2].split("x")))
    with Pi(question(words=2), size=size) as pi:
        print(pi.ask().text)
    sys.exit()

with Pi(question()) as pi:
    pi.ask()
    check("a label shows its number once", "1. Redis" in pi.text and "1. 1." not in pi.text, pi)
    check("the terminal knows that Pi waits for an answer", pi.state == "blocked", pi)
    pi.key("2", wait=0.6)
    check("a digit answers, and the model gets the label as it wrote it", pi.results == ["[Cache] 2. Memcached"], pi)
    check("then the terminal no longer shows a wait", pi.state == "done", pi)
    check("the transcript keeps the question and the answer", "Question: Cache" in pi.text and "→ Memcached" in pi.text and "Which cache" in pi.text, pi)

with Pi(question()) as pi:
    pi.ask().key(DOWN, DOWN, ENTER, wait=0.4)
    check("arrows and Enter answer", pi.results == ["[Cache] 3. In memory"], pi)

with Pi(question()) as pi:
    pi.ask().key("no, 2 of them", ENTER, wait=0.5)
    check("typed words answer, digits in them included", "typed by the user: no, 2 of them" in pi.results[0], pi)

with Pi(question()) as pi:
    pi.ask().key(DICTATE, DICTATE)
    check("a dictation writes the answer", pi.prompt == "dictated words and dictated", pi)
    pi.key(ENTER, wait=0.5)
    check("and Enter sends it", "dictated words and dictated" in pi.results[0], pi)

with Pi(question()) as pi:
    pi.ask().key("/hello", wait=0.6).key(ENTER, wait=0.5)
    check("a command runs while the question waits", "COMMAND RAN" in pi.text and "Esc dismiss" in pi.text, pi)
    pi.key("1", wait=0.5)
    check("and the question can still be answered", pi.results == ["[Cache] 1. Redis (Recommended)"], pi)

with Pi(question(), delay=1500) as pi:
    pi.run(15, "fake").run(0.5).key("go").key(ENTER, wait=0.2)
    for _ in range(12):
        pi.key("2", wait=0.2)
    check("a question waits while the user types", "Esc dismiss" not in pi.text and pi.prompt == "2" * 12, pi)
    pi.run(2)
    check("then it opens on an empty prompt", "Esc dismiss" in pi.text and pi.prompt == "", pi)
    pi.key("1", wait=0.5)
    check("and gives the unsent message back", pi.prompt == "2" * 12, pi)

with Pi(question()) as pi:
    pi.ask().key("half an answer", ESC, wait=0.6)
    check("Esc closes the question, keeps the typed words and ends the turn", pi.prompt == "half an answer" and "Closed without" in pi.text and len(pi.requests) == 1, pi)
    pi.key(ENTER, wait=0.6)
    check("the next message goes on from there", "closed the question" in pi.results[0] and "half an answer" in json.dumps(pi.requests[-1]["last"]), pi)

with Pi(question(many=True)) as pi:
    pi.ask().key("3", "2", UP, " ", DOWN, " ")
    check("digits and the space bar tick", pi.text.count("[✔]") == 2 and "2. [ ]" in pi.text, pi)
    pi.key(DOWN, " ", " ", BACKSPACE, BACKSPACE)
    check("a dictation that takes its spaces back leaves the ticks as they were", pi.text.count("[✔]") == 2, pi)
    pi.key(DOWN, " ", BACKSPACE)
    check("the space bar submits nothing", "❯ Submit" in pi.text and len(pi.requests) == 1, pi)
    pi.key("and warm it", ENTER, wait=0.5)
    check("typed words join the ticks", "1. Redis (Recommended) + 3. In memory + typed by the user: and warm it" in pi.results[0], pi)

with Pi(question(many=True)) as pi:
    pi.ask().key("2", UP, UP, ENTER, wait=0.4)
    check("the submit row sends the ticks", pi.results == ["[Cache] 2. Memcached"], pi)

with Pi(question("Cache"), question("Scope", 2, True), question("Name", 4), size=(80, 30)) as pi:
    pi.ask().key("2").key("1", DOWN, DOWN, ENTER)
    pi.key("my name", ENTER)
    check("several questions end on a review", "❯ Submit" in pi.text and "Memcached" in pi.text and "my name" in pi.text, pi)
    pi.key(RIGHT)
    check("a question shows the answer that it has", "Memcached ✔" in pi.text, pi)
    pi.key("1")
    check("which can change", "Cache  Redis (Recommended)" in pi.text and "❯ Submit" in pi.text, pi)
    pi.key("be quick", ENTER, wait=0.5)
    check("the review takes a remark", "[Cache] 1. Redis" in pi.results[0] and "[Scope] 1. Redis" in pi.results[0] and "my name" in pi.results[0] and "about all of it: be quick" in pi.results[0], pi)

with Pi(question(words=2), text="\n\n".join(f"paragraph {i}" for i in range(40))) as pi:
    pi.ask().key(PAGE_UP, PAGE_UP)
    check("to scroll up folds the question", "any key brings it back" in pi.text and "paragraph 3" in pi.text, pi)
    pi.key("2")
    check("a key brings it back and answers nothing", "Esc dismiss" in pi.text and len(pi.requests) == 1, pi)
    pi.key(PAGE_UP).key(*[PAGE_DOWN] * 8, wait=0.15)
    check("the end of the conversation brings it back", "Esc dismiss" in pi.text, pi)
    pi.key("2", wait=0.5)
    check("and then it can be answered", pi.results == ["[Cache] 2. Memcached"], pi)

with Pi(calls=[{"questions": [question("First")]}, {"questions": [question("Second")]}]) as pi:
    pi.ask().key("1", wait=2).key("2", wait=0.6)
    check("two calls at once ask one after the other", pi.results == ["[First] 1. Redis (Recommended)", "[Second] 2. Memcached"], pi)

with Pi(calls=[{"questions": json.dumps([question()])}]) as pi:
    pi.ask().key("1", wait=0.5)
    check("a list sent as a JSON string is read", pi.results == ["[Cache] 1. Redis (Recommended)"], pi)

with Pi(question(), settings={"defaultTools": ["+codemode"], "codemode": {"mode": "only"}}, arguments=("-e", "builtin:codemode")) as pi:
    pi.ask()
    check("the model gets the tool also when codemode hides the others", sorted(pi.requests[0]["tools"]) == ["ask_user_question", "codemode"], pi)

with Pi(question()) as pi:
    pi.ask()
    row = next(i for i, line in enumerate(pi.text.split("\n")) if "3. In memory" in line) + 1
    pi.key(f"\x1b[<0;10;{row}M", f"\x1b[<0;10;{row}m")
    check("a click moves the cursor and answers nothing", "❯ 3. In memory" in pi.text and len(pi.requests) == 1, pi)
    pi.key("/new", wait=0.6).key(ENTER, wait=2)
    check("a new session ends the question", "Esc dismiss" not in pi.text and "Waiting" not in pi.text, pi)

tall = question(options=4, text=LONG * 5 + "Which cache do we use?", words=2)
with Pi(tall, size=(80, 50)) as pi:
    pi.ask()
    for columns, rows in [(200, 50), (80, 50), (80, 30), (80, 24), (60, 24), (200, 24), (80, 20), (50, 18), (40, 14), (80, 24)]:
        pi.resize(columns, rows)
        labels = sum(bool(re.search(rf"{i + 1}\. {name}", pi.text)) for i, name in enumerate(["Redis", "Memc", "In mem", "None"]))
        asks = "do we use?" in " ".join(pi.text.split())
        check(f"{columns}x{rows}: every label and what the question asks are in view", labels == 4 and asks and pi.text.count("────") >= 3, pi)

print(f"{len(failed)} failed" if failed else "all passed")
sys.exit(bool(failed))
