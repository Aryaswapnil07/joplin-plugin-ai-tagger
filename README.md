# AI Smart Tagger (Joplin Plugin)

A privacy-first Joplin plugin (`app_min_version: 3.8`) that suggests note tags using Joplin's **built-in AI and semantic search plugin APIs** (`joplin.ai.chat` and `joplin.ai.search`), reusing existing vault tags and letting you review suggestions before anything is applied.

## Why this architecture?
- **No API keys or provider SDKs in the plugin** — inherits whichever provider and permission rules the user configured in **Settings → AI** (Joplin Cloud AI, OpenAI-compatible/Ollama, or Anthropic).
- **Reuses your vault taxonomy** — passes existing tag names and (optionally) tags from semantically similar notes via local `joplin.ai.search({ query: { noteId } })` so duplicate tags are avoided.
- **Review-before-apply** — opens a confirmation dialog with checkboxes (`existing` vs `new`) so notes are never modified silently.
- **Safe HTML & resilient parsing** — escapes note titles/tags in the dialog and handles plain JSON, fenced JSON, `{ "tags": [...] }`, and plain-text fallbacks.

## Usage
1. In Joplin 3.8+, enable AI in **Settings → AI** and configure your preferred provider (local or remote).
2. Select a note and click the **AI Smart Tagger** toolbar button (or run **Tools → Suggest AI tags for current note**).
3. Review the suggested tags, uncheck any you do not want, and click **Apply selected tags**.

## Settings (**Settings → AI Smart Tagger**)
- **Maximum tags to suggest** (`1–10`, default `5`)
- **Use similar notes to guide tag reuse** (default `true`; gracefully skipped if local embeddings are unavailable)

## Development
```bash
npm install
npm test        # runs unit tests (Node built-in test runner)
npm run dist    # compiles TypeScript + bundles publish/*.jpl archive
```

## License
MIT
