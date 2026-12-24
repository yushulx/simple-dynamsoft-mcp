# Self-Hosting Guide (Ubuntu/Any Server)

Use this guide when you host the server yourself and expose MCP over HTTP.

## 1) Prepare Host

```bash
sudo apt update
sudo apt install -y git curl
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
node -v
npm -v
```

## 2) Clone and Install

```bash
git clone --recurse-submodules https://github.com/yushulx/simple-dynamsoft-mcp.git
cd simple-dynamsoft-mcp
npm ci
```

If you did not clone with submodules:

```bash
npm run data:bootstrap
npm run data:sync
```

## 3) Configure Environment

Create `.env` in repo root:

```dotenv
GEMINI_API_KEY=your_key_here
MCP_LOG_LEVEL=info
# Keep license tools off when others can reach this server
MCP_LICENSE_TOOLS=off
```

Default behavior:
- If `GEMINI_API_KEY` is set: provider is Gemini, fallback is lexical, hydration defaults to eager.
- If `GEMINI_API_KEY` is not set: provider is lexical, hydration defaults to lazy.
- Data and prebuilt RAG cache always check existing cache files first before download/build.

## 4) Start HTTP Server

```bash
node src/index.js --transport=http --host=0.0.0.0 --port=3333
```

Endpoint:
- `http://<server-ip>:3333/mcp`

## 5) Optional: systemd Service

Example `/etc/systemd/system/simple-dynamsoft-mcp.service`:

```ini
[Unit]
Description=Simple Dynamsoft MCP Server
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/simple-dynamsoft-mcp
ExecStart=/usr/bin/node /opt/simple-dynamsoft-mcp/src/index.js --transport=http --host=0.0.0.0 --port=3333
EnvironmentFile=/opt/simple-dynamsoft-mcp/.env
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

Enable and start:

```bash
sudo systemctl daemon-reload
sudo systemctl enable simple-dynamsoft-mcp
sudo systemctl start simple-dynamsoft-mcp
sudo systemctl status simple-dynamsoft-mcp
```

## Troubleshooting

- If startup says data is incomplete, run `npm run data:bootstrap` and `npm run data:sync`.
- For HTTP deployments, check service logs first:
  - `journalctl -u simple-dynamsoft-mcp -f`
- For Gemini mode, confirm `GEMINI_API_KEY` is present in service environment.
- Logs are JSON lines on stderr (`{"ts","level","component","event",...}`); startup entries use components `data`, `transport`, `startup`, and `rag`. Each tool call / resource read logs a short `component="mcp"` summary. Set `MCP_REQUEST_LOG_DIR` to also write daily JSONL files with arguments and full responses (see `.env.example` for `MCP_LOG_*` / `MCP_REQUEST_LOG_*` settings).
