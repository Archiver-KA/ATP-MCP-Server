# Import into ATP Protocol Docs (note)

> **Non-normative integration guidance.** Protocol requirements are owned by the ATP specification (`docs/ATP_PROTOCOL_SPECIFICATION.md` in ATP Protocol Docs). Nothing here authorizes a signature, a transaction or a deployment.

**The import has NOT been done.** Nothing in `ATP-Protocol-Docs` (inspected at HEAD `a6b9b03`, read-only) was changed. This note only records how the pages in this directory are written to be importable later, and what a maintainer would have to decide and edit.

## Conventions followed

ATP Protocol Docs uses plain Markdown with no framework or frontmatter, one folder per integration (`docs/sdk/`, `docs/developer/`), pages that open with a single `# Title`, a "non-normative integration guidance" banner, hand-written "Reading order" lists, heavy use of tables, and a release verdict owned solely by `docs/ATP_RELEASE_SECURITY_GATES.md`. The pages here follow that style, use only relative links and carry no frontmatter. The ATP specification has no MCP section and this guide set does not propose one.

## Proposed mapping

| This repository | Target in ATP Protocol Docs |
| --- | --- |
| `docs/guides/README.md` | `docs/mcp/README.md` |
| `docs/guides/getting-started.md` | `docs/mcp/getting-started.md` |
| `docs/guides/tool-reference.md` | `docs/mcp/tool-reference.md` |
| `docs/guides/authorization.md` | `docs/mcp/authorization.md` |
| `docs/guides/configuration.md` | `docs/mcp/configuration.md` |
| `docs/guides/application-adapter-api.md` | `docs/mcp/application-adapter-api.md` |
| `docs/guides/operations.md` | `docs/mcp/operations.md` |
| `docs/guides/security-model.md` | `docs/mcp/security-model.md` |
| `docs/guides/PROTOCOL_DOCS_IMPORT.md` | not imported (this note) |

## Edits a maintainer would make elsewhere in ATP Protocol Docs

| File | Change |
| --- | --- |
| `docs/developer/README.md` | In the surfaces table add a row (for example "MCP server") pointing at `../mcp/README.md`, with a status cell that states the same limits as here (implemented and locally tested, not deployed, no live chain read, application backends blocked). Add `mcp/README.md` and `mcp/tool-reference.md` to the "Reading order" list. Note that the existing table cells predate this. |
| `README.md` (top level) | Add a row to the "Contents" table for `docs/mcp/`. |
| `docs/ATP_DOCUMENTATION_INDEX.md` | List `docs/mcp/` as non-normative integration guidance, with the ATP specification and the release gates still owning requirements and verdict. |
| `docs/ATP_RELEASE_SECURITY_GATES.md` | None required. The MCP server's gates (G0-G6 in this repository's [release gates](../operations/RELEASE_GATES.md)) are a different, repository-local scale and must not be merged into the ATP verdict. |

## Link rewrites needed on import

The guides link into this repository (`../../src/...`, `../../schemas/...`, `../operations/...`, `../security/...`, `../protocol/...`, `../../deploy/...`, `../../examples/...`, `../../tests/...`, `../../CHANGELOG.md`). Those targets will not exist in ATP Protocol Docs. Replace them with absolute links to the server repository at a pinned commit, or inline the needed facts. Links between the guides themselves stay valid.

## Open points for the maintainer

- Which repository owns the pages after import, and how the two copies are kept in step (the guides cite source files and change when the code changes).
- Whether a status table with dated claims ("as of 2026-11-13") belongs in a protocol-docs tree, or should be generated at import time.
- Whether the Application Adapter API (a `DESIGN_PROPOSAL` owned by application backends, not by ATP) should be imported at all.
