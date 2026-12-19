export interface LocalBuildAction {
  type: 'write' | 'delete' | 'mkdir';
  path: string;
  content?: string;
}

export interface LocalBuildResult {
  summary: string;
  actions: LocalBuildAction[];
  commands: string[];
}

export interface AttachedFileInfo {
  path: string;
  content: string;
}

function sanitizeDirName(raw: string, fallback: string): string {
  const cleaned = raw.trim().replace(/^@/, '').replace(/\/+$/, '').replace(/[^a-zA-Z0-9._\-/]/g, '-');
  return cleaned || fallback;
}

function unquote(val: string): string {
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

function unescapeLiteral(val: string): string {
  return val.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
}

function analyzeFile(file: AttachedFileInfo): string {
  const lines = file.content.split('\n');
  const bytes = file.content.length;
  const highlights: string[] = [];

  if (file.path.endsWith('.json')) {
    try {
      const parsed = JSON.parse(file.content);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const keys = Object.keys(parsed);
        highlights.push(`JSON keys: ${keys.slice(0, 10).join(', ')}${keys.length > 10 ? '…' : ''}`);
      }
    } catch {
      highlights.push('Invalid JSON syntax');
    }
  } else if (file.path.endsWith('.md')) {
    const headings = lines.filter((l) => /^#{1,3}\s+/.test(l)).map((l) => l.trim()).slice(0, 6);
    if (headings.length) highlights.push(`Headings: ${headings.join(' | ')}`);
  } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(file.path)) {
    const fns = lines
      .map((l) => l.match(/(?:export\s+)?(?:async\s+)?function\s+([a-zA-Z0-9_]+)/)?.[1])
      .filter((v): v is string => Boolean(v));
    const consts = lines
      .map((l) => l.match(/export\s+const\s+([a-zA-Z0-9_]+)/)?.[1])
      .filter((v): v is string => Boolean(v));
    if (fns.length) highlights.push(`Functions: ${Array.from(new Set(fns)).slice(0, 8).join(', ')}`);
    if (consts.length) highlights.push(`Exports: ${Array.from(new Set(consts)).slice(0, 8).join(', ')}`);
  } else if (file.path.endsWith('.py')) {
    const defs = lines
      .map((l) => l.match(/^(?:async\s+)?def\s+([a-zA-Z0-9_]+)/)?.[1])
      .filter((v): v is string => Boolean(v));
    const classes = lines
      .map((l) => l.match(/^class\s+([a-zA-Z0-9_]+)/)?.[1])
      .filter((v): v is string => Boolean(v));
    if (classes.length) highlights.push(`Classes: ${classes.slice(0, 6).join(', ')}`);
    if (defs.length) highlights.push(`Functions: ${defs.slice(0, 8).join(', ')}`);
  }

  const parts = [`${file.path} (${lines.length} lines, ${bytes} B)`];
  if (highlights.length) parts.push(highlights.join(' · '));
  return parts.join(' — ');
}

