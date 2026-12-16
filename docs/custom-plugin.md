# A company's own upload plugin

The `portego-upload` plugin and npm package call the product "Portego" in what
Claude and people read: tool titles, skill descriptions, setup messages, and
the default style. A company can build its own copy under its own name, with
its deployment and its style built in, and publish it in its own Claude Code
marketplace and npm scope.

```sh
npx -y portego-upload@<version> generate \
  --name "Acme Share" \
  --slug acme-share \
  --package @acme/share-upload \
  --origin https://share.acme.example \
  --style ./acme-style \
  --out ../acme-share-upload
```

It needs Node 20 or later, and nothing else. Replace `<version>` with the
release you want to ship, which must be later than 0.11.0. The generated tool
has that release's version. It copies the package's own server and writes the
names and the deployment to a `brand.json` next to it, which the server reads
when it starts.

In a checkout of this repository, `bun run generate:upload-tool` takes the same
options. It builds the package from the checkout first.

## Options

| Option | Required | Effect |
| --- | --- | --- |
| `--name` | yes | The product name in tool titles, skills, messages, the plugin settings, and the bundled style. |
| `--slug` | yes | Lowercase letters, digits, and hyphens, other than `portego`. The plugin, its MCP server, and the command are `<slug>-upload`. Finished artifacts are named `<draft>.<slug>.html`. |
| `--package` | no | The npm package name, `<slug>-upload` by default. Messages tell people to run `npx -y <package> auth`. |
| `--origin` | no | The deployment, as an https URL. Nobody has to run `auth <origin>` before signing in. The tool uses it unless `PORTEGO_ORIGIN`, the plugin's setting, or `auth <origin>` or `service-key enroll <origin>` with this tool names another one. A default chosen with `portego-upload` or another company's tool does not change it. |
| `--style` | no | A style directory to use when a person selects none, in place of the Portego style. [docs/artifact-styles.md](artifact-styles.md) defines the format. A style that sets `"extends": "portego"` keeps the Portego templates and CSS and changes what it names. The generator refuses a style the tool cannot load. |
| `--out` | yes | A directory that does not exist yet or is empty. |

## Output

```
acme-share-upload/
  .claude-plugin/marketplace.json     a marketplace with one plugin
  plugins/acme-share-upload/          the plugin: manifest, skills, server
  npm/                                the npm package
  mcp-clients/claude-code.json        with --origin: the client metadata document
```

### The plugin

Push the directory to a git repository and add it as a marketplace:

```
/plugin marketplace add acme/acme-share-upload
/plugin install acme-share-upload@acme-share
```

A company that already runs a marketplace copies `plugins/acme-share-upload/`
into it and adds the entry from `.claude-plugin/marketplace.json` to its own.

### The npm package

The plugin does not need it: it starts the server from its own directory. The
package is for people who run the tool from a terminal or from another MCP
client. Publish it from `npm/`:

```sh
cd npm
npm publish --access public    # or restricted, for a private scope
```

### The client metadata document

The tool registers with the deployment as
`<origin>/mcp-clients/claude-code.json`. With `--origin`, the generator writes
that document. Serve it from the proxy, as
[docs/mcp.md](mcp.md#hosting-a-metadata-document) describes: the Compose
example in [docs/docker.md](docker.md) serves `deploy/docker/mcp-clients/`.

## What keeps the Portego name

These are identifiers, and a renamed build keeps them so that settings,
existing files, and artifacts keep working:

- The environment variables `PORTEGO_ORIGIN`, `PORTEGO_ARTIFACT_STYLE`,
  `PORTEGO_CREDENTIALS`, `PORTEGO_CLIENT_ID`, and `PORTEGO_CALLBACK_PORT`.
- The credentials file `~/.config/portego/credentials.json` and the style
  directories `.portego/artifact-style/` and `~/.config/portego/artifact-style/`.
  Credentials are stored per deployment and default deployments per tool, so a
  renamed tool and `portego-upload` can share the file. A tool built from 0.9.0
  or earlier drops the renamed tools' defaults when it writes the file. A
  renamed tool then uses its `--origin`, or asks for `auth <origin>` when it has
  none.
- The page API an artifact uses: `window.portego` and the `portego:` events.
- The `data-portego-style` and `data-portego-content` markers in drafts, and the
  style id in `"extends": "portego"`.

## Updating

Run `generate` with the new release into a new directory, and replace the
contents of the marketplace repository and the npm package with it. The tool's
version is the `portego-upload` version you ran.

A tool built from 0.9.0 or earlier stored the deployment a person chose with
`auth <origin>` or `service-key enroll <origin>` where every tool reads it. A
renamed tool from a later release does not read it, so a person who chose a
deployment that way runs the command again after the update.
