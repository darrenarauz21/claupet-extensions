<div align="center">

# Claupet Extensions

**Skills, screens, voices, assistants, MCP tools and specialists for Claupet and your coding agents. Signed, verified, one click away.**

**English** · [Español](README.es.md)

![Windows](https://img.shields.io/badge/Windows-10%20%7C%2011-D97757)
![Signed](https://img.shields.io/badge/packages-signed%20ES256-2A1F1A)
![Catalog](https://img.shields.io/badge/catalog-verified-6DB283)
![Any language](https://img.shields.io/badge/write%20them%20in-any%20language-8B5CF6)

[What they add](#what-they-add) · [How they fit](#how-they-fit-into-claupet) · [Safe by design](#safe-by-design) · [Make your own](#make-your-own) · [Get Claupet](https://github.com/darrenarauz21/claupet)

</div>

---

[Claupet](https://github.com/darrenarauz21/claupet) is the desktop app that keeps your usage, your coding-agent sessions
and a little desktop pet next to the clock, with Claupet Console (Chat, Terminal, Projects, Specialists, Settings) and a
local API. Extensions make it yours without changing the app: they add commands, screens, voices, models, tools and
agents. This repository is the official home of the extensions in Claupet's catalog, and of the signed catalog Claupet
reads to list, install and update them.

## What they add

- **Skills.** Your own `/commands` in Claupet's chat, the island and Terminal, and code that reacts to notices,
  sessions, tool use or files dropped on the pet. A skill can have the pet speak, animate and show cards on the island.
- **Screens.** A full HTML page of your own inside Claupet Console: it opens in the Extensions box or the main area,
  with its own icon and colors, and asks the extension for data. The Keyward - Vault extension manages your passwords
  and API keys this way.
- **Tools for your coding agents.** MCP servers (stdio or HTTP) that every session in Claupet Terminal gets at once,
  whatever the agent: Claude Code, Codex, Gemini CLI, Copilot CLI or OpenCode.
- **Specialists** *(experimental)*. Ready-made agents with their role, instructions and tools, that your sessions can
  delegate work to.
- **Voices and speech.** New voices and voice styles for Claupet, your own speech-to-text or text-to-speech engine, or
  a sound pack with a different sound for every heads-up: finished, waiting for you, permission, limits.
- **Assistants.** Answer from the pet and the island with the model you like: DeepSeek, Ollama, LM Studio, OpenRouter,
  Groq or any OpenAI-compatible server.
- **Pets.** A whole new character on your desktop, with its own animations, in place of Chibi.

Voices, speech and assistants take an exclusive slot: while that extension is on, Claupet's built-in engine for the
slot does not load, so two models never clash.

## How they fit into Claupet

- **One catalog, one click.** Official extensions live in this repository's signed catalog. Open **Claupet Console ›
  Settings › Extensions** to see what each brings, install it, approve its permissions, switch it off, update it or
  uninstall it. Each extension has its own page with its settings, permissions and log.
- **Your own files too.** Got a `.claupet` from somewhere else? Drop it on the pet, or use **Install from file…**.
  Claupet shows who signed it and what it asks for before installing.
- **They run next to Claupet, not inside it.** The code runs in its own process (or its own server), with the
  permissions of your Windows user. Claupet controls what it asks the app for; if an extension fails several times,
  Claupet turns it off and the slot falls back to what is built in.
- **Authoring is open.** Write it in Python, Node, Go, Rust, .NET or any language: a program, a native library with a
  small C ABI, or an HTTP server. One `manifest.json` describes it. See [Make your own](#make-your-own).

> [!NOTE]
> Extensions run on **Windows** for now.

## Safe by design

- **Signed official packages.** Packages in the official catalog are signed (ES256). Claupet shows who signed every
  package, and an official extension carries the official Claupet key, built into the app.
- **A signed catalog.** Claupet only trusts the catalog if its signature matches that key, never goes back to an
  older one, and only installs a package whose size and SHA-256 match what the catalog says.
- **You decide what it can do.** Each extension asks for the capabilities it needs (speaking through the pet,
  notices, the microphone, using Claude on your plan…) and you approve them. Secrets stay encrypted on your computer.
- **Kept apart.** Extensions run in their own process, never inside Claupet.

## Make your own

Write it in whatever you like: a program (Python, Node, Go, Rust, .NET…), a native library with a small C ABI, or
just an HTTP server. One `manifest.json` describes what it provides, and `Claupet --extension-pack` turns the folder
into a `.claupet` you can install.

📖 **[The extensions guide](https://github.com/darrenarauz21/claupet/blob/main/docs/extensiones/README.md)** (in
Spanish) covers every slot, the manifest, screens, permissions, the host API and complete examples.

Have an idea for the official catalog? [Open an issue](https://github.com/darrenarauz21/claupet-extensions/issues).

## For maintainers

### Layout

```text
extensions/<id>/        source of each extension (manifest.json + its files)
catalog.json            signed catalog (generated, never edited by hand)
docs/catalog.md         catalog format
```

Each version is published as a GitHub Release with the tag `<id>-v<version>` and one asset,
`<id>-<version>.claupet`, signed with the official Claupet extensions key.

### Publishing a version

1. Bump `version` in `extensions/<id>/manifest.json`.
2. Pack and sign it **locally** (the private key never goes to GitHub):
   `Claupet.exe --extension-pack extensions/<id> out/<id>-<version>.claupet --clave ~/.claupet-firma/claupet-extensiones.pem --firmante Claupet`
3. Create the Release `<id>-v<version>` with that file.
4. Regenerate and sign `catalog.json` with `--extension-catalog` (see [docs/catalog.md](docs/catalog.md)), then commit it.

## License

Each extension declares its own license in its manifest. Claupet is a personal, unofficial project, not affiliated
with Anthropic, DeepSeek, Google or OpenAI; their names and logos are trademarks of their respective owners.