function starterContentForFile(filePath: string): string {
  const base = filePath.split('/').pop() || filePath;
  const ext = base.includes('.') ? base.split('.').pop()!.toLowerCase() : '';

  switch (ext) {
    case 'html':
      return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${base.replace(/\.html$/i, '')}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; padding: 2rem; background: #0f172a; color: #e2e8f0; }
    main { max-width: 44rem; margin: 0 auto; }
    h1 { font-size: 1.75rem; margin-bottom: 0.5rem; }
    p { color: #94a3b8; line-height: 1.6; }
  </style>
</head>
<body>
  <main>
    <h1>${base.replace(/\.html$/i, '')}</h1>
    <p>Ready to build.</p>
  </main>
</body>
</html>
`;
    case 'css':
      return `:root {
  color-scheme: dark;
  --bg: #0f172a;
  --surface: #1e293b;
  --text: #e2e8f0;
  --muted: #94a3b8;
  --accent: #38bdf8;
}

* { box-sizing: border-box; }
body { margin: 0; font-family: system-ui, sans-serif; background: var(--bg); color: var(--text); }
`;
    case 'js':
    case 'mjs':
      return `export function main() {
  console.log('Running ${base}');
}

main();
`;
    case 'ts':
      return `export function main(): void {
  console.log('Running ${base}');
}

main();
`;
    case 'tsx':
      return `import React from 'react';

export const Component: React.FC = () => {
  return (
    <section>
      <h2>${base.replace(/\.tsx$/i, '')}</h2>
    </section>
  );
};
`;
    case 'py':
      return `#!/usr/bin/env python3
import argparse


def main() -> None:
    parser = argparse.ArgumentParser(description="${base} CLI")
    parser.add_argument("--name", default="world", help="Name to greet")
    args = parser.parse_args()
    print(f"Hello, {args.name}!")


if __name__ == "__main__":
    main()
`;
    case 'sh':
      return `#!/usr/bin/env bash
set -euo pipefail

if [[ "\${1:-}" == "--help" || "\${1:-}" == "-h" ]]; then
  echo "Usage: ${base} [arg]"
  exit 0
fi

echo "Running ${base} with args: $*"
`;
    case 'json':
      return JSON.stringify({ name: base.replace(/\.json$/i, ''), version: '1.0.0' }, null, 2) + '\n';
    case 'md':
      return `# ${base.replace(/\.md$/i, '')}\n\nNotes and documentation.\n`;
    default:
      return `# ${base}\n`;
  }
}

function buildTodoScaffold(dir: string): LocalBuildAction[] {
  const p = (name: string) => (dir === '.' ? name : `${dir}/${name}`);
  return [
    {
      type: 'write',
      path: p('index.html'),
      content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Tasks</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <main class="card">
    <header>
      <h1>Tasks</h1>
      <span id="count">0 left</span>
    </header>
    <form id="todo-form">
      <input id="todo-input" type="text" placeholder="Add a task..." required />
      <button type="submit">Add</button>
    </form>
    <div class="filters">
      <button type="button" data-filter="all" class="active">All</button>
      <button type="button" data-filter="active">Active</button>
      <button type="button" data-filter="done">Done</button>
    </div>
    <ul id="todo-list"></ul>
  </main>
  <script src="app.js"></script>
</body>
</html>
`,
    },
    {
      type: 'write',
      path: p('style.css'),
      content: `* { box-sizing: border-box; }
body {
  margin: 0;
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 1.5rem;
  font-family: system-ui, sans-serif;
  background: #0b1120;
  color: #e2e8f0;
}
.card {
  width: min(100%, 30rem);
  background: #111827;
  border: 1px solid #243044;
  border-radius: 10px;
  padding: 1.25rem;
}
header { display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 1rem; }
h1 { margin: 0; font-size: 1.25rem; }
#count { color: #94a3b8; font-size: 0.85rem; }
form { display: flex; gap: 0.5rem; margin-bottom: 0.75rem; }
input[type="text"] {
  flex: 1; padding: 0.55rem 0.75rem; border-radius: 6px;
  border: 1px solid #334155; background: #0f172a; color: #e2e8f0;
}
button {
  padding: 0.55rem 0.85rem; border-radius: 6px; border: 1px solid #334155;
  background: #1e293b; color: #e2e8f0; cursor: pointer;
}
.filters { display: flex; gap: 0.4rem; margin-bottom: 0.75rem; }
.filters button.active { border-color: #38bdf8; color: #38bdf8; }
ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.45rem; }
li {
  display: flex; align-items: center; justify-content: space-between; gap: 0.5rem;
  padding: 0.5rem 0.65rem; border-radius: 6px; background: #0f172a; border: 1px solid #1e293b;
}
li label { display: flex; align-items: center; gap: 0.5rem; flex: 1; cursor: pointer; }
li.done span { text-decoration: line-through; color: #64748b; }
`,
    },
    {
      type: 'write',
      path: p('app.js'),
      content: `const KEY = 'opencode_tasks_v1';
let tasks = JSON.parse(localStorage.getItem(KEY) || '[]');
let filter = 'all';

const listEl = document.getElementById('todo-list');
const countEl = document.getElementById('count');
const formEl = document.getElementById('todo-form');
const inputEl = document.getElementById('todo-input');

function save() {
  localStorage.setItem(KEY, JSON.stringify(tasks));
}

function render() {
  const visible = tasks.filter((t) =>
    filter === 'active' ? !t.done : filter === 'done' ? t.done : true
  );
  listEl.innerHTML = '';
  for (const task of visible) {
    const li = document.createElement('li');
    if (task.done) li.classList.add('done');

    const label = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = task.done;
    cb.addEventListener('change', () => {
      task.done = cb.checked;
      save();
      render();
    });
    const span = document.createElement('span');
    span.textContent = task.text;
    label.append(cb, span);

    const del = document.createElement('button');
    del.type = 'button';
    del.textContent = 'Delete';
    del.addEventListener('click', () => {
      tasks = tasks.filter((t) => t.id !== task.id);
      save();
      render();
    });

    li.append(label, del);
    listEl.appendChild(li);
  }
  const remaining = tasks.filter((t) => !t.done).length;
  countEl.textContent = \`\${remaining} left\`;
}

formEl.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = inputEl.value.trim();
  if (!text) return;
  tasks.unshift({ id: Date.now().toString(36), text, done: false });
  inputEl.value = '';
  save();
  render();
});

document.querySelectorAll('.filters button').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.filters button').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    filter = btn.dataset.filter || 'all';
    render();
  });
});

render();
`,
    },
  ];
}

function buildSnakeScaffold(filePath: string): LocalBuildAction[] {
  return [
    {
      type: 'write',
      path: filePath,
      content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Snake</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0a0d12; color: #e2e8f0; font-family: monospace; }
    .wrap { text-align: center; }
    .hud { display: flex; justify-content: space-between; margin-bottom: 0.5rem; font-size: 0.9rem; }
    canvas { background: #10151f; border: 1px solid #253044; display: block; }
    button { margin-top: 0.75rem; padding: 0.4rem 0.9rem; background: #171f2e; color: #34d399; border: 1px solid #253044; cursor: pointer; font-family: monospace; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="hud"><span>Snake</span><span id="score">Score: 0</span></div>
    <canvas id="game" width="400" height="400"></canvas>
    <button id="restart" type="button">Restart (R)</button>
  </div>
  <script>
    const canvas = document.getElementById('game');
    const ctx = canvas.getContext('2d');
    const scoreEl = document.getElementById('score');
    const grid = 20, count = 20;
    let snake, dir, food, score, alive;

    function spawnFood() {
      do {
        food = { x: Math.floor(Math.random() * count), y: Math.floor(Math.random() * count) };
      } while (snake.some((s) => s.x === food.x && s.y === food.y));
    }

    function reset() {
      snake = [{ x: 10, y: 10 }, { x: 9, y: 10 }, { x: 8, y: 10 }];
      dir = { x: 1, y: 0 };
      score = 0;
      alive = true;
      scoreEl.textContent = 'Score: 0';
      spawnFood();
    }

    function step() {
      if (!alive) return;
      const head = { x: snake[0].x + dir.x, y: snake[0].y + dir.y };
      if (head.x < 0 || head.y < 0 || head.x >= count || head.y >= count || snake.some((s) => s.x === head.x && s.y === head.y)) {
        alive = false;
        draw();
        return;
      }
      snake.unshift(head);
      if (head.x === food.x && head.y === food.y) {
        score += 1;
        scoreEl.textContent = 'Score: ' + score;
        spawnFood();
      } else {
        snake.pop();
      }
      draw();
    }

    function draw() {
      ctx.fillStyle = '#10151f';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = '#fb7185';
      ctx.fillRect(food.x * grid + 2, food.y * grid + 2, grid - 4, grid - 4);
      snake.forEach((s, i) => {
        ctx.fillStyle = i === 0 ? '#34d399' : '#38bdf8';
        ctx.fillRect(s.x * grid + 1, s.y * grid + 1, grid - 2, grid - 2);
      });
      if (!alive) {
        ctx.fillStyle = 'rgba(10,13,18,0.75)';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 20px monospace';
        ctx.textAlign = 'center';
        ctx.fillText('Game Over — Press R', canvas.width / 2, canvas.height / 2);
      }
    }

    window.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp' && dir.y === 0) dir = { x: 0, y: -1 };
      if (e.key === 'ArrowDown' && dir.y === 0) dir = { x: 0, y: 1 };
      if (e.key === 'ArrowLeft' && dir.x === 0) dir = { x: -1, y: 0 };
      if (e.key === 'ArrowRight' && dir.x === 0) dir = { x: 1, y: 0 };
      if (e.key.toLowerCase() === 'r') reset();
    });
    document.getElementById('restart').addEventListener('click', reset);

    reset();
    draw();
    setInterval(step, 110);
  </script>
</body>
</html>
`,
    },
  ];
}

function buildCalculatorScaffold(filePath: string): LocalBuildAction[] {
  return [
    {
      type: 'write',
      path: filePath,
      content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Calculator</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0a0d12; color: #e2e8f0; font-family: monospace; }
    .calc { width: 280px; background: #10151f; border: 1px solid #253044; border-radius: 10px; padding: 14px; }
    #display { width: 100%; margin-bottom: 10px; padding: 12px; text-align: right; font-size: 1.4rem; background: #0a0d12; color: #e2e8f0; border: 1px solid #253044; border-radius: 6px; box-sizing: border-box; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
    button { padding: 14px 0; font-size: 1rem; border-radius: 6px; border: 1px solid #253044; background: #171f2e; color: #e2e8f0; cursor: pointer; font-family: monospace; }
    button.op { color: #38bdf8; }
    button.eq { background: #1e3a2f; color: #34d399; grid-column: span 2; }
  </style>
</head>
<body>
  <div class="calc">
    <input id="display" type="text" readonly value="0" />
    <div class="grid" id="keys"></div>
  </div>
  <script>
    const display = document.getElementById('display');
    const keysEl = document.getElementById('keys');
    const keys = ['C', '(', ')', '/', '7', '8', '9', '*', '4', '5', '6', '-', '1', '2', '3', '+', '0', '.', '='];
    let expr = '';

    function press(k) {
      if (k === 'C') { expr = ''; display.value = '0'; return; }
      if (k === '=') {
        if (!/^[0-9+\\-*/().\\s]+$/.test(expr)) { display.value = 'Error'; expr = ''; return; }
        try {
          const val = Function('"use strict"; return (' + expr + ')')();
          expr = Number.isFinite(val) ? String(val) : '';
          display.value = expr || 'Error';
        } catch {
          display.value = 'Error';
          expr = '';
        }
        return;
      }
      expr += k;
      display.value = expr;
    }

    keys.forEach((k) => {
      const b = document.createElement('button');
      b.textContent = k;
      if (['/', '*', '-', '+', 'C', '(', ')'].includes(k)) b.classList.add('op');
      if (k === '=') b.classList.add('eq');
      b.addEventListener('click', () => press(k));
      keysEl.appendChild(b);
    });
  </script>
</body>
</html>
`,
    },
  ];
}

function buildWebScaffold(dir: string): LocalBuildAction[] {
  const p = (name: string) => (dir === '.' ? name : `${dir}/${name}`);
  return [
    {
      type: 'write',
      path: p('index.html'),
      content: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${dir === '.' ? 'App' : dir}</title>
  <link rel="stylesheet" href="style.css" />
</head>
<body>
  <main class="container">
    <h1>${dir === '.' ? 'Web App' : dir}</h1>
    <p>Scaffolded locally by OpenCode.</p>
    <button id="counter" type="button">Clicks: 0</button>
  </main>
  <script src="app.js"></script>
</body>
</html>
`,
    },
    {
      type: 'write',
      path: p('style.css'),
      content: `* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #0a0d12; color: #e2e8f0; font-family: system-ui, sans-serif; }
.container { width: min(92vw, 32rem); padding: 2rem; border-radius: 10px; background: #10151f; border: 1px solid #253044; }
h1 { margin: 0 0 0.5rem; }
p { color: #94a3b8; margin: 0 0 1.25rem; }
button { padding: 0.55rem 1rem; border-radius: 6px; border: 1px solid #38bdf8; background: #171f2e; color: #e2e8f0; cursor: pointer; }
`,
    },
    {
      type: 'write',
      path: p('app.js'),
      content: `let count = 0;
const btn = document.getElementById('counter');
btn.addEventListener('click', () => {
  count += 1;
  btn.textContent = \`Clicks: \${count}\`;
});
`,
    },
    {
      type: 'write',
      path: p('README.md'),
      content: `# ${dir === '.' ? 'Web App' : dir}\n\nOpen \`index.html\` or edit \`style.css\` and \`app.js\`.\n`,
    },
  ];
}

function buildPythonScaffold(dir: string): LocalBuildAction[] {
  const p = (name: string) => (dir === '.' ? name : `${dir}/${name}`);
  return [
    {
      type: 'write',
      path: p('main.py'),
      content: `#!/usr/bin/env python3
import argparse
from utils import format_greeting


def main() -> None:
    parser = argparse.ArgumentParser(description="${dir === '.' ? 'Python CLI' : dir}")
    parser.add_argument("--name", default="developer", help="Recipient name")
    args = parser.parse_args()
    print(format_greeting(args.name))


if __name__ == "__main__":
    main()
`,
    },
    {
      type: 'write',
      path: p('utils.py'),
      content: `def format_greeting(name: str) -> str:
    cleaned = name.strip() or "developer"
    return f"Hello, {cleaned}!"
`,
    },
    {
      type: 'write',
      path: p('README.md'),
      content: `# ${dir === '.' ? 'Python CLI' : dir}\n\nRun with \`python3 main.py --name you\`.\n`,
    },
  ];
}

function buildApiScaffold(dir: string): LocalBuildAction[] {
  const p = (name: string) => (dir === '.' ? name : `${dir}/${name}`);
  return [
    {
      type: 'write',
      path: p('package.json'),
      content: JSON.stringify(
        {
          name: (dir === '.' ? 'api-server' : dir.split('/').pop() || 'api-server').toLowerCase(),
          version: '1.0.0',
          type: 'module',
          scripts: { start: 'node server.js' },
        },
        null,
        2
      ) + '\n',
    },
    {
      type: 'write',
      path: p('server.js'),
      content: `import http from 'node:http';

const PORT = Number(process.env.PORT) || 3000;

const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/health') {
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.end(JSON.stringify({ message: 'API ready', path: req.url }));
});

server.listen(PORT, () => {
  console.log(\`Server listening on http://localhost:\${PORT}\`);
});
`,
    },
    {
      type: 'write',
      path: p('README.md'),
      content: `# ${dir === '.' ? 'API Server' : dir}\n\nZero-dependency Node HTTP server. Run with \`node server.js\`.\n`,
    },
  ];
}

function buildTsScaffold(dir: string): LocalBuildAction[] {
  const p = (name: string) => (dir === '.' ? name : `${dir}/${name}`);
  return [
    {
      type: 'write',
      path: p('package.json'),
      content: JSON.stringify(
        {
          name: (dir === '.' ? 'ts-project' : dir.split('/').pop() || 'ts-project').toLowerCase(),
          version: '1.0.0',
          type: 'module',
          scripts: { build: 'tsc' },
        },
        null,
        2
      ) + '\n',
    },
    {
      type: 'write',
      path: p('tsconfig.json'),
      content: JSON.stringify(
        {
          compilerOptions: {
            target: 'ES2022',
            module: 'ESNext',
            moduleResolution: 'bundler',
            strict: true,
            outDir: 'dist',
          },
          include: ['src'],
        },
        null,
        2
      ) + '\n',
    },
    {
      type: 'write',
      path: p('src/index.ts'),
      content: `export function greet(name: string): string {
  return \`Hello, \${name}!\`;
}

console.log(greet('OpenCode'));
`,
    },
    {
      type: 'write',
      path: p('README.md'),
      content: `# ${dir === '.' ? 'TypeScript Project' : dir}\n\nBuild with \`npx tsc\`.\n`,
    },
  ];
}

export function runLocalOpencodePrompt(params: {
  raw: string;
  mode: 'build' | 'plan';
  cwd: string;
  dirEntries: string[];
  attachedFiles: AttachedFileInfo[];
}): LocalBuildResult {
  const { raw, mode, cwd, dirEntries, attachedFiles } = params;
  const lower = raw.toLowerCase();

  // 1. Replace text in file: replace "old" with "new" in file.txt
  const replaceMatch = raw.match(
    /^replace\s+("[^"]*"|'[^']*'|\S+)\s+with\s+("[^"]*"|'[^']*'|\S+)\s+in\s+(\S+)$/i
  );
  if (replaceMatch) {
    const oldText = unescapeLiteral(unquote(replaceMatch[1]));
    const newText = unescapeLiteral(unquote(replaceMatch[2]));
    const targetPath = replaceMatch[3].replace(/^@/, '');
    if (mode === 'plan') {
      return {
        summary: `[Plan] Would replace "${oldText}" with "${newText}" in ${targetPath}. Switch to Build mode (Tab) to apply.`,
        actions: [],
        commands: [],
      };
    }
    const found = attachedFiles.find((f) => f.path === targetPath);
    if (!found) {
      return {
        summary: `File not found: ${targetPath}. Check the path or run !ls to list files.`,
        actions: [],
        commands: ['ls'],
      };
    }
    if (!found.content.includes(oldText)) {
      return {
        summary: `Could not find "${oldText}" inside ${targetPath}. No changes made.`,
        actions: [],
        commands: [`cat ${targetPath}`],
      };
    }
    return {
      summary: `Replaced "${oldText}" with "${newText}" in ${targetPath}.`,
      actions: [{ type: 'write', path: targetPath, content: found.content.replaceAll(oldText, newText) }],
      commands: [`cat ${targetPath}`],
    };
  }

  // 2. Append text to file: append "hello" to notes.txt
  const appendMatch = raw.match(/^append\s+("[^"]*"|'[^']*'|.+?)\s+to\s+(\S+)$/i);
  if (appendMatch) {
    const addition = unescapeLiteral(unquote(appendMatch[1]));
    const targetPath = appendMatch[2].replace(/^@/, '');
    if (mode === 'plan') {
      return {
        summary: `[Plan] Would append "${addition}" to ${targetPath}. Switch to Build mode (Tab) to apply.`,
        actions: [],
        commands: [],
      };
    }
    const found = attachedFiles.find((f) => f.path === targetPath);
    const existing = found ? found.content : '';
    const next = existing ? `${existing.replace(/\n$/, '')}\n${addition}\n` : `${addition}\n`;
    return {
      summary: `${found ? 'Appended to' : 'Created'} ${targetPath}.`,
      actions: [{ type: 'write', path: targetPath, content: next }],
      commands: [`cat ${targetPath}`],
    };
  }

  // 3. Delete / remove file
  const deleteMatch = raw.match(/^(?:delete|remove|rm)\s+(\S+)$/i);
  if (deleteMatch) {
    const targetPath = deleteMatch[1].replace(/^@/, '');
    if (mode === 'plan') {
      return {
        summary: `[Plan] Would delete ${targetPath}. Switch to Build mode (Tab) to apply.`,
        actions: [],
        commands: [],
      };
    }
    return {
      summary: `Requested removal of ${targetPath}. Use /undo to restore it if needed.`,
      actions: [{ type: 'delete', path: targetPath }],
      commands: ['ls'],
    };
  }

  // 4. Rename / move file
  const moveMatch = raw.match(/^(?:rename|move|mv)\s+(\S+)\s+(?:to\s+)?(\S+)$/i);
  if (moveMatch) {
    const src = moveMatch[1].replace(/^@/, '');
    const dst = moveMatch[2].replace(/^@/, '');
    if (mode === 'plan') {
      return {
        summary: `[Plan] Would move ${src} to ${dst}. Switch to Build mode (Tab) to apply.`,
        actions: [],
        commands: [],
      };
    }
    const found = attachedFiles.find((f) => f.path === src);
    if (!found) {
      return {
        summary: `Source file not found: ${src}.`,
        actions: [],
        commands: ['ls'],
      };
    }
    return {
      summary: `Moved ${src} -> ${dst}.`,
      actions: [
        { type: 'write', path: dst, content: found.content },
        { type: 'delete', path: src },
      ],
      commands: ['ls'],
    };
  }

  // 5. Make directory
  const mkdirMatch = raw.match(/^mkdir\s+(\S+)$/i);
  if (mkdirMatch) {
    const dirName = mkdirMatch[1].replace(/^@/, '').replace(/\/+$/, '');
    if (mode === 'plan') {
      return {
        summary: `[Plan] Would create directory ${dirName}/. Switch to Build mode (Tab) to apply.`,
        actions: [],
        commands: [],
      };
    }
    return {
      summary: `Created directory ${dirName}/.`,
      actions: [{ type: 'mkdir', path: dirName }],
      commands: [`ls -la ${dirName}`],
    };
  }

  // 6. Explicit file creation: create <file> with <text> | write <file>: <text> | create <file>
  const explicitWriteMatch = raw.match(/^(?:create|write)\s+([^\s]+\.[a-zA-Z0-9]{1,8})(?:\s+(?:with|:)\s+([\s\S]+))?$/i);
  if (explicitWriteMatch && !/\b(website|web app|todo|snake|calculator|api|server|project)\b/i.test(raw)) {
    const targetPath = explicitWriteMatch[1].replace(/^@/, '');
    const rawBody = explicitWriteMatch[2];
    const body = rawBody ? unescapeLiteral(unquote(rawBody)) : starterContentForFile(targetPath);
    if (mode === 'plan') {
      return {
        summary: `[Plan] Would write ${targetPath} (${body.split('\n').length} lines). Switch to Build mode (Tab) to apply.`,
        actions: [],
        commands: [],
      };
    }
    return {
      summary: `${rawBody ? 'Wrote' : 'Created starter'} ${targetPath}.`,
      actions: [{ type: 'write', path: targetPath, content: body }],
      commands: [`cat ${targetPath}`],
    };
  }

  // 7. Scaffolds / multi-file Build recipes (both explicit `scaffold ...` and natural phrases)
  const dirArgMatch = raw.match(/\b(?:in|into|folder|dir)\s+([a-zA-Z0-9._\-/]+)\s*$/i);
  const scaffoldArgMatch = raw.match(/^scaffold\s+(web|todo|snake|calc|calculator|python|py|api|node|ts|typescript)(?:\s+([a-zA-Z0-9._\-/]+))?$/i);

  const scaffoldType = scaffoldArgMatch
    ? scaffoldArgMatch[1].toLowerCase()
    : /\btodo\b/.test(lower)
    ? 'todo'
    : /\bsnake\b/.test(lower)
    ? 'snake'
    : /\bcalc(?:ulator)?\b/.test(lower)
    ? 'calculator'
    : /\b(website|web app|landing page|html app|web project)\b/.test(lower)
    ? 'web'
    : /\b(python|py)\b/.test(lower) && /\b(build|create|make|scaffold|new|script|cli|app)\b/.test(lower)
    ? 'python'
    : /\b(api|express|http server|node server|backend)\b/.test(lower) && /\b(build|create|make|scaffold|new)\b/.test(lower)
    ? 'api'
    : /\b(typescript|ts)\b/.test(lower) && /\b(build|create|make|scaffold|new|project)\b/.test(lower)
    ? 'ts'
    : null;

  if (scaffoldType) {
    const rawTarget = scaffoldArgMatch?.[2] || dirArgMatch?.[1] || '';
    const isSingleHtml = scaffoldType === 'snake' || scaffoldType === 'calculator' || scaffoldType === 'calc';
    let actions: LocalBuildAction[] = [];
    let label = '';
    let cmds: string[] = [];

    if (scaffoldType === 'todo') {
      const dir = rawTarget ? sanitizeDirName(rawTarget, 'todo-app') : 'todo-app';
      actions = buildTodoScaffold(dir);
      label = `Todo app in ${dir}/`;
      cmds = [`ls -la ${dir}`, `cat ${dir}/index.html`];
    } else if (scaffoldType === 'snake') {
      const target = rawTarget ? (rawTarget.endsWith('.html') ? rawTarget : `${sanitizeDirName(rawTarget, 'snake')}.html`) : 'snake.html';
      actions = buildSnakeScaffold(target);
      label = `playable Snake game at ${target}`;
      cmds = [`ls -la ${target}`];
    } else if (scaffoldType === 'calculator' || scaffoldType === 'calc') {
      const target = rawTarget ? (rawTarget.endsWith('.html') ? rawTarget : `${sanitizeDirName(rawTarget, 'calculator')}.html`) : 'calculator.html';
      actions = buildCalculatorScaffold(target);
      label = `Calculator app at ${target}`;
      cmds = [`ls -la ${target}`];
    } else if (scaffoldType === 'web') {
      const dir = rawTarget ? sanitizeDirName(rawTarget, 'web-app') : 'web-app';
      actions = buildWebScaffold(dir);
      label = `web app in ${dir}/`;
      cmds = [`ls -la ${dir}`, `cat ${dir}/index.html`];
    } else if (scaffoldType === 'python' || scaffoldType === 'py') {
      const dir = rawTarget ? sanitizeDirName(rawTarget, 'py-cli') : 'py-cli';
      actions = buildPythonScaffold(dir);
      label = `Python CLI project in ${dir}/`;
      cmds = [`ls -la ${dir}`, `cat ${dir}/main.py`];
    } else if (scaffoldType === 'api' || scaffoldType === 'node') {
      const dir = rawTarget ? sanitizeDirName(rawTarget, 'api-server') : 'api-server';
      actions = buildApiScaffold(dir);
      label = `Node HTTP API in ${dir}/`;
      cmds = [`ls -la ${dir}`, `cat ${dir}/server.js`];
    } else if (scaffoldType === 'ts' || scaffoldType === 'typescript') {
      const dir = rawTarget ? sanitizeDirName(rawTarget, 'ts-app') : 'ts-app';
      actions = buildTsScaffold(dir);
      label = `TypeScript starter in ${dir}/`;
      cmds = [`ls -la ${dir}`, `cat ${dir}/src/index.ts`];
    }

    if (mode === 'plan') {
      const fileList = actions.map((a) => `  - ${a.path}`).join('\n');
      return {
        summary: `[Plan] Ready to build ${label} (${actions.length} ${isSingleHtml ? 'file' : 'files'}):\n${fileList}\n\nPress Tab to switch to Build mode and re-run to write these files.`,
        actions: [],
        commands: [],
      };
    }

    return {
      summary: `Built ${label} (${actions.length} file${actions.length === 1 ? '' : 's'}) with tracked diffs. Run /undo to revert if needed.`,
      actions,
      commands: cmds,
    };
  }

  // 8. If files were referenced, provide real structured analysis
  if (attachedFiles.length > 0) {
    const analyses = attachedFiles.map(analyzeFile);
    return {
      summary: [
        `[${mode === 'plan' ? 'Plan' : 'Build'}] Analyzed ${attachedFiles.length} file(s) in ${cwd}:`,
        ...analyses.map((a) => `  - ${a}`),
        '',
        `Local workspace mode is active (no external AI model connected). Use \`replace "old" with "new" in <file>\`, \`append "text" to <file>\`, or \`delete <file>\` to apply tracked diffs.`,
      ].join('\n'),
      actions: [],
      commands: attachedFiles.slice(0, 2).map((f) => `cat ${f.path}`),
    };
  }

  // 9. Clear, honest guidance for unrecognized freeform prompts (no vague glob dead-end)
  return {
    summary: [
      `OpenCode is running in local workspace mode (${cwd}, ${dirEntries.length} items) without an external AI API key connected.`,
      ``,
      `Try a Build command to generate real files & inline diffs:`,
      `  build a todo app            Create index.html, style.css, app.js`,
      `  build a snake game          Create playable snake.html`,
      `  build a calculator          Create calculator.html`,
      `  scaffold web|python|api|ts  Generate a multi-file starter project`,
      `  create app.py               Create a language-specific starter file`,
      `  replace "a" with "b" in f   Edit text in place with inline diff`,
      `  append "line" to f          Append content to a file`,
      `  /init · /grep <text> · !cmd Workspace context, search & shell`,
    ].join('\n'),
    actions: [],
    commands: ['ls -la'],
  };
}
