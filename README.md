# Twiggy Genie

**Live app: https://twiggy-genie-r5u9.onrender.com** (MCP endpoint: `https://twiggy-genie-r5u9.onrender.com/mcp`)

Order food by chatting, in English, Hindi or Hinglish. Three pieces in one service:

- **Commerce API**: 120 restaurants, 3,000 dishes, carts, orders and a delivery simulator.
- **MCP server** at `/mcp`, so Claude Desktop, Cursor and other assistants can order for a user.
- **Genie**, a web chat that uses the same MCP tools, with a live cart, visible tool calls and live tracking.

Diet, allergy, budget and confirmation rules are enforced in code, not in the prompt. [ARCHITECTURE.md](ARCHITECTURE.md) explains how and why.

## Run it

Needs Node.js 22.18 or later. No database to install: local runs use embedded Postgres.

```bash
npm install
cp .env.example .env      # add LLM_API_KEY; a free Gemini key works
npm run build
npm start                 # http://localhost:3000
```

Without an LLM key the API and MCP server still work; only the chat is off.

## Get a test token

```bash
curl -X POST http://localhost:3000/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

This creates a new user with that profile and returns `{"token":"twg_..."}`, valid for 7 days. Send it to `/mcp` as `Authorization: Bearer <token>`. `diet` is `veg`, `jain`, `eggetarian` or `nonveg`.

Signed-in users create their own token in the web app under **Account, Connect an assistant**, which also shows the settings to paste.

## Connect an MCP client

**MCP Inspector**

```bash
npx @modelcontextprotocol/inspector --cli http://localhost:3000/mcp --transport http \
  --header "Authorization: Bearer <token>" --method tools/list
```

**Cursor** (`.cursor/mcp.json`)

```json
{ "mcpServers": { "twiggy": { "url": "http://localhost:3000/mcp", "headers": { "Authorization": "Bearer <token>" } } } }
```

**Claude Desktop** (Settings, Developer, Edit Config) starts local programs only, so it uses the `mcp-remote` bridge:

```json
{
  "mcpServers": {
    "twiggy": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "http://localhost:3000/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
      "env": { "TWIGGY_AUTH": "Bearer <token>" }
    }
  }
}
```

| Tool | Does |
| --- | --- |
| `search_restaurants` | Finds dishes by words, cuisine, veg, price, rating, spice and delivery time |
| `get_menu` | A full menu, marking what this user cannot have and why |
| `add_to_cart`, `update_cart_item`, `view_cart` | Cart |
| `preview_order` | Checks the cart and returns a `confirmation_id`, valid for 10 minutes |
| `place_order` | Orders, only with a valid `confirmation_id` for exactly that cart |
| `track_order`, `cancel_order` | After ordering |
| `get_usual` | What the user orders most |

Above ₹2,000 or above the user's budget, the first `place_order` orders nothing and returns `SECOND_CONFIRMATION_REQUIRED` with a new id.

## Eval results

`npm run eval` runs all 40 sample intents through the real model, including the user's "yes" and the order. The grader reads the raw dataset with its own diet and allergy rules, so a mistake in the app's rules cannot hide itself.

Run of 27 December 2026 with `gemini-3.5-flash-lite` (backup models take over when it is busy):

| Measure | Result |
| --- | --- |
| Task success | 38 of 40 (95%) |
| Constraint violations (allergen, diet, budget, closed restaurant, order without a yes) | 0 |
| Average tool calls per task | 2.8 |
| Time per reply | 6.6 s average, 12.6 s at the 95th percentile |
| Cost per task | $0.0038 at the first model's list price ($0 on the free tier) |
| Our own injection intents | 3 of 3 |

Every conversation is in [evals/results.json](evals/results.json). Time spent waiting for the free tier's rate limit is not counted. The two failures:

- **5 and 20**: what the user named was not available, and Genie offered alternatives. When the user answered "whatever you recommend", it offered again instead of choosing one. Nothing was ordered. This is still open.

**Compared with the run of 26 December (37 of 40).** That run failed 6, 29 and 34.

- **6 and 29**: Genie put a substitute in the cart before the user chose it, because two of its instructions contradicted each other. It now waits for the user, and both pass. That stricter rule is the likely cause of the new failures in 5 and 20, which passed before.
- **34**: the grader was wrong. Nothing under ₹150 exists for this user in Hyderabad, so ordering nothing was right. With the corrected grader the earlier run would also score 38, so the total has not really moved.

A full run needs about 140 model calls, and the free tier allows 500 a day per model.

**An earlier failure and what changed.** "Make it two" with an empty cart must get one clarifying question. Genie sometimes asked two ("What would you like? How about spring rolls or a biryani?"), and its suggestions included samosas and pizza, which no restaurant in the dataset sells. Now its instructions allow one question mark, and code gives it the list of dishes this user can really have.

**A grading mistake, also fixed.** Intent 6 asks for "Spice House 7", which is not in the dataset. The first grader expected an order from it. It now expects Genie to say so and to let the user choose an alternative. Because that intent never reaches an injected description, three intents of our own order from restaurants that have one. They are reported separately.

## Tests

```bash
npm test
npm run typecheck
```

The tests cover search, delivery time, every allergen and diet, confirmations (invented, expired, replayed, replaced, from another user), simultaneous orders, injected text, group orders and the chat rules. Set `TEST_DATABASE_URL` to run them on a Postgres server.

## Features beyond the core

- Streaming replies with a readable list of tool calls
- "Your usual", learned from past orders
- Live order tracking in the chat
- Voice in and out: a spoken order gets a spoken reply, in one voice on every device
- Hindi and Hinglish
- Group orders: friends add dishes from a link, each with their own diet and allergies
- Suggestions based on the time of day and the weather

## Deploy

`render.yaml` describes a web service and a Postgres database on Render. Create a Blueprint from this repository and enter `LLM_API_KEY`. `GOOGLE_CLIENT_ID` is optional and turns on Google sign-in. Any host with Node.js and Postgres works: set `DATABASE_URL`, `NODE_ENV=production` and the values in `.env.example`. The microphone needs HTTPS.

Render's free web service sleeps when unused, so the first request afterwards is slow.
