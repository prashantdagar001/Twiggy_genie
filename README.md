# Twiggy Genie

Agentic food ordering for Twiggy: a commerce API, a remote MCP server, and Genie, a web agent that uses the same MCP tools.

## Design decisions before writing code

- One Node/TypeScript service hosts the API, `/mcp` and the web app, so there is one thing to deploy.
- Postgres in production; embedded Postgres (PGlite) for local development and tests, with the same SQL.
- Diet, allergen, budget and confirmation rules live in the commerce service. The MCP server and Genie both call it, so no prompt can bypass them.
- Restaurant descriptions are untrusted: some in the dataset contain prompt injections.
