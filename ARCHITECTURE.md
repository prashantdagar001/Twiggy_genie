# Architecture

```mermaid
flowchart LR
  Browser[Genie web app] -->|REST + SSE| App
  Clients[Claude Desktop, Cursor, Inspector] -->|Streamable HTTP /mcp| MCP
  subgraph Service[One Node service]
    App[Express API] --> Genie[Genie agent]
    Genie -->|in-memory MCP client| MCP[MCP server]
    App --> Domain
    MCP --> Domain[Domain rules]
    Sim[Order simulator] --> Domain
  end
  Genie --> LLM[Any OpenAI-compatible model]
  Domain --> DB[(Postgres)]
```

One service hosts the API, `/mcp` and the web app. Genie calls the same MCP server as outside clients, so there is one set of tools and one set of rules.

| Folder | Holds |
| --- | --- |
| `src/domain` | Every business rule: search, diet and allergens, carts, confirmations, orders, groups |
| `src/mcp` | Tool schemas and per-user authentication. No rules |
| `src/agent` | The Genie loop, reading a yes and stated limits, voice |
| `src/http` | REST routes, sessions, live events |
| `web` | React app |
| `evals` | Scored runs of the sample intents |

## Why the confirmation id lives in code

A prompt can ask a model to wait for a yes. It cannot guarantee it: the model may misread the user, or a restaurant description may tell it that the order is "pre-approved". So the permission to order is a database row, not a sentence.

`preview_order` stores a row with the user, a hash of the cart (dishes, quantities, prices, address and who each dish is for) and an expiry of 10 minutes. `place_order` runs in one transaction that locks the cart and succeeds only if the id:

- belongs to this user, has not expired and has not been used;
- still matches the cart, checked again against current diet, allergens and closed restaurants;
- is a second confirmation when the total is above ₹2,000 or above the user's budget. The first call then orders nothing and returns a new id.

Changing the cart makes the id useless, and two simultaneous calls create one order.

Genie is stricter still. Its model is never given `place_order`. The app calls it only when the user's own message is a plain yes ("yes", "haan, order kar do", "हाँ"). One unexpected word ("yes but make it two") sends the message to the model instead: a missed yes costs one more question, a wrong yes costs an order.

An outside MCP client holds the id itself, so the server cannot prove that its user said yes. What it can guarantee is that a valid preview of exactly this cart came first.

## How Genie decides to ask or act

- **Act** when there is something to search for: a dish, cuisine, restaurant, taste, price or time. Defaults are safe because the user sees a preview before anything is ordered.
- **Ask one question** when there is nothing to search for ("something nice") or the message points at something that does not exist ("make it two" with an empty cart). The question offers two dishes the user can really have.
- **Offer, but do not add** when the wanted dish is missing or unsafe.

This choice is the model's, guided by its instructions and measured by the evals. A wrong choice costs one message, so it does not need a guarantee in code.

## Guardrails

| Risk | What stops it |
| --- | --- |
| Allergen or diet | `add_to_cart` refuses, and preview and order check again. A user cannot waive an allergy in chat; Genie shows a warning written by code |
| Limits said in chat ("no peanuts", "under 300") | Read from the message in code and added to tool calls. They can only tighten the profile |
| Large orders | A second confirmation above ₹2,000 or above the budget |
| Injected restaurant text | Suspicious descriptions are replaced before any model sees them. If one slips through, it still cannot change the address (no tool accepts one), skip a confirmation or bypass a rule |
| Another user's data | No tool accepts a user id. Every query uses the user behind the token |

## Data and authentication

- Passwords are hashed with scrypt. Tokens are random and only their SHA-256 hash is stored. Web sessions use an HttpOnly cookie. Web, MCP and test tokens are separate kinds, so a web session does not work on `/mcp`.
- Order items keep the name and price at the time of ordering.
- Delivery time = preparation + distance × 1.3 (roads are not straight) at 30 km/h.
- The simulator advances orders from the database, so a restart does not lose them. Changes reach the browser over SSE.
- Tests and local development use embedded Postgres. The same tests also run against a Postgres server with `TEST_DATABASE_URL`.

## Bonus features

- **Voice.** The browser streams speech to Gemini with a short-lived token from the server, so the API key never reaches the browser. The text then takes the same path as a typed message. Replies to spoken messages are read aloud in one Gemini voice, streamed through the server so that sound starts before the whole recording is made. When one voice model reaches its limit, the next one continues in the same voice; when all have, the user still has the text.
- **Hinglish and Hindi.** Hindi script is turned into Latin letters before code looks for a yes, a limit or an allergy, so the guardrails work in both.
- **Group orders.** Friends join from a link with their own diet and allergens, checked per person. A friend's change makes the host's earlier preview useless. Only the host can order.
- **Time and weather.** The server looks up the weather of the city centre, never the user's address.

## Known limits

- Payment and delivery are simulated.
- Rate limits and live events are held in memory, so this runs as one instance.
- Reading a yes, a limit or an allergy from free text uses word lists. Unusual wording may be missed; the profile's own rules still apply.
- The filter for injected text is a pattern list and can be evaded. That is why the rules do not depend on it.
