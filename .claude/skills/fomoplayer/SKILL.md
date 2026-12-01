---
name: fomoplayer
description: Use when the user asks you to do anything with their Fomo Player music library through the Fomo Player MCP tools — finding tracks, managing follows, carts, ignores or search notifications, analytics queries, or bulk operations.
---

# Fomo Player library tools

The repository's `.mcp.json` defines two servers that run the same tools
(`packages/cli/mcp/server.js`) against different backends:

- **`fomoplayer-production`**: the user's real library. Use it when the user talks
  about "my library", "my carts" and so on.
- **`fomoplayer-local`**: a backend running from this checkout
  (`FOMOPLAYER_LOCAL_API_URL`, default `http://localhost:4003/api`). Use it for
  development and testing.

When a request could mean either, ask which one. Writes to production change the
user's real data.

## Setup errors

Tool errors that say what to set come from missing configuration. Tell the user
the fix:

- `FOMOPLAYER_API_URL must be set` or `is not an http(s) URL`: export
  `FOMOPLAYER_PRODUCTION_API_URL` (the production API base URL, ending in `/api`)
  or `FOMOPLAYER_LOCAL_API_URL` in the shell that starts `claude`, then restart it.
- `Not logged in to <url>`: run
  `FOMOPLAYER_API_URL=<url> node packages/cli/src/index.js login` from the
  repository root. It opens the browser and stores a key for that URL.

## Working with the tools

1. `get_schema()` lists the tables and columns you can query. Read it before
   writing SQL. Table and column names follow the schema's naming rules
   (`store__track_bpm`, `store__track_preview_embedding`).
2. `execute_query(sql)` runs one read-only `SELECT`: at most 500 rows, a 3-second
   timeout, and only your own rows in the user tables (`cart`, `user__track`,
   ignores, search notifications, score weights, audio samples).
3. Make changes with the specific tools: `mark_track_heard`, `mark_all_heard`,
   `add_follow`, `add_ignore` / `remove_ignore`, `create_cart` / `delete_cart`,
   `add_search_notification` / `remove_search_notification`,
   `set_score_weights`. `execute_query` rejects anything but `SELECT`.

No tool adds tracks to a cart or removes them yet. For those, point the user to
the app.

Each API key is limited to 60 requests a minute and 1,000 a day by default.
Fetch many rows with one `execute_query` rather than one call per record.

## Examples

`execute_query` checks each query with a SQL parser that rejects `NATURAL JOIN`
and pgvector's `<=>` operator. Join with `JOIN … ON` and compare embeddings with
`cosine_distance()`. A distance query over every embedding can exceed the
3-second timeout, so limit it to a set such as a cart, a label or recent tracks.

Unheard Beatport tracks between 125 and 130 BPM. Store names are capitalised:

```sql
SELECT st.track_id
FROM store__track st
JOIN store s ON s.store_id = st.store_id
LEFT JOIN user__track ut ON ut.track_id = st.track_id
WHERE s.store_name = 'Beatport'
  AND st.store__track_bpm BETWEEN 125 AND 130
  AND ut.user__track_heard IS NULL
```

The tracks in cart 42 ordered by how much they sound like track 123 (cosine
distance of their preview embeddings, smallest first):

```sql
WITH emb AS (
  SELECT st.track_id, e.store__track_preview_embedding AS v
  FROM store__track st
  JOIN store__track_preview p ON p.store__track_id = st.store__track_id
  JOIN store__track_preview_embedding e ON e.store__track_preview_id = p.store__track_preview_id
  WHERE e.store__track_preview_embedding_type = 'discogs_multi_embeddings-effnet-bs64-1'
)
SELECT c.track_id, MIN(cosine_distance(c.v, seed.v)) AS distance
FROM emb seed
JOIN emb c ON c.track_id <> seed.track_id
JOIN track__cart tc ON tc.track_id = c.track_id AND tc.cart_id = 42
WHERE seed.track_id = 123
GROUP BY c.track_id
ORDER BY distance
LIMIT 20
```

To undo an accidental `mark_all_heard`, keep the `heardAt` it returns and call
`undo_mark_heard({ since: heardAt })`.
