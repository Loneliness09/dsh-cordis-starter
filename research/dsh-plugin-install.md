# DSH plugin bundles: install, load, and activation — a source-verified report

Scope: how DeepSeek Harness (DSH) installs and loads a plugin bundle, from the shipped
package documentation and compiled code, plus read-only commands run against the live
`desktop` profile.

All file:line references are to the extracted packages under
`O:\DSH\Test\reference\dsh-packages\` unless a Windows path is given.

Runtime version in the running installation: **`@deepseek-ai/dsh` 0.2.0-rc.2**
(`reference\dsh-packages\dsh\package.json`), Node **v24.18.1**
(printed by the Electron-as-Node process; see §E).

**Confidence labels used below:** `[verified-by-execution]` = I ran it and observed the

> **Note added during cleanup (paths only — no finding of this report changed).**
> Four dump files cited below were **byte-identical duplicates** of files kept in the same
> directory, so they were deleted. Substitute as follows:
>
> | Cited path (deleted) | Byte-identical file to read instead |
> |---|---|
> | `dump-config-mimic.yml` | `dump-config-isolated-web.yml` |
> | `dump-default-config-web.yml` | `dump-config-isolated-web.yml` |
> | `dump-default-config-manual-bundle.yml` | `dump-config-manual-bundle.yml` |
> | `dump-config-manual-bundle-no-dep.yml` | `dump-config-manual-bundle.yml` |
>
> The last row is itself one of this report's findings: the "no dependency entry" dump
> came out **identical** to the one whose profile declared the dependency, which is what
> establishes that the `node_modules` junction alone is enough to resolve a bundle.
> `dump-config-desktop-equivalent.yml`, `dump-config-isolated-web.yml`,
> `dump-config-manual-bundle.yml`, `dump-config-desktop.yml` and
> `desktop-equivalent.patch.yml` all still exist.
result; `[verified-by-source]` = read directly from the compiled code/patch files;
`[inferred]` = reasoned from source but not executed; `[ambiguous]` = the source does
not settle it.

---

## A. Bundle manifest and patch

### A1. What makes a directory an installable "bundle"

A package is a bundle **iff its `package.json` declares `dsh.bundle.patch`**. That single
test is the whole gate, in the Plugin Manager:

`dsh-plugin-manager\lib\index.js:226-229`
```js
function bundleManifest(name, dir, anchor) {
	const manifest = readProfileManifest("dsh", resolveBundleDir("dsh", name, anchor, dir));
	return manifest.dsh?.bundle?.patch === void 0 ? void 0 : manifest;
}
```
and again in the profile loader, which additionally reports a bundle with no `dsh.bundle`
as skipped:

`dsh-app-boot\lib\index.js:928-929`
```js
const bundle = bundleManifest.dsh?.bundle;
if (bundle === void 0) throw new Error(`${binName}: profile bundle ${JSON.stringify(packageName)} declares no dsh.bundle in its package.json`);
```

Manifest fields:

| Field | Where read | Meaning |
|---|---|---|
| `name` (string) | `readPluginManifest` / npm semantics | The npm package name. It is the identity used in `dsh.profile.bundles` and the directory name resolvers look for. A bundle cannot be selected without it. |
| `version` (string) | `listBundles`, `evaluatePluginCompatibility` | Optional for a local profile bundle (profiles use `Partial<DshPackageManifest>`, `dsh-package-manifest\README.md:46`); required for `package-name@version` version-exemption records. |
| `description` (string) | `dsh-plugin-manager\lib\index.js:1497` | Raw one-liner shown by the plugin page (`description` field is "the bundle's raw `package.json.description`", README.md:44). |
| **`dsh.bundle.patch`** (string \| string[]) | `bundlePatchFiles`, `dsh-app-boot\lib\index.js:495-499` | **The bundle declaration.** One patch-file path, or an ordered list of them, each relative to the package root. A list is applied *in order* as a single bundle layer. |
| `dsh.client` (object) | `parseDshClient`, `dsh-client-modules\lib\index.js:61-75` | Declares the browser half: `platform` (required string; only `"web"` is honoured), `inject` (string[]), `external` (string[]), `immediately` (boolean). A plain Host-only plugin omits it. |
| `dsh.manifestVersion` | declared only | Manifest format id, currently `1`. |
| `engines.dsh` | declared only | Author-declared DSH range. |
| `peerDependencies` on `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*` | `evaluatePluginCompatibility`, `dsh-app-boot\lib\index.js:286-313` | **This, not `engines.dsh`, is what is enforced.** An incompatible bundle is skipped at load with a diagnostic and refused by the manager. |
| `icon`, `exports["./locale/*.json"]` | `readPluginMeta` | Optional display metadata for the plugin page; not required to install or load. |

Exact declaration shape, `dsh-web-app\package.json:32-42`:
```json
"dsh": {
  "bundle": {
    "patch": [
      "./cordis.patch.yml",
      "./presets/standard.patch.yml",
      "./presets/ptc.patch.yml",
      "./presets/minimal.patch.yml",
      "./presets/cordis.patch.yml"
    ]
  }
}
```
`bundlePatchPaths` turns those into absolute paths, `dsh-app-boot\lib\index.js:507-509`:
```js
function bundlePatchPaths(packageDir, bundle) {
	return bundlePatchFiles(bundle).map((file) => join(packageDir, file));
}
```

`dsh.client` is read only when the manifest **also exports a `./client` bundle** —
`dsh-client-modules\lib\index.js:718-719`:
```js
const clientRel = clientExportOf(packageName, pkg.exports);
if (clientRel === void 0) throw new Error(`client-modules: ${packageName} declares dsh.client but exports no "./client" bundle`);
```
So `dsh.client` selects a *prebuilt* browser artifact at `exports["./client"]`; it is not
something a source tree gets by declaring it. `[verified-by-source]`

Authoritative authoring doc for a minimal Host-only bundle:
`dsh-agent-preset\skills\cordis-plugin-development\references\host-plugin.md:5-27`.

### A2. The exact YAML patch dialect

A patch file is **a top-level YAML array of mappings**. Parsing, anchoring and validation:
`parsePatchList`, `dsh-app-boot\lib\index.js:3559-3571`:
```js
parsed = yaml.load(content, { schema: userPatchesSchema });      // = entryListSchema
if (!Array.isArray(parsed)) throw new Error(`${binName}: ${label} ${file} must be a top-level YAML array of loader patch entries`);
parsed.forEach((entry, index) => {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) throw new Error(...);
});
return anchorInsertedPluginNames(parsed, file);
```
`userPatchesSchema = entryListSchema` (`:3460`), i.e. `yaml.JSON_SCHEMA` extended with the
`!!js` tag (`cordis-plugin-include\lib\index.js:15-28`).

**Application semantics** live in exactly one function — `applyEntryPatches`,
`cordis-plugin-include\lib\index.js:56-105` (byte-identical copy at
`dsh-app-boot\lib\index.js:61-110`). `dsh-app-boot` exports `composeEntries`
(`:989-994`) which calls *that same function* over `[]`, which is why
`--dump-config` cannot drift from what boots:

```js
for (const patch of patches) {
    const { id, insert, name, ...overrides } = patch;
    if (insert) {
        if (id) {
            const target = entryMap.get(id);
            if (!target) { warn("patch insert: entry %C not found", id); continue; }
            if (!target.group) { warn("patch insert: entry %C is not a group", id); continue; }
            if (!Array.isArray(target.config)) target.config = [];
            target.config.push(...insert);
        } else data.push(...insert);
        buildMap(insert);
        continue;
    }
    if (!id) { warn("patch: id is required for non-insert patches"); continue; }
    const target = entryMap.get(id);
    if (!target) { warn("patch: entry %C not found", id); continue; }
    if (name && name !== target.name) { warn("patch: name mismatch for %C (expected %C, got %C), skipping", id, target.name, name); continue; }
    for (const [key, value] of Object.entries(overrides)) {
        if (key === "id") continue;
        target[key] = value;
    }
}
```

Entry keys, exhaustively:

| Key | Behaviour |
|---|---|
| `insert: [rows]` | Appends rows. With **no** `id`: rows are appended to the top-level list. With an `id` naming an existing **group** row: rows are appended into that group's `config` array. Rows inserted by an earlier patch in the same list are indexed immediately, so a later patch may target them (`:47-49` comment). `insert: []` is **falsy**, so it is treated as a non-insert patch and warns `id is required`. |
| `id` | Target row id, matched against the id index built from the base list and recursively from every `group: true` row's `config` (`:60-71`). Also forces a group insert target. |
| `name` | Two different meanings: on an insert row it is the plugin specifier; on a non-insert patch it is a **truthy assertion** compared against the target's current `name` — it never renames. A mismatch warns and skips the whole patch. |
| `config` | On a non-insert patch it **replaces the target's `config` wholesale**. Never deep-merged. |
| `disabled` | Applied as a plain field. Boolean, `null`, or a `!!js` expression (see below). A `group: true` row cannot be disabled: `Entry.disabled` returns `false` for groups (`cordis-plugin-loader\lib\index.js:334-335`). |
| `group` | `true` marks the row as a native group whose `config` is a nested entry list. `true` also exempts the row from `disabled` and forces activation. |
| `isolate` | Plain field replacement. A mapping of service name → `true`/label, installed as the row's isolation realm (`cordis-plugin-loader\lib\index.js:506-576`). Replacing it replaces the whole map. |
| `inject` | Plain field replacement: the row's declared service dependencies. |
| `intercept` | Plain field replacement: per-service config merged for plugins started below the row. |
| any other key | **Also applied**, because only `id`/`insert`/`name` are special-cased. There is no allowlist. Undocumented keys reach the Loader row options unchanged. |

Errors vs. warnings: a patch file that is not a top-level array, is not
mappings-only, or cannot be parsed is **fatal** (`parsePatchList` above). A single patch
that matches nothing, or whose `name` assertion fails, is a **per-entry warning and is
skipped** — deliberately, so one overlay can be shared across surfaces
(`dsh-app-boot\lib\index.js:3549-3552`). The warning text is
`dsh: [<layer label>] <message>` (`renderConfigDump`/`warn` wiring at `:3639`).

An empty or comment-only patch file is **fatal**, because `yaml.load` returns
`undefined`, which is not an array. To neutralise a layer, write `[]`
(`dsh-app-boot\README.zh.md:61`). Note `initProfile` writes
`PROFILE_PATCH_TEMPLATE` which ends in `[]` for exactly this reason
(`dsh-app-boot\lib\index.js:558-562`) — the live desktop file's trailing `[]`-ness is
only because the template supplies it.

**`!!js` expressions.** The tag is `tag:yaml.org,2002:js` on a yaml `scalar`
(`cordis-plugin-include\lib\index.js:15-21`):
```js
const JsExpr = new yaml.Type("tag:yaml.org,2002:js", {
	kind: "scalar",
	resolve: (data) => typeof data === "string",
	construct: (data) => ({ __jsExpr: data }),
	...
});
```
They are **not** evaluated while composing or dumping (that is why `--dump-config`
prints them verbatim, `dsh-app-boot\lib\index.js:3572-3580`). They are evaluated by the
Loader, `cordis-plugin-loader\lib\index.js:232-248`:
```js
const evaluate = new Function("ctx", "expr", `
  with (ctx) {
    return eval(expr)
  }
`);
function interpolate(ctx, value) {
	if (isJsExpr(value)) return evaluate(ctx, value.__jsExpr);
	...
}
```
* `interpolate` is wired as a global `internal/config` waterfall
  (`cordis-plugin-loader\lib\index.js:604-609`), so a `!!js` value anywhere in a row's
  **config** is replaced with its evaluated result when that plugin's config is built —
  i.e. **after** the row's declared `inject` services are active.
  `dsh-agent-preset\skills\cordis-composition-reference\SKILL.md:22` states the same:
  "Inside `config` they are evaluated after the row's declared injections activate,
  against that plugin's context".
* `disabled: !!js ...` is evaluated at every mount decision,
  `cordis-plugin-loader\lib\index.js:343-352`:
  ```js
  disabledOf(options) {
      return isJsExpr(options.disabled) ? Boolean(this.evaluate(options.disabled.__jsExpr)) : Boolean(options.disabled);
  }
  ```
* Other row metadata stays literal (`SKILL.md:22`), with `disabled` the documented exception.

**Scope and globals of a `!!js` expression.** Because the body is
`with (ctx) { return eval(expr) }`:
* An unqualified identifier is first looked up as a property of **`ctx`** — the entry's
  own Cordis context (a Proxy). The Proxy's `has` trap returns true for any declared
  service or accessor (`cordis\src\reflect.ts:199-205`), and its `get` trap returns
  properties that exist on the target (which includes the mixed-in accessors `ctx.get`,
  `ctx.on`, `ctx.plugin`, ...) and otherwise resolves declared services
  (`cordis\src\reflect.ts:135-171`).
* A property of `ctx` shadows the global. So `!!js process.platform === 'win32'`
  resolves **`process` via `ctx`** if a service named `process` is declared (it is not)
  and otherwise falls through to the real Node global.
* `ctx.baseUrl` is the row's module-resolution base: `Include` sets
  `this.ctx.baseUrl = new URL(".", pathToFileURL(this.filename)).href`
  (`cordis-plugin-include\lib\index.js:128`), i.e. the **directory of the patch file
  that inserted the row**. `cordis.patch.yml` in the cordis preset uses this literally:
  `... createRequire(baseUrl).resolve('@deepseek-ai/dsh-agent-preset/package.json') ...`
  (`dsh-web-app\presets\cordis.patch.yml:147`).
* `dshHomePath` is a **launcher-provided service**, not a global. `boot()` installs it:
  `dsh-app-boot\lib\index.js:4070-4071`:
  ```js
  ctx.baseUrl = pathToFileURL(dirname(absoluteConfigPath)).href + "/";
  ctx.provide("dshHomePath", dshHomePath);
  ```
  That is why `root: !!js dshHomePath('sessions')` (`dsh-base\cordis.patch.yml:133`)
  resolves. `ctx.get('profileContext')`, `ctx.webStartup`, `process.env.*` and Node
  globals are likewise available. There is **no sandbox**: a `!!js` expression is
  ordinary JavaScript evaluated with the full `ctx` and `process` reachable.
* `[ambiguous]`/documented gap: how a bare identifier such as `dshHomePath` reaches the
  expression is not obvious from the `with` block alone — a `with` statement resolves
  identifiers through the object's `has` trap (`cordis\src\reflect.ts:199-205`), not its
  prototype chain. What is certain and verified in source is that the launcher provides it
  as a service (`ctx.provide("dshHomePath", dshHomePath)`, `dsh-app-boot\lib\index.js:4071`)
  and that the shipped patches rely on it. A name that is neither a declared context
  property nor a global throws `ReferenceError`, which the failure table treats as
  "config `!!js` evaluation threw"
  (`dsh-app-boot\README.zh.md:99-100`) — warn-and-continue for optional rows, fatal at
  startup for required rows, and it does **not** treat the row as disabled.

**Composition order** (highest wins): bundle layers in `dsh.profile.bundles` order →
`<profile>/cordis.patch.yml` → `$DSH_HOME/cordis.patch.yml` → `--patch` overlays in argv
order → the telemetry switch patch (`dsh-app-boot\lib\index.js:1023-1034`, README.zh.md:61).

### A3. How a bundle's patch is applied, and whether names must match

Loading (`loadProfileDirectory`, `dsh-app-boot\lib\index.js:920-956`):
1. read `dsh.profile.bundles` from `<profile>/package.json` (`:921`);
2. for each name: `resolveBundleDir` → read its manifest → require `dsh.bundle` →
   `evaluatePluginCompatibility` (skip + record in `skippedBundles` on failure, `:940-945`) →
   `bundlePatchPaths` → `loadOverlayPatches` for each file, **flattened in order** into
   that layer's `patches` (`:932-933`);
3. read `<profile>/cordis.patch.yml` as the user layer (`:946-947`);
4. all layers are then flattened and applied as **one** patch list over the empty profile
   root (`readProfilePatches` at `:1023-1034` → `prepareProfilePatches`/`mountRootInclude`
   → `applyEntryPatches`, `:2152`, `:3704-3713`). Because it is one flattened list,
   ids inserted by an earlier layer are patchable by a later layer.
5. `prepareProfilePatches` (`:2150-2154`) runs the compatibility preflight over the
   composed rows and collapses them back into `[{ insert: rows }]`.

**The bundle package name and the row `name`s are independent.** A bundle's own manifest
name only has to be *resolvable*; its rows may name any package whatsoever. Proof in the
shipped tree: `@deepseek-ai/dsh-base`'s patch inserts rows named
`@deepseek-ai/cordis-plugin-timer`, `@deepseek-ai/dsh-hmr`, `@deepseek-ai/dsh-llm`, ...
(`dsh-base\cordis.patch.yml:15-30`) — none of them is the bundle itself. Likewise
`@deepseek-ai/dsh-web-app` inserts `preset-standard`, `agent-preset-registry` etc.
Conversely my throwaway bundle `@local/dsh-hello-bundle` inserted a row naming itself;
the resolver only ever asked whether `@local/dsh-hello-bundle` resolves as a package.
`[verified-by-execution]`

A bundle name must be resolvable by `resolveBundleDir` (`dsh-app-boot\lib\index.js:901-907`),
whose search order is the **installation anchor first, profile second**:
```js
function resolveBundleDir(binName, packageName, installAnchor, profileDir) {
	for (const anchor of [installAnchor, join(profileDir, "package.json")]) {
		const dir = packageDirFromAnchor(anchor, packageName);
		if (dir !== void 0) return dir;
	}
	throw new Error(`${binName}: cannot resolve profile bundle ...`);
}
```
`packageDirFromAnchor` probes Node's own `createRequire(anchor).resolve.paths(name)`
(`:875-888`), which for the live profile is
`[verified-by-execution]` (printed with `createRequire(...).resolve.paths()`):
```
C:\Users\<user>\.dsh\profiles\desktop\node_modules
C:\Users\<user>\.dsh\profiles\node_modules
C:\Users\<user>\.dsh\node_modules
C:\Users\<user>\node_modules
...
```
and for the install anchor:
```
...\resources\app.asar\dsh\node_modules          <-- where dsh-base / dsh-web-app live
...\resources\app.asar\node_modules
...\resources\node_modules
...
```
So a profile-local bundle can be made resolvable by putting it at
`<profileDir>\node_modules\<name>` **or** at `<DSH_HOME>\profiles\node_modules\<name>`
**or** at `<DSH_HOME>\node_modules\<name>` — no `pnpm install` needed. I verified the
first two by junction and composition. `[verified-by-execution]`

---

## B. `install_bundle`, step by step

### B4. Trace of `install_bundle`

Entry point `PluginManager.installBundle(spec, options)`,
`dsh-plugin-manager\lib\index.js:1691-1813`. Everything runs inside
`this.change(...)` (`:2035-2057`), which takes an exclusive lock on
`<profile>/package.json` via `withFileLock` (`:2036`, `lockWaitMs` default 120000 ms) and
snapshots `package.json`, `cordis.patch.yml`, `pnpm-workspace.yaml`, `compatibility.json`
for the `changed` flag (`:2058-2072`).

In order:

1. **Spec guard.** Reject an empty spec or one starting with `-`
   → `ManagementFailure("invalid-spec")` (`:1708`). Abort check (`:1709`).
2. **Approved builds first.** If `options.approvedBuilds` is present, call
   `approveBuilds(this.profile.dir, names)` **before pnpm runs** (`:1710-1713`).
   `approveBuilds` (`:949-955`) reads `pnpm-workspace.yaml`, requires every name to be
   currently pending (else `ManagementFailure("stale-approval")`), refuses YAML anchors
   or aliases in `allowBuilds` (`:929-931`), sets `allowBuilds.<name> = true` and
   writes the file atomically with mode 0600. It runs **no** scripts.
3. **Snapshot for rollback.** `readRestoredFiles()` (`:1714`, `:1966-1973`) reads
   `package.json` and `pnpm-lock.yaml` (`RESTORED_FILES`, `:1096`) — absent files are
   recorded as `undefined`. `before` = the manifest's `dependencies` map (`:1715`).
4. **GitHub connectivity pre-check.** If the spec parses as a git spec on `*.github.com`,
   `checkGithubConnection` runs `git -c credential.helper= ls-remote -- <repo> HEAD`
   with prompts disabled and the profile's Git/proxy config as cwd, bounded by
   `githubConnectionTimeoutMs` (default 5000 ms) (`:1719-1737`, `:968-1005`). Only a
   `network`/`timeout` result stops the install, with `failedAt: "spec-host"`.
5. **Registry plan.** `registryPlan(options.registry, await this.registries())`
   (`:1738`) — configured `registry` (or pnpm's own), then `fallbackRegistries`
   (default `['https://registry.npmmirror.com/']`). A registry outside the configured set
   is asked alone (`:50`, `:827-848`).
6. **pnpm add, per registry attempt.** `runPnpm(["add", spec, ...registryArguments(registry)], signal, requestId)`
   (`:1749-1753`). Between attempts the two snapshotted files are restored (`:1741`).
   Failure attribution decides whether the next registry is tried (`:1756-1764`).
7. **Failure path.** On a non-zero/timed-out run: read pending build names from
   `pnpm-workspace.yaml` into `result.pendingBuilds` (`:1770-1777`), then throw — the
   outer `catch` calls `restoreFiles(files)` (`:1790-1793`), i.e. **`package.json` and
   `pnpm-lock.yaml` are restored to their pre-pnpm bytes** (or deleted if they did not
   exist) (`:1974-1978`). Downloaded files under `node_modules` and the pnpm store are
   deliberately left behind (README.md:144).
8. **Which package was added?** Diff `dependencies` before/after; if the diff is empty,
   fall back to the spec's exact name (`:1778-1782`). More than one, or none, is
   `ManagementFailure("ambiguous-install")`.
9. **Bundle validation.** `resolveBundleDir` → `bundleManifest`; a package with no
   `dsh.bundle.patch` → `ManagementFailure("not-bundle")` and the whole install is
   rolled back (`:1784-1786`). Then `evaluatePluginCompatibility` against
   `compatibility.json` → `incompatible-version` (`:1787-1788`). Then every declared
   patch file is **parsed** (`loadOverlayPatches`) so a malformed patch fails before
   anything is selected (`:1789`).
10. **Phase change + announce.** `control.phase = "applying"`, emit
    `plugin-manager/install-state { phase: "applying" }` (`:1794-1795`); from now on
    `cancelInstall` answers `too-late` (`:1830`).
11. **Select the bundle.** `selectBundle(name, true)` (`:1800` → `:1979-2005`): read
    `<profile>/package.json`, append the name to `dsh.profile.bundles`, and write the
    manifest with `saveManifest` — `JSON.stringify(manifest, undefined, 2) + "\n"`,
    atomic, mode 0600 (`:234-236`). This is the **only file the bundle selection edit
    touches**; no other field is changed and the JSON is re-serialised whole (so key
    order and formatting of unrelated fields follow `JSON.stringify`). It also runs the
    compatibility check and `this.bundleRows(name)` (which re-parses the patches) and
    `this.protectsManager(name)` so a bundle that carries the manager itself is marked
    non-removable.
12. **Activation outcome.** (`:1801-1803`)
    ```js
    if (Object.hasOwn(before, name)) return "restart-required";
    if (options?.enabled !== false) result.warnings = await this.reload();
    ```
    i.e. if the package name was **already a dependency before this call** (a version
    change or a re-install of an existing bundle), the result is `restart-required` and
    no reload is attempted. Otherwise `reload()` runs the composition in the HMR queue.
13. **Result envelope.** `stage: "install"`, `target: spec`, `enabled`,
    `changed` (disk-diff of the four files), `application`, `registries` (every registry
    asked), `packageResult` (exit code/output/**`logPath`**/`truncated`/`timedOut`/`kind`),
    `bundle` (the added package name), `pendingBuilds`, `approvedBuilds`, `error`.
    `plugin-manager/install-log` chunks are emitted for every stdout/stderr chunk and at
    exit (`:1919-1941`). `waitForInstall(requestId)` and `cancelInstall(requestId)`
    (`:1819-1839`) are the only in-flight handles.

**Nothing else is written by `install_bundle`.** It does not write
`cordis.patch.yml` (that is `setPluginEnabled`), does not write `cordis.yml`
(the launcher rewrites it empty on every `prepareProfile`: `dsh\lib\profile-boot-BZ2ZjNWi.js:189`),
and does not touch `compatibility.json`.

Diagnostic logs the manager writes: `<profile>/.plugin-manager/logs/operation-<mkdtemp>/pnpm.log`
(`:441-447`) and, for the GitHub pre-check, `.plugin-manager/logs/github-connection-<mkdtemp>/git.log`
(`:973-978`). A live run record is kept at `<profile>/.plugin-manager/run.json`
(`runRecordPath`, `:357-359`) and deleted in a `finally` (`:674`).

### B5. Does it run pnpm? With what arguments, where?

**Yes.** `runPnpm` (`:1903-1964`) → shared `runProfilePnpm`
(`:438-685`, exported and shared with `dsh plugin`).

* Command: `execa(options.command ?? "pnpm", [...options.args ?? [], ...args], { cwd: dir, ... })`
  (`:517-528`). `cwd` is **the profile directory** (`:439`: `context.dir`), never the
  invocation directory, so pnpm's `.npmrc`/workspace settings in the profile apply.
  For the running manager, `options.command` comes from
  `this.profile.packageManager ?? { command: this.pnpmCommand }` (`:1913`), i.e. the
  application-supplied package manager when present, else config `pnpmCommand`
  (default `"pnpm"`, `:1354`), resolved through `PATH`.
* Arguments for an install: `["add", <spec>, "--registry=<url>"]` (`:1749-1753`,
  `registryArguments` at `:718-730`).
* Environment (`execution: "service"`): `scrubbedParentEnv()` plus configured `env`
  (`:476-479`) — **not** the full parent environment. The `dsh plugin` CLI path uses the
  full `process.env` and inherits the terminal (`execution: "cli"`).
* Output is captured and streamed into `plugin-manager/install-log`; the full text is the
  log file above; only the last `outputBytes` (default 16384) bytes are returned.
* A run that captures no output for `idleTimeoutMs` (default 600000 ms) is killed
  (whole process tree on POSIX; `killDescendants` on the service path) and reported
  `timedOut: true`, classified `timeout`.
* Extra pre-pnpm behaviour: `namedSpecs` → `namedSpecManifest` resolves the exact version
  and declared peers of each named spec and rejects incompatible DSH peers **before pnpm
  runs** (`:500-514`) with the diagnostic
  `dsh: installation rejected: ... dsh: nothing was installed.`
* **Build scripts / `approvedBuilds`:** pnpm 11 writes undecided dependency scripts into
  `allowBuilds` in `pnpm-workspace.yaml` with the literal value
  `set this to true or false`; `readPolicy` treats exactly those entries as
  `pending` (`:927-935`). `install_bundle` never guesses: a failed run reports them in
  `result.pendingBuilds`, and only an explicit `approvedBuilds` list (or the Web
  page's **Allow these scripts and retry**) flips them to `true`. Approval persists per
  package name in that file and survives a later installation failure (README.md:58).
  `allowBuilds` containing YAML anchors or aliases is refused outright (`:929-931`).
  There is also a `dsh plugin` hint printed on git-hosted install failure
  (`dsh\lib\plugin-BGnVfe_D.js:97`).

### B6. Exact `application` values and what decides them

`application` is initialised per operation in `change()` (`:2035-2056`):
```js
const result = {
    ...request,
    changed: false,
    application: this.ownerContext.get("hmr") !== void 0 ? "applied" : "restart-required"
};
try {
    result.application = await operation(result) ?? result.application;
} catch (error) {
    if (error instanceof InstallCancelledError) result.application = "cancelled";
    else { result.application = "failed"; result.error = managementError(error); }
}
```

| Value | When |
|---|---|
| `applied` | Default when `ctx.hmr` exists (HMR mounted and enabled in the composition) **and** the operation did not override it. For `install_bundle`, an `apply`-phase `reload()` also emits `app-boot/config-reload` on success (`reconcileProfilePatches`, `dsh-app-boot\lib\index.js:3494`). |
| `restart-required` | Default when `ctx.hmr` is absent, **or** returned explicitly by `install_bundle` when the bundle name was already in `dependencies` before the call (`:1801`), **or** by `setPluginEnabled`/`setBundleEnabled`/`setVersionExemption` on a startup-only profile. |
| `cancelled` | `cancelInstall(requestId)` aborted the run and `InstallCancelledError` propagated (set to `"cancelled"` in the catch and in `installBundle`'s own flow). |
| `failed` | Any other error, with `result.error` carrying `managementError(error)`. |

`overridden` is **not** an `application` value: `setPluginEnabled` returns it as the
operation's return value when, after the reload, `listPlugins` still reports the
pre-change `enabled` while HMR is present (`:1658`) — i.e. a higher-priority layer wins.
`[verified-by-source]`

**`warnings` contents.** For `install_bundle`, `warnings` is exactly the return of
`this.reload()` (`:1802`) = `reconcileProfilePatches(..., requiredIds)` returning
`failures.map(inactiveDiagnostic)` (`dsh-app-boot\lib\index.js:3495`): the diagnostics
of every currently **inactive** entry after the reload — i.e. rows that are disabled,
pending on a missing service, or failed to import. The reload fails the whole operation
only for newly introduced failures or for ids listed in `requiredIds`
(`:3491-3492`); pre-existing unrelated failures come back as warnings
(README.md:94). A `!!js` evaluation error inside a row's config is warn-and-continue for
an optional row (`dsh-app-boot\README.zh.md:99-100`) and surfaces here.

### B7. Minimum manual equivalent for one local, dependency-free, Host-only bundle

I built and composed exactly this bundle during the investigation
(`[verified-by-execution]`, output in `O:\DSH\Test\research\dump-config-manual-bundle-no-dep.yml`).
Nothing below requires pnpm, a lockfile, `node_modules` inside the bundle, or a build step.

Say the bundle directory is `X:\my-bundles\my-plugin` and you want it selected in the
**live `desktop` profile** (`C:\Users\<user>\.dsh\profiles\desktop`).

**Step 1 — the bundle itself (anywhere on disk, no dependencies).**

`X:\my-bundles\my-plugin\package.json`
```json
{
  "name": "@local/my-plugin",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "exports": { ".": "./index.js" },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

`X:\my-bundles\my-plugin\cordis.patch.yml`
```yaml
- insert:
    - id: my-plugin
      name: '@local/my-plugin'
      config: {}
```
(Exact shape from `host-plugin.md:9-27`.)

`X:\my-bundles\my-plugin\index.js`
```js
export function apply(ctx, config) {
  ctx.logger.info('@local/my-plugin active')
}
```
(`apply` form from `host-plugin.md:51`.) No `dependencies`, no `peerDependencies`, no
`dsh.client`.

**Step 2 — make the name resolvable.** Create a directory junction (or copy, or
symlink) at exactly the package name under the profile's own `node_modules`:

```
mkdir "C:\Users\<user>\.dsh\profiles\desktop\node_modules\@local"
cmd /c mklink /J "C:\Users\<user>\.dsh\profiles\desktop\node_modules\@local\my-plugin" "X:\my-bundles\my-plugin"
```
Either `<profileDir>\node_modules\<name>` or `<DSH_HOME>\profiles\node_modules\<name>`
works; both were verified by composing a real profile. `[verified-by-execution]`

**Step 3 — edit the profile manifest** `C:\Users\<user>\.dsh\profiles\desktop\package.json`
so that `dsh.profile.bundles` contains the name. Today it is:
```json
{
  "name": "dsh-profile-desktop",
  "private": true,
  "dependencies": {},
  "dsh": { "profile": { "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"] } }
}
```
and it must become:
```json
{
  "name": "dsh-profile-desktop",
  "private": true,
  "dependencies": {
    "@local/my-plugin": "file:X:/my-bundles/my-plugin"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "@local/my-plugin"
      ]
    }
  }
}
```
This is **exactly** the pair of edits `install_bundle` makes: a dependency entry (via
pnpm, `:1749`) and an appended `dsh.profile.bundles` entry (`selectBundle` → `saveManifest`,
`:1994-2003`). Append at the **end**: a later layer wins every id it addresses, so
appending changes precedence relative to bundles after it — which is why the manager
appends rather than prepends (README.md:40).

`[verified-by-execution]` note: with the junction in place, **`dependencies` is not
required for the bundle to be found and loaded** — I composed a profile whose
`dependencies` was `{}` while `dsh.profile.bundles` listed the bundle, and its row
appeared. Adding the dependency is still the correct thing to do (it is the manifest's
record of what is installed, and the only way `install_bundle`/`pnpm` can later update,
audit or remove it). Treat the `dependencies` entry as required-by-convention and
required-by-`install_bundle`, not required-by-the-resolver.

**Step 4 — nothing else.** You do **not** edit `cordis.yml` (the launcher rewrites it to
`[]` on every load), `pnpm-workspace.yaml`, or `cordis.patch.yml`.

**Step 5 — verify without touching the live process.** A restart would end this session
(§C9), and `--profile desktop` is rejected by name no matter which home you point at
(§C9/§"Commands"), so verify on a **copy under a different profile name**:
```
$env:DSH_HOME='O:\DSH\Test\research\home'          # isolated home, not ~/.dsh
copy the four desktop profile files into $env:DSH_HOME\profiles\desktop,
   then RENAME that directory to something else, e.g. ...\profiles\deskcheck
   (the name "desktop" is rejected by the launcher; the bundle list is unaffected)
junction <that copy>\node_modules\@local\my-plugin -> X:\my-bundles\my-plugin
& 'C:\Users\<user>\AppData\Local\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd' `
    --profile deskcheck --dump-config
```
then grep for `- id: my-plugin`. This is exactly the path I exercised (with the name
`mimic`), and it is how
`O:\DSH\Test\research\dump-config-manual-bundle-no-dep.yml` was produced: the bundle's row
appears, and the resolution succeeded with `dependencies` empty.
`[verified-by-execution]`

**Caveat.** Step 2's junction/copy is the one step with no in-product equivalent for a
`file:` dependency that pnpm has not installed. In a `link:`/`file:` world pnpm would
create that link; doing it by hand is what makes this procedure dependency-free. Use a
**junction** rather than a symlink if the sandbox or the shell refuses symlink creation.

---

## C. Activation

### C8. Does a freshly installed bundle take effect without restarting DSH?

**Yes — when the running composition has the `hmr` service mounted and enabled, and the
bundle is genuinely new to the profile.** Conditions, exactly:

1. **`ctx.hmr` must exist.** `PluginManager.change` reads it to pick the default
   `application` (`dsh-plugin-manager\lib\index.js:2042`) and `configure` serialises
   writes in the HMR queue (`:2023-2030`); `reload()` returns `[]` immediately when it is
   absent (`:2031-2034`). In the shipped tree `hmr` is inserted by base (`dsh-base\cordis.patch.yml:28-31`):
   ```yaml
   - id: hmr
     name: '@deepseek-ai/dsh-hmr'
     disabled: !!js "!ctx.get('profileContext')"
   ```
   so a profile launched by any `dsh` launcher gets it, and headless/SDK/ACP bundles
   disable it (they must be re-enabled by a patch). `[verified-by-source]`
2. **`profileContext` and `appReady` must exist.** `Hmr[Service.init]`
   (`dsh-hmr\lib\index.js:339-377`) installs the profile watchers only when
   `profileContext` is present, and throws
   `"Profile HMR requires application readiness"` if `appReady` is missing (`:342`).
   The `dsh` launcher provides both (`dsh\lib\profile-boot-BZ2ZjNWi.js:273, 279`) and
   commits readiness only after the Loader tree and host setup succeed (`:283`).
3. **The bundle must be new.** `installBundle` returns `restart-required` *without*
   reloading when the package name already existed in `dependencies` before the call
   (`:1801`) — replacing an installed package needs a fresh JS module generation
   (README.md:130). A brand-new name stays `applied`.
4. **Enablement must not be explicitly declined.** `enabled: false` selects the bundle
   but skips the reload (`:1800-1803`).

The mechanism, in `dsh-hmr`:
* `Hmr.watchConfig` registers the profile manifest plus `<profile>/cordis.patch.yml` and
  `$DSH_HOME/cordis.patch.yml`, including missing parents, with a 2 s
  `awaitWriteFinish` stability window (`dsh-hmr\lib\index.js:298-312`, `:51-56`;
  README.zh.md:47).
* The manifest watcher only reacts when the **ordered bundle list actually changed**,
  `dsh-hmr\lib\index.js:357-376`:
  ```js
  const refresh = async (manifestOnly) => {
      const bundles = JSON.stringify(readProfileManifest("dsh", profile.dir).dsh?.profile?.bundles ?? []);
      if (manifestOnly && bundles === lastBundles) return;
      ...
      const patches = readProfilePatches("dsh", profile);
      const warnings = await reconcileProfilePatches(this.ownerContext.root, patches, "dsh");
  ```
  So a dependency-only manifest change does **not** reload (README.md:92).
* `reconcileProfilePatches` (`dsh-app-boot\lib\index.js:3468-3496`) re-derives the whole
  prepared patch list, updates the **original root Include's** `config.patches`, awaits
  the previously mounted fibers and the Loader, and throws only for newly introduced
  inactive entries.
* Because the bundle row is inserted into the *existing* root include (not a new include),
  the new plugin mounts in the running process. `[verified-by-source]`
* Independently, `installBundle` does not rely on the file watcher: it calls
  `this.reload()` explicitly inside the HMR serialisation queue (`:1802`, `:2031-2034`;
  README.md:14 "Direct operations started through the Plugin Manager apply without
  waiting for a file event", README.zh.md:47).
* Known limits that remain: module *source* replacement of an already-loaded package
  still needs a restart (README.md:89, 130), and a **browser** (Client) half has its own
  reload channel (`dsh-client-hmr`) — "Do not infer updated browser code from an unchanged
  slot id" (`host-plugin.md:60`).

For the live `desktop` profile: it is launched by the Electron app with a
`profileContext`, and the `cordis.yml`/`package.json` pair you inspected is a normal
`dsh-web-app` composition, so HMR is the default state. I could not confirm it from the
running process directly (see §C10/§E for why), so treat "HMR is enabled on desktop" as
`[inferred]` from the shipped base patch plus `application: applied` semantics, not as
`[verified-by-execution]`.

### C9. If a restart IS required: how to relaunch `desktop`

**Read this first.** The operator is currently talking to this DSH instance through its
Web GUI at `http://127.0.0.1:19387`. That GUI **is** the `desktop` profile, hosted by the
Electron application (`DeepSeek Harness.exe`). Restarting the profile therefore
**terminates this conversation's transport and the process running this session**. Do not
do it as part of an install; schedule it with the user.

Facts that constrain the options:

* `dsh --profile desktop ...` is **rejected before anything else happens**, by name, in
  the launcher: `dsh\lib\bin.js:35-37`
  ```js
  function rejectElectronProfile(program, profile) {
      if (profile.toLowerCase() === "desktop") program.error("error: profile \"desktop\" is managed exclusively by the Electron application");
  }
  ```
  This applies to `--dump-config` too (`:112` guards the action for every launcher flag).
  `[verified-by-execution]` — see §"Commands".
* `dsh plugin --profile desktop ...` is allowed *only* through the Desktop-host CLI entry,
  which passes `manageDesktopProfile: true` (`:119`, `dsh\lib\bin.js:98, 209`). And even
  then it **refuses while the app is running**, because it must take the profile's
  `package.json` write lock (`dsh\lib\plugin-BGnVfe_D.js:90-93`). I reproduced this: the
  live DSH process holds that lock and the CLI dies with
  `EPERM ... open 'C:\Users\<user>\.dsh\profiles\desktop\package.json.lock'`.
  `[verified-by-execution]`
* Therefore: **any** `dsh plugin --profile desktop ...` command requires the user to
  **fully quit DeepSeek Harness first** (not just close the window — the app has a tray
  and a `background-close-confirmed` marker; quit it from the tray/File menu). The
  in-product text says the same: *"Open DeepSeek Harness Desktop once to initialize its
  profile, then fully quit it before running dsh plugin --profile desktop."*
  (`dsh\lib\plugin-BGnVfe_D.js:11`).

The correct way to relaunch the `desktop` profile is therefore **not a shell command**:
the user restarts the **DeepSeek Harness desktop application**, which owns and boots that
profile. There is no supported CLI boot of `desktop`
`[verified-by-execution]`.
If a *reload without restart* is what you need, use the Plugin Manager's own operations
(§C8) — they reload the live tree through HMR.

### C10. Verifying an installed plugin is live from a shell, without `plugin_manager`

What exists, ranked by usefulness, with the honest limits:

1. **`dsh --profile <name> --dump-config`** — composes the profile's layers through the
   exact patch algorithm the boot uses (`dsh-app-boot\lib\index.js:989-994`,
   `dsh\lib\dump-config-BEDI-dNY.js:24-28`) and prints a **loadable YAML document** with
   `# == <layer>` comments naming the bundle or patch file that wrote each run of rows
   (`renderConfigDump`, `dsh-app-boot\lib\index.js:3604-3649`). This shows what *will*
   mount, not what is mounted, and it **cannot run against `desktop`** (§C9). It is the
   best pre-flight check for a new bundle's patch.
2. **The Web GUI's own inventory** — the read-only Settings → Plugins tab is
   `@deepseek-ai/dsh-client-ui-settings-plugin-inventory` over
   `@deepseek-ai/dsh-host-plugin-inventory`, which projects the **live** Loader entries
   with `entryId`, `moduleName`, `enabled` and `fiberPhase`
   (`dsh-host-plugin-inventory\lib\index.js:121-140`;
   phases: `null|failed|pending|active|loading|unloading`,
   `lib\typert.remote-client.js:21`). This is the only *live* view available without the
   `plugin_manager` tool, and it needs the GUI, not a shell.
3. **Startup diagnostics on stderr / in `$DSH_HOME\logs`** — a failed entry makes the
   launcher print the grouped failure report and save the full one
   (`dsh\lib\bin.js:158-194`). Grep for the plugin's row id or package name.
4. **Boot warnings** — `reportSkippedBundles` prints
   `dsh: skipping profile bundle "<name>": <reason>` once per start
   (`dsh-app-boot\lib\index.js:515-517`), and a compatibility denial prints
   `dsh: disabling profile plugin <row>: <reason>` (`:2058-2061`). Those two lines are
   the fastest way to see "my bundle did not load" and why. `[verified-by-execution]` —
   I produced exactly this line for an unresolvable bundle.
5. **HMR reload logging** — mounted plugin reloads log `reload plugin at %C`
   (`dsh-hmr\lib\index.js:639`) and failures `failed to reload plugin at %C` /
   `config reload at %C failed` (`:634`, `:72`).
6. **`dsh plugin --profile <name> why <pkg>`** — forwards to `pnpm why` in the profile
   directory (`dsh\lib\bin.js:117-126`, `dsh-plugin-manager\lib\index.js:517`); it proves
   the dependency exists, not that it is mounted. Unavailable for `desktop` while the app
   runs (§C9) — I got
   `Error: EPERM: operation not permitted, open 'C:\Users\<user>\.dsh\profiles\desktop\package.json.lock'`
   instead. `[verified-by-execution]`

`plugin_manager`'s own `list_plugins` returns `patchId`/`readOnlyReason`
(`dsh-plugin-manager\lib\index.js:1431-1450`), which is strictly more than a shell can
see. Without it, `--dump-config` + the stderr skip/deny lines + the GUI inventory is the
complete shell-accessible set.

---

## D. Agent preset tree vs profile tree

### D11. The two trees

**The profile Loader tree** is the one tree mounted by `boot()`
(`dsh-app-boot\lib\index.js:4052-4087`) over the profile's `cordis.yml` root, composed
from bundle layers + user patches (§A2). It contains every *Host-plane* row: services,
LLM, sessions, storage, the API/Remote controllers, the web server, the client deliverable
rows, and — as rows, not as plugins — the agent-preset **declarations**
(`preset-standard`, `preset-ptc`, `preset-minimal`, `preset-cordis`) plus the registry
`agent-preset-registry`. Observed count for the `web`/desktop bundle stack:
**183 top-level rows, 61 of them children of the four preset declarations**
`[verified-by-execution]`, e.g. `dump-config-isolated-web.yml:617-625`:
```yaml
- id: agent-preset-registry
  name: '@deepseek-ai/dsh-agent-preset-registry'
  config:
    default: standard
- id: preset-standard
  name: '@deepseek-ai/dsh-agent-preset'
  config:
    id: standard
    order: 1
    plugins: ...
```

**The per-agent preset tree** is built by `@deepseek-ai/dsh-agent-preset`, one row per
preset, `dsh-agent-preset\lib\index.js:7-27`:
```js
var AgentPreset = class {
	static inject = ["agentPresets"];
	/** Preserve child expressions until their own plugins activate. */
	static [EntryGroup.key] = true;
	static Config = z.object({
		id: z.string().required(),
		name: z.string(),
		description: z.string(),
		order: z.number(),
		plugins: z.array(z.any()).required()
	});
	async *[Service.init]() {
		yield await this.ctx.agentPresets.register(this.config);
	}
};
```
The row is a **native group** (`[EntryGroup.key] = true`), so its `config.plugins` is a
nested entry list that is *not* mounted in the profile tree. `agentPresets.register`
(`dsh-agent-preset-registry\lib\index.js:500-524`) eagerly creates a registry-owned scope
and an in-memory Loader tree for that definition, and Agents bind to a revision of it
(README.md:56-58). One process runs several compositions; existing Agents keep the
revision they started with.

**Where tool plugins mount.** Model-facing tool rows mount **inside each preset's
`config.plugins`**, in the per-agent tree — `tool-fs`, `tool-pwsh`, `tool-bash`,
`tool-web`, `tool-cordis`, `tool-plugin-manager`, `tool-subagent*`, the `planning`,
`compaction` and `delegation` groups, etc.
`dsh-web-app\presets\standard.patch.yml:20-146`,
`dsh-web-app\presets\cordis.patch.yml:23-154`.
The web bundle deliberately disables the Host-plane copies of those same rows and lets the
preset own them — see the comments at `dsh-web-app\cordis.patch.yml:430-481` ("the agent
plane moves behind agent presets", "Web surface disables them here and lets each session
mount a preset instead") and the resulting `disabled: true` overrides at `:552-556`.
A provider row that preset tools need at process scope (for example
`cordis-host-runner`, and `tool-cordis/host` as `cordis-inspect-providers`) stays in the
Host tree (`dump-config-isolated-web.yml:473-476`).

**Which tree a user's own tool plugin must gain a row in.** The preset tree, if the tool
should be model-visible to that agent: a row in the profile tree registers a *Host*
plugin and contributes no model tool to any agent. Concretely:

* A **new tool plugin** goes into the preset's `plugins` list — which means either
  editing a preset declaration's `config.plugins`, or (the supported way) installing a
  bundle whose patch overrides the `preset-<id>` row by id. `agent-preset-registry`
  README.md:48 says exactly this: "A new preset or an override of a shipped one is a
  bundle patch: an `insert` of a `@deepseek-ai/dsh-agent-preset` row, or a patch keyed by
  that row's id, installed into the profile with `plugin_manager`."
* **`cordis.patch.yml` interaction — this is the trap.** `cordis.patch.yml` is a
  **profile-tree** layer. A patch there keyed by a preset's row id can replace that
  declaration's whole `config` (including `plugins`, since `config` is replaced
  wholesale, §A2) — which is how the Web editor persists edits to a preset — but a bare
  `insert` at the top level of `cordis.patch.yml` without an `id` **appends a row to the
  profile tree**, not into a preset. To insert into a preset from `cordis.patch.yml` you
  must use the group form:
  ```yaml
  - id: preset-standard          # must name the existing group row
    insert:
      - id: my-tool
        name: '@local/my-tool'
  ```
  which appends into that preset's `config` (`applyEntryPatches`, insert-with-id branch).
  A `name:` assertion on that patch must match the row's plugin specifier
  (`@deepseek-ai/dsh-agent-preset`) or the patch is skipped with a warning.
* A user **Host-plane** plugin (a service, an HTTP route, a new Host provider) belongs in
  the profile tree — via a bundle layer or `cordis.patch.yml`.
* Preset declarations are read-only in the manager: "The manager cannot ... edit an agent
  preset's composition" (README.md:132), and the plugin page keeps preset rows read-only
  (README.md:31).

### D12. Active default preset, and switching to the creative-mode preset

**Default: `standard`**, from the shipped web bundle:
`dsh-web-app\cordis.patch.yml:561-565`
```yaml
- insert:
    - id: agent-preset-registry
      name: '@deepseek-ai/dsh-agent-preset-registry'
      config:
        default: standard
```
confirmed in the composed tree I dumped (`dump-config-isolated-web.yml:617-620`) and the
live desktop profile's effective composition is the base + web-app stack (§"Commands"),
so `standard` is the default for `desktop` too `[verified-by-source]` +
`[verified-by-execution]` for the composed tree.

The registry resolves the default as `selectedDefault ?? default`
(`dsh-agent-preset-registry\lib\index.js:493-495`):
```js
get defaultId() {
    return this.config.selectedDefault.get() ?? this.config.default;
}
```
`selectedDefault` is a **volatile** config field (`:471-474`), i.e. it is not written to
`cordis.patch.yml`; it is persisted through the settings domain
(`dsh-client-ui-agent-preset\README.md:40`: "default changes write the
`agent-preset-registry` settings namespace").

**The creative-mode preset is `cordis`** (`dsh-web-app\presets\cordis.patch.yml:5-9`,
`id: cordis`, `order: 4`). It is the only shipped preset that mounts
`@deepseek-ai/dsh-tool-cordis` (`:141-142`) and it gates the manager tool on the profile
context (`:152-154`):
```yaml
      - id: tool-plugin-manager
        name: '@deepseek-ai/dsh-plugin-manager/tools'
        disabled: !!js "!ctx.get('profileContext')"
```
`standard` and `ptc` mount `tool-plugin-manager` with `disabled: true`
(`standard.patch.yml:144-146`; the same row is present in `presets\ptc.patch.yml`).
The `cordis` preset is also what `@deepseek-ai/dsh-agent-preset` documents as shipping the
`cordis-plugin-development`, `cordis-composition-reference`, `editing-cordis-compositions`
and `agent-experience` skills via `skill-filesystem` (`dsh-agent-preset\README.zh.md:50`).

**Procedure for a user to get creative-mode tools in a session** (source-verified):

1. Per-session, current session: the preset picker on the new-task surface, or the
   Settings → Agent-preset cards (`dsh-client-ui-agent-preset\README.md:28-32`). Selecting
   a card records a session event `agent-preset/selected`
   (`dsh-agent-preset-registry\lib\index.js:753-769`, `:488-490`), and the session label
   follows the recorded identity. "Creator starts a new task using the `cordis` preset."
2. Make it the default for **new** sessions: the same Settings page's default selection,
   which writes the `agent-preset-registry` settings namespace (`selectedDefault`), and —
   with Coding Tools on — also synchronises the current blank session
   (`dsh-client-ui-agent-preset\README.md:30, 40`).
3. "Coding Tools" in General Settings must be on for the new-session picker to appear at
   all; with them off the cards still set the saved default (`:30`).
4. Switching an **existing** session is the `select` remote on the registry
   (`dsh-agent-preset-registry\lib\index.js:428, 753`), driven by that UI. `[inferred]`
   for the exact UI affordance name, `[verified-by-source]` for the mechanism.
5. Do **not** expect `cordis.patch.yml` to be the way to do this: the default lives in the
   settings store, not in a patch layer.

---

## E. Troubleshooting

### E13. Where logs are written, and what to grep

| Location | Written by | Notes |
|---|---|---|
| `$DSH_HOME\logs\startup-<ISO-with-dashes>-<uuid>.log` | `reportStartupFailure`, `dsh\lib\bin.js:158-194` | Only on a **startup audit failure**; contains version/platform/profile plus the full `StartupError` with plugin metadata and original stacks. On this machine `C:\Users\<user>\.dsh\logs` **does not exist**, i.e. this instance has never failed a startup. |
| stderr of the process | the launcher and the Loader | Grouped failure diagnostics, `dsh: [<layer>] patch ...` warnings, `dsh: skipping profile bundle ...`, `dsh: disabling profile plugin ...`. In the desktop app this lands in the Electron host's stderr. |
| `<profile>\.plugin-manager\logs\operation-<mkdtemp>\pnpm.log` | every manager/CLI pnpm run and every `pnpm view`, `dsh-plugin-manager\lib\index.js:441-447`, `:693-717` | The full, untruncated pnpm output; the result's `logPath` points at it. |
| `<profile>\.plugin-manager\logs\github-connection-<mkdtemp>\git.log` | the GitHub `ls-remote` pre-check, `:973-979` | Bounded stderr of the connectivity probe. |
| `<profile>\.plugin-manager\run.json` | `recordRun`, `:361-374`; deleted in `finally` at `:674` | Live pnpm-run record used to detect a competing run. A **stale** record means a previous run's process tree may still be alive; the next operation waits 5 s, then fails naming the process and the file (`:448-459`). |
| `$DSH_HOME\sessions\<workspace-slug>\<session-id>\session.v4.jsonl.zstd` | `session-persistence-jsonl` (`root: !!js dshHomePath('sessions')`, `dsh-base\cordis.patch.yml:133`) | Zstd-compressed JSONL, one directory per session. This is conversation/event state, **not** a plugin log. On this machine, e.g. `C:\Users\<user>\.dsh\sessions\--O-DSH-Test--\session-330211a6-....\session.v4.jsonl.zstd`. |
| `$DSH_HOME\storages` | `storage-json` (`dsh-base\cordis.patch.yml:171`) | Settings/plugin-manager settings domain records (including the agent-preset `selectedDefault`). |
| `%APPDATA%\@deepseek-ai\dsh-desktop\logs\` | the Electron shell | Exists on this machine but was **empty**; the desktop shell does not appear to keep ordinary runtime log files here in normal operation. `[verified-by-execution]` |
| spill files | `dsh-spill-local` | Stored under the configured `root`, default a private 0700 directory under the OS temp dir, laid out `<root>\session-<hash>\<random>-<safeName>` (`dsh-spill-local\README.md:43, 54, 59`). The shipped base does not configure a `root`, so **there is no `$DSH_HOME\spill`** unless a profile patch sets one. |
| `$DSH_HOME\.credentials.yaml`, `.anonymous-user-id` | credentials / anonymous id | Not logs. |

`DSH_HOME` resolution: explicit path → `$DSH_HOME` (empty/whitespace treated as unset) →
`~\.dsh` (`dsh-home-paths\lib\index.js:73-76`).

What to grep, by symptom:

* **Bundle not loaded at all** → `skipping profile bundle` on stderr; the reason is the
  thrown message from `resolveBundleDir` or the compatibility check
  (`dsh-app-boot\lib\index.js:515-517`).
* **Row present but inactive** → `disabling profile plugin` (compatibility denial,
  `:2060`) or the startup audit's grouped report (`$DSH_HOME\logs\startup-*.log`).
* **Patch did not apply** → `dsh: [<layer label>] patch: entry "x" not found` or
  `patch: name mismatch for "x"` (`cordis-plugin-include\lib\index.js:78, 96`), surfaced
  by `renderConfigDump`'s warn sink and by the Loader's own logger.
* **`!!js` failure** → `config !!js` evaluation errors are warn-and-continue for optional
  rows and fatal for required ones (`dsh-app-boot\README.zh.md:99-100`); in a live reload
  they appear as `config reload at %C failed` plus the error (`dsh-hmr\lib\index.js:72-73`).
* **pnpm failure** → the result's `logPath`, plus `.plugin-manager\logs\operation-*`.
* **HMR events** → `reload plugin at %C` for a successful mounted-plugin reload
  (`dsh-hmr\lib\index.js:639`), `failed to reload plugin at %C` for a failure (`:641`).

**`--verbose` / debug flags: none exist.** The launcher's entire flag surface is
`--profile`, `--from-default-profile`, `--patch`, `--dump-config`,
`--dump-config-schema`, `--dump-default-config`, `-V/--version` (`dsh\lib\bin.js:105`),
plus `dsh plugin [--profile] <pnpm args>` (`:115-126`). There is no
`--verbose`, `DSH_LOG`, or `LOG_LEVEL` anywhere in the shipped package READMEs or patch
files (`[verified-by-source]`: grep found no match in
`reference\dsh-packages\**\*.md`). App-level flags after the launcher flags belong to the
app plugin (`dsh-cmdline`), and none of the shipped patch files define a verbosity flag.
The available levers are: run the CLI (`dsh plugin`) rather than the service path so pnpm
inherits the terminal and streams full output; read `.plugin-manager\logs`; and use
`--dump-config` to see the composed tree.

---

## Commands run (exact output)

### 1. `dsh --help`

```
Usage: dsh [--profile] <name> [options] [app-args...]
       dsh plugin --profile <name> <pnpm-args...>

dsh: boot a DeepSeek Harness profile — an ordered stack of plugin-bundle patch
layers under your own overrides.

Arguments:
  args                           arguments for the booted profile's app (see:
                                 dsh --profile <name> --help)

Options:
  -V, --version                  output the version number
  --profile <name>               the profile under $DSH_HOME/profiles to boot
  --from-default-profile <name>  initialize a new custom profile from a shipped
                                 profile template
  --patch <path>                 extra patch-list overlay applied after the
                                 profile layer (repeatable)
  --dump-config                  print the composed profile tree and exit
  --dump-config-schema           print JSON Schema for profile entries and
                                 patches without mounting
  --dump-default-config          print the profile tree without its user layer
                                 or --patch overlays and exit

Examples:
  dsh web                                   boot the web profile (same as: dsh --profile web)
  dsh rescue --from-default-profile web
                                            create rescue from the shipped web template, then boot it
  dsh headless "run the tests"              answer one task, print the result, and exit
  dsh tui --patch ./extra.yml               boot a custom profile with one extra overlay
  dsh tui --resume <session>                arguments after the launcher flags reach the app
  dsh web --help                            the web app's own flags and help
  dsh plugin --profile tui add <package>    install a plugin into the tui profile
```

### 2. `dsh plugin --help`

Exact output (`[exit code: 1]`):

```
dsh.cmd : error: required option '--profile <name>' not specified
所在位置 行:1 字符: 129
+ ... ew($false); & 'C:\Users\<user>\AppData\Local\Programs\DeepSeek Ha ...
+                 ~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~~
    + CategoryInfo          : NotSpecified: (error: required... not specified:String) [], RemoteException
    + FullyQualifiedErrorId : NativeCommandError
```

`plugin` is declared with `requiredOption("--profile <name>", ...)`
(`dsh\lib\bin.js:117`), and `--help` is not handled by the launcher
(`helpOption(false)`, `:105`), so this is the correct and only possible answer: the
subcommand requires the profile before it will look at `--help`.
A variant, `dsh plugin --profile desktop --help`, is allowed past the profile check but
dies on the profile lock while the app runs (see §C9):
`Error: EPERM: operation not permitted, open 'C:\Users\<user>\.dsh\profiles\desktop\package.json.lock'`.

### 3. `dsh --profile desktop --dump-config`

**Exact output — it is an error, not a dump** (saved to
`O:\DSH\Test\research\dump-config-desktop.yml`, 432 bytes):

```
dsh.cmd : error: profile "desktop" is managed exclusively by the Electron application
所在位置 行:1 字符: 206
...
    + FullyQualifiedErrorId : NativeCommandError
```

Cause: `rejectElectronProfile` at `dsh\lib\bin.js:112` → `:36`. There is **no way** to
dump the live desktop profile through this CLI; the launcher rejects the name before
`--dump-config` is resolved. I tried the Electron-as-Node entry point as well
(`DeepSeek Harness.exe --expose-internals <app.asar path>`) and got the same rejection,
so this is not a workaround.

**Substitute dump (isolated, no writes outside `O:\DSH\Test\research\`).** I set
`DSH_HOME=O:\DSH\Test\research\home`, copied the four desktop profile files into
`...\home\profiles\desktop`, and composed them under the neutral name `mimic` plus a
`--patch` overlay whose body is byte-for-byte the live `cordis.patch.yml`:

* `O:\DSH\Test\research\dump-config-desktop-equivalent.yml` — 47853 bytes,
  **183 top-level rows**, `[exit code: 0]`.
* `O:\DSH\Test\research\dump-config-isolated-web.yml` — 46922 bytes, 183 rows, the same
  bundle stack without the desktop patch layer.
* `O:\DSH\Test\research\dump-default-config-web.yml` — 46922 bytes;
  byte-identical to the above because that profile's user layer was `[]`.
* `O:\DSH\Test\research\dump-config-manual-bundle-no-dep.yml` — 47036 bytes, **184 rows**
  (the extra row is my throwaway bundle's insert), demonstrating §B7.

Plus one `--patch` overlay file, `O:\DSH\Test\research\desktop-equivalent.patch.yml`, and
a sample bundle at `O:\DSH\Test\research\manual-bundle\` (`package.json`, `index.js`,
`cordis.patch.yml`).

**Top-level shape:** a loadable YAML document, a flat array of entry mappings, separated
by `# == <layer>` comments. Grouped header lines in the desktop-equivalent dump name
`@deepseek-ai/dsh-base`, `@deepseek-ai/dsh-web-app`, and
`O:\DSH\Test\research\desktop-equivalent.patch.yml`, e.g.
```
# == @deepseek-ai/dsh-base, patched by O:\DSH\Test\research\desktop-equivalent.patch.yml
- id: agent-default-model
  name: '@deepseek-ai/dsh-agent-default-model'
  config:
    provider: deepseek-account
    model: deepseek-flash
    reasoningEffort: high
```
Row kinds in the composed tree: plain rows; group rows (`group: true` with a nested
`config` list — the four `preset-*` declarations, `planning`, `compaction`,
`delegation`); rows carrying `inject`; rows carrying `disabled:` as a literal or as a
`!!js` expression printed verbatim; rows carrying `isolate`. The four preset declarations
hold 61 child rows between them.

**Two honesty notes** (they matter for reading a dump):
1. The `# ==` grouping is produced by diffing each layer's snapshot against the previous
   one (`renderConfigDump`, `dsh-app-boot\lib\index.js:3633-3648`), so a row's visual
   position tracks the *origin bookkeeping*, not necessarily its final ordinal in the
   composed array. Read the grouping as "which layers wrote this row", not as mount order.
2. `--dump-config` never evaluates `!!js` (`:3572-3580`), so a dump cannot tell you
   whether an expression throws, and it reports the *configured* composition — a plugin
   that the compatibility preflight would deny still appears.

**No command that starts a server or an interactive session was run.** Every invocation
above was `--help`, `plugin ...`, or `--dump-config`; `--dump-config` exits after printing
(`dsh\lib\bin.js:239-243`, `dsh\lib\dump-config-BEDI-dNY.js:24-28`).

---

## Open questions / ambiguities

1. **Is HMR actually enabled on the live `desktop` profile right now?** Source says yes by
   default (`dsh-base\cordis.patch.yml:28-31` + `profileContext` supplied by the launcher),
   but I could not observe the running process's `ctx.get("hmr")`, and I could not dump
   the real desktop profile (name rejected). Confirm before promising a no-restart install.
2. **`dsh.client` without a built `./client` artifact** is a hard error at scan time
   (`dsh-client-modules\lib\index.js:719`), so a hand-written bundle must either ship a
   prebuilt CJS client bundle or omit `dsh.client` entirely. I did not determine the
   required bundle format beyond "prebuilt `exports["./client"]` consumed by the lazy-CJS
   loader" (`dsh-client-modules\lib\index.js:16-28`).
3. **`uninstall`/`dependencies` bookkeeping for a hand-linked bundle:** `listBundles`
   computes `removable = installed && !Object.hasOwn(installation.dependencies ?? {}, name)`
   (`dsh-plugin-manager\lib\index.js:1471`), so a bundle that is *not* in the profile's
   `dependencies` is reported `installed: false` and therefore **not removable** through
   the manager. This is a real argument for including the `dependencies` entry even though
   the resolver does not need it.
4. The exact rendering of the desktop **file** `cordis.yml` after boot is `[]` plus four
   comment lines (`PROFILE_ROOT_CONFIG`, `dsh\lib\profile-boot-BZ2ZjNWi.js:121-125`) — the
   live file matches, so it was last rewritten by a launcher, as expected.
