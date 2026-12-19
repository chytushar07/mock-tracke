# Mock Tracker MCP server

Lets Claude (claude.ai on the web, phone or desktop) read each person's recorded questions the way the website shows them: the Today numbers, topics, sessions, the question bank, a question's full text, options, answer path and explanation, and the question pictures.

- **Read-only.** It can't change recordings, labels or scores.
- **Same numbers as the website.** It uses the website's own code: `codec/` and `site/src/core/derive.js`.
- **Data from Google Drive.** It reads through the Drive script (`apps-script/Code.gs`) with each person's name and passcode, like the website.
- **Keeps a copy in Drive to start fast.** It stores its own copy of the section images in `MockTracker/<Name>/data/mcp-cache-<n>.json`. After a restart it reads a few documents instead of downloading every file (~1 minute for Siddhi's 102 recordings). Only new recordings are added to the copy. To turn this off, set `MT_DRIVE_CACHE=off`.
- **No dependencies.** It needs Node 20 or newer.

## Tools
| Tool | What it gives |
|---|---|
| `overview` | Questions practised, % right, average time per question (overall and per section, with the GMAT pace), sessions, streak, expected score, what to work on next, timing advice, common mistakes, week by week |
| `topics` | Every topic: questions, % right, adjusted, average time, why wrong (concept/time/careless), marks lost |
| `list_sessions` | Sessions, newest first, with the `sid` |
| `get_session` | One session question by question, with each `qid` |
| `search_questions` | The question bank (repeat attempts grouped); filter by text, section, topic, result, dates; sort |
| `get_question` | Everything about one question, including the full text, options, explanation, link and every attempt |
| `get_question_picture` | The picture of the question (`which: "answer"` for the picture after Submit) |
| `refresh` | Reload from Drive now (otherwise at most every 5 minutes, in the background) |

Every tool takes `person` (`Siddhi` or `Tushar`; the first one in `MT_PEOPLE` is the default).

## Settings (environment variables)
| Name | Value |
|---|---|
| `MT_PEOPLE` | `Siddhi:<passcode>,Tushar:<passcode>` (the website passcodes; **never commit them**) |
| `MCP_TOKEN` | 24+ random characters. It's the secret part of the URL and the only thing protecting the data |
| `MT_SCRIPT_URL` | Optional. Defaults to the website's `UPLOAD_URL` (`web/drive-config.js`) |
| `TZ` | `Asia/Kolkata`, so streak days and dates are in Indian time |
| `PORT` | Set by the host |

## Put it online (Render, free)
1. Sign in at https://render.com with GitHub. Choose **New → Blueprint** and pick `chytushar07/mock-tracke`. It reads `render.yaml`.
2. Render asks for `MT_PEOPLE`. Type `Siddhi:<passcode>,Tushar:<passcode>`. It creates `MCP_TOKEN` by itself.
3. When the service is live, copy its address (e.g. `https://mock-tracker-mcp.onrender.com`). Copy `MCP_TOKEN` from **Environment**.
4. In claude.ai: **Settings → Connectors → Add custom connector**. Give it the name `Mock Tracker` and the URL `https://<service>.onrender.com/mcp/<MCP_TOKEN>`. No sign-in is needed.
5. Check it: open `https://<service>.onrender.com/health` and you should see `{"ok":true,...}`. Then ask Claude "Using Mock Tracker, how is Siddhi doing?".

Free Render services sleep after 15 minutes without use. The first question after that waits about a minute while the server wakes up and reads Drive. If a tool answers "Still downloading… try again in a minute", ask again.

Anyone with the full URL can read both people's questions. Don't share it. To revoke it, change `MCP_TOKEN` in Render and update the connector.

## Run it from the Claude desktop app instead (no hosting)
Add this to `claude_desktop_config.json` (Settings → Developer → Edit config). Use the repository folder on the laptop:
```json
{ "mcpServers": { "mock-tracker": { "command": "node", "args": ["C:\\path\\to\\mock-tracke\\mcp\\server.mjs", "--stdio"], "env": { "MT_PEOPLE": "Siddhi:<passcode>,Tushar:<passcode>", "TZ": "Asia/Kolkata" } } } }
```

## Develop
`node --test test/unit/mcp.test.mjs` runs every tool against a fake Drive script with made-up sessions. Locally: `MCP_TOKEN=$(openssl rand -hex 16) MT_PEOPLE=… node mcp/server.mjs`, then POST JSON-RPC to `http://localhost:8787/mcp/<token>`.
