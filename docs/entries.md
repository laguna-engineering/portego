# Entries

An entry is one person's JSON value for one key on an artifact. Pages use
entries for votes, poll answers, checklists, and proposals. Agents read and
write the same entries through the MCP. Comments stay for discussion between
people.

## The contract

- Each person holds at most one value per key on an artifact. Writing a key
  again replaces that person's value. Other people's values for the key stay.
- A key is 1 to 200 printable ASCII characters with no spaces, such as
  `vote:P-01`.
- A value is any JSON value, at most 4000 bytes as JSON text.
- One person can hold at most 200 keys on one artifact.
- The values on one artifact are at most 1 MiB of JSON text together, so the
  whole list fits in one response. Past that, a write is refused.
- One person can make at most 60 changes a minute to one artifact's entries.
  Past that, a write is refused with `RATE_LIMITED`.
- Entries belong to the artifact, not to a version. A new version keeps them.
- A person can clear only their own values. Clearing a key they never set does
  nothing.

Every change is announced as `entry.changed` on `GET /api/events`. A change
that shows in the notifications also carries `"activity": true`.

## In the page

The bridge that Portego adds to every preview gives the page:

| Name | What it is |
| --- | --- |
| `window.portego.entries` | Every entry on the artifact: `{ key, value, authorId, author, updatedAt }`. `author` is a name; `authorId` is an opaque id that tells two people with one name apart. No email reaches the page. |
| `window.portego.viewerId` | The reader's `authorId`, set before each `portego:entries` event. It is null for someone on a public link who has not given a name yet. The page has no storage, so this is how it finds the reader's own entries after a reload. |
| `window.portego.readOnly` | Set before each `portego:entries` event. True on a read-only public link, where `set` and `clear` do nothing. Hide the controls that call them. |
| `window.portego.varda` | Set before each `portego:entries` event. `{ account, connected }` when the artifact's changes reach the [Varda integration](varda-integration.md#what-a-page-sees): `account` is Varda's `authorId`, and `connected` is true while Varda's listener holds its stream open. Null otherwise. Absent before the first event. |
| `portego:entries` event on `window` | Fired with the same list in `event.detail` when the page loads, after every change, by anyone, and when Varda's listener connects or goes away. |
| `window.portego.prAuthorId` | Set before each `portego:entries` event. The `authorId` of the person who opened the pull request the artifact reviews (see [varda-integration.md](varda-integration.md#pull-request-authors)). Null when it is not recorded, or when that person has not signed in. Absent before the first event. |
| `window.portego.set(key, value)` | Asks to set the reader's value for `key`. |
| `window.portego.clear(key)` | Asks to remove the reader's value for `key`. |
| `window.portego.renderComment(text, element)` | Replaces the element's content with `text` formatted as Portego formats comments (see [collaboration.md](collaboration.md#formatting)). It builds text nodes and elements, never HTML, so it is safe for text a reader wrote. |

The bridge script is added before `</head>`, so a script in `<body>` can use
`window.portego` directly. The entries arrive a moment after load; render from
the `portego:entries` event.

`set` and `clear` are requests. The application makes one only while the
reader's click is still active, and ignores it otherwise, so a page cannot
record anything as whoever opens it without a click. It then tells the reader
that a value was saved or removed, and the artifact's response list shows the
key and value.
The result reaches the page as the next `portego:entries` event; a refused
write produces no event and shows the reader an error. When the key or value
fails the server's checks, the reader sees only that the page could not save
the change, and the server's reason goes to the browser console.

A small poll:

```html
<script type="application/json" id="portego-entries">
{ "keys": { "poll": { "description": "The reader's choice.", "value": { "enum": ["A", "B"] } } } }
</script>
<button data-choice="A">A</button> <button data-choice="B">B</button>
<p id="tally"></p>
<script>
  window.addEventListener("portego:entries", (event) => {
    const votes = event.detail.filter((entry) => entry.key === "poll");
    const count = (choice) => votes.filter((entry) => entry.value === choice).length;
    document.getElementById("tally").textContent = `A: ${count("A")} · B: ${count("B")}`;
  });
  for (const button of document.querySelectorAll("[data-choice]")) {
    button.addEventListener("click", () => window.portego.set("poll", button.dataset.choice));
  }
</script>
```

## What an entry proves

An entry records that the page asked for it while the reader had just
clicked, somewhere in Portego. It does not prove the reader meant it: a page
decides what its own buttons do, and the click that opens an artifact from the
gallery counts too, so a page can record a vote as whoever opens it. That is
acceptable for votes, polls, and proposals among admitted colleagues, and the
reader sees each saved entry and can remove it. Do not use entries where the
record has to show what a person decided, such as an approval. See
[security.md](security.md).

## The schema

A page may declare the keys it accepts. The schema is optional; without one,
any well-formed key and value is accepted.

```html
<script type="application/json" id="portego-entries">
{
  "keys": {
    "vote:{item}": {
      "description": "One vote per person for an open item. Count distinct authors.",
      "params": { "item": { "enum": ["P-01", "P-02"] } },
      "value": { "const": true }
    },
    "propose:{id}": {
      "description": "A new feature or bug. The curator turns it into an item.",
      "value": {
        "type": "object",
        "required": ["kind", "title"],
        "properties": {
          "kind": { "enum": ["feature", "bug"] },
          "title": { "type": "string", "maxLength": 120 }
        }
      }
    }
  }
}
</script>
```

- `keys` maps key templates to rules. A template is literal text with up to
  three `{name}` placeholders. A placeholder matches one or more characters
  other than `:`, and two placeholders need literal text between them. A key
  takes the first template it matches.
- Each rule may have a `description`, `params` (a rule for each placeholder,
  checked against the matched text), `value` (a rule for the value),
  `notify` (see [Notifications](#notifications)), and `varda`.
- `"varda": true` sends each change to the key to the Varda integration, on a
  deployment that has it (see [varda-integration.md](varda-integration.md)).
  Without the integration, an upload whose schema has it is refused.
- A rule supports `description`, `type`, `enum`, `const`, `minLength`,
  `maxLength`, `minimum`, `maximum`, `properties`, `required`,
  `additionalProperties` (`true` or `false`), `items`, `minItems`, and
  `maxItems`, with their JSON Schema meaning. `type` is one of `string`,
  `number`, `integer`, `boolean`, `object`, `array`, and `null`.
- `"format": "comment"` marks a string as text a person writes, formatted like
  a comment. It needs `"type": "string"`, and `comment` is its only value. When
  the rule for a key's whole value has it, the entry list in Portego shows the
  value formatted and the entries API marks the entry with
  `"format": "comment"`. The page shows the text with
  `window.portego.renderComment`, which it can use for a nested field too.
- `pattern` is not supported. The server would run a regular expression that
  an uploaded page wrote, and a backtracking one can hold the process for
  minutes on a short input. Use `enum` or length limits instead.
- The schema is at most 16 KiB, with at most 100 key templates. A page
  declares at most one schema block.

### Notifications

An entry whose key notifies shows in the notifications of everyone who can see
the artifact and watches it at the `all` level (see
[api.md](api.md#watching)), as "A Person wrote `key` on Title". A key notifies when its rule
has `"notify": true`, or when its rule has no `notify` and its whole value has
`"format": "comment"`. `"notify": false` keeps a comment-like key out of the
notifications. A key in an artifact with no schema never notifies.

```json
{ "keys": {
  "note:{item}": { "value": { "type": "string", "format": "comment" } },
  "pick:{item}": { "notify": true, "value": { "enum": ["A", "B"] } },
  "vote:{item}": { "value": { "const": true } }
} }
```

Here a note or a pick notifies and a vote does not.

- Each person's key is one notification. A new value moves it to the top
  again. Writing the same value again changes nothing.
- Clearing the key removes the notification.
- What a person writes in the page is left out of their own notifications;
  what their agent writes through the MCP is listed, as for comments.

The upload checks the schema. A schema that is not valid JSON, uses a keyword
outside the list, or breaks a template rule refuses the upload with a message
that says what to fix, so the author finds out before anyone writes.

When the current version declares a schema, a write must match one of its
templates and fit its rules; a write that does not is refused with a message
that names the problem. The current version's schema applies whichever version
the writer is looking at. Entries written before a schema change stay as they
are: the schema is checked on write only, and the page decides how to read
older values.

The schema is written by the page's author, and the page is untrusted, so the
schema keeps honest pages and agents consistent and nothing more. What limits
a page is the click requirement, the rate limit, and the preview sandbox
described in [security.md](security.md).

## HTTP API

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/artifacts/:id/entries` | `{ entries, schema }`: every entry, oldest change first, and the current version's schema or `null`. An entry the schema formats like a comment has `"format": "comment"` |
| `PUT` | `/api/artifacts/:id/entries` | `{ "key": "…", "value": … }` sets the caller's value and returns `{ entry }` |
| `DELETE` | `/api/artifacts/:id/entries?key=…` | Removes the caller's value; `204` whether or not there was one |

Every route needs a session, and the author comes from it.

An artifact with a public link also takes entries from guests: people who
opened the link and gave a name. The routes are under `/api/shared/:token`;
see [api.md](api.md#public-links). A guest's entry has the same limits and
schema checks. Its author is `{ id: "guest:…", name, email: null, guest: true }`.
A guest who gives a name again is a new author, so the per-person limits apply
to each name. A per-link limit on new guests and on guest writes, and the
artifact's total size, hold back the rest. Guest writes never notify. A
read-only link shows the entries and takes none.

## MCP

| Tool | Purpose |
| --- | --- |
| `list_artifact_entries` | Every entry with its author, and the current version's schema |
| `set_artifact_entry` | Sets the caller's value for a key |
| `clear_artifact_entry` | Removes the caller's value for a key |

The write tools need the `artifacts:write` scope. Each tool's description
states the contract above, so an agent that has not read this page still has
it. An agent that wants to know what a key means reads the schema's
descriptions from `list_artifact_entries`.
