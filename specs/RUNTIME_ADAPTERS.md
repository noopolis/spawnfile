# Writing a runtime adapter

A runtime adapter translates a resolved Spawnfile agent into native files and describes how the container starts. All bundled adapters implement the same versioned interface as an external adapter. Spawnfile still owns the organization, mounts, lifecycle, and release checks.

## Implement an adapter

An ESM package exports a named `spawnfileAdapter` value. Import public types and helpers from `spawnfile/adapter`, and declare Spawnfile as a peer dependency. TypeScript authors can extend `RuntimeAdapterBase`. The three required members are the runtime name, container settings, and native config writer. A plain typed `RuntimeAdapter` implementation can also provide its own model validation and install capability.

Here is a complete adapter module for an example harness distributed in an image. The image contains the executable under `/opt/spawnfile/runtime-installs/echo-harness/`.

```ts
import {
  RuntimeAdapterBase, defineRuntimeAdapterPlugin,
  type AdapterCompileResult, type ResolvedAgentNode, type RuntimeContainerMeta
} from "spawnfile/adapter";

class EchoAdapter extends RuntimeAdapterBase {
  readonly name = "echo-harness";
  readonly container: RuntimeContainerMeta = {
    configFileName: "agent.json",
    instancePaths: {
      configPathTemplate: "<instance-root>/<config-file>",
      workspacePathTemplate: "<instance-root>/workspace"
    },
    standaloneBaseImage: "node:24-bookworm-slim",
    startCommand: ["node", "<runtime-root>/harness.mjs", "serve", "<config-path>"],
    systemDeps: []
  };

  async compileAgent(agent: ResolvedAgentNode): Promise<AdapterCompileResult> {
    return {
      capabilities: [], diagnostics: [],
      files: [{ path: this.container.configFileName, content: JSON.stringify({ agent: agent.name }) }]
    };
  }
}

export const spawnfileAdapter = defineRuntimeAdapterPlugin({
  apiVersion: 1,
  adapter: new EchoAdapter(),
  catalog: {
    defaultBranch: "main", ref: "v1.0.0", remote: "https://example.invalid/echo-harness",
    install: { kind: "container_image", image: "spawnfile-fixture/echo-harness", tag: "1.0.0" }
  }
});
```

The base class installs a named npm package at an exact version or copies the runtime root from a container image with a separate tag. An image pin can include a SHA-256 digest. Implement the typed `install` capability for a different artifact layout or install strategy. The adapter emits its native config at `container.configFileName`. Spawnfile expands the path placeholders for each deployed instance.

## Select and load it

Declare external adapter entrypoints once in the root agent or team Spawnfile. Each key matches the name its module exports. Each team member selects its runtime independently. The optional `runtime.options` map becomes `agent.runtime.options` inside the selected adapter.

```yaml
spawnfile_version: "0.1"
kind: team
name: harness-workshop
adapters:
  echo-harness: "@spawnfile-fixtures/echo-adapter"
  word-count: ./word-count/adapter.mjs
mode: swarm
members:
  - id: echo
    runtime: { name: echo-harness }
    workspace: { docs: { system: AGENTS.md } }
  - id: counter
    runtime: { name: word-count, options: { text: "one small custom harness" } }
    workspace: { docs: { system: AGENTS.md } }
```

Install any named packages in the project, then run `spawnfile compile .`. Project commands, including `spawnfile validate .`, load the adapters from the current root Spawnfile. Adapters run as JavaScript with your account's permissions. You are responsible for the code you run.

Paths beginning with `./` resolve inside the directory containing the root Spawnfile. Bare package names resolve through the project's installed dependencies. The declarations apply throughout the project graph. Keep the map at the root and select adapters by runtime name in child agents. Built-in adapters are always available. The registry rejects duplicate module registrations and attempts to replace an active built-in.

For ad hoc modules or an image without a source project, pass `--adapter ./adapter.mjs` or `--adapter @example/adapter`. The repeatable flag resolves from the invocation's working directory. An explicit module takes precedence for its runtime name. Image startup and release need the adapter's launch settings. Artifact export, including `down --export-to`, needs its file list. A missing adapter stops the operation. An adapter with no export hook can legitimately contribute zero runtime files. A required file that fails to copy makes export exit with an error and leaves the deployment eligible for a retry. Direct JSON export includes the missing required files in `failed_files`.

Programmatic callers can load a Spawnfile's declarations with `loadProjectRuntimeAdapterPlugins(projectPath)`, or pass explicit module names to `loadRuntimeAdapterPlugins(specifiers, { cwd })`. Pass the result and a callback to `withRuntimeAdapterPlugins(plugins, callback)`. Registration lasts for the callback and its asynchronous work. The integration test compiles Echo and Word Count in one project, then runs Word Count on its generated input. [Test Spawnfile](../fixtures/external-runtime-adapter/Spawnfile) and [complete local adapter](../fixtures/external-runtime-adapter/word-count/adapter.mjs).

Packages that imported implementation files directly from `spawnfile/dist/` may need to migrate when native files move into their adapter folders. Import adapter contracts from `spawnfile/adapter`. Training integrations can obtain the composed providers with `await trainingDependencies()` from `spawnfile/training/cli`. [Training integration entry points](TRAINING.md#interim-public-integration-entry-points)

## Optional features

An adapter can declare `container.adapterManagedAuthMethods` and implement `prepareRuntimeAuth` to mount a native login for an individual instance. Spawnfile preserves the declared provider and method in reports and omits the shared CLI secret for that route. The same hook validates a source-free image unless the adapter supplies `host.prepareImageAuth`. Built-in adapters use `nativeLoginCapability` to expose a login through the existing auth command. The optional second argument to `compileAgent` contains the parent's directly declared subagents with their resolved agent, slug and local id.

Declare the features the harness actually supports. A memory hook, credential preparation, health check, training provider, or Moltnet connection can be supplied independently. Native code, schemas, install assets, credentials, and compatibility readers belong to the adapter folder. An install recipe can set `requiredBaseImage` when the harness needs system libraries from a particular image. Agents can share that image. Combining incompatible required images produces a compile error.

An adapter that consumes raw imported CLI credentials lists the supported methods in `container.rawHomeAuthImports`. Spawnfile mounts a configured profile import into an instance's home only when that instance also requests the matching model authentication method. For example, an instance that selects only Codex gets only the `.codex` mount, even when the profile contains both logins. Earlier versions also mounted `.claude` in that home. A secondary CLI that relied on that implicit login now needs its own declared credential setup. External runtimes sharing a container must all opt into each raw credential staged there. Adapters can also implement host authentication hooks to manage credentials themselves.

Use relative paths under the compiled runtime directory for the Moltnet workspace, client config and installed skill files. A memory hook's volume target must be a canonical absolute container directory. The operator may select an output folder through a directory symlink. Path checks apply inside the resolved folder.

Runtime export hooks return canonical relative paths. Each file and private directory must have a distinct destination. Spawnfile reserves its export index, lock and temporary staging area. A failed required copy keeps the preceding export and deployment record intact.

For an ACP agent, use `createAcpStdioWiring({ command, args, workspace })` for `wiring.moltnet`. Moltnet starts that executable in the agent workspace. Supply a fixed argument list or an `args(context)` function when the command needs the compiled agent’s config, home, or workspace. Each argument keeps its boundary, including paths with spaces. The adapter should use the emitted client config when its agent explicitly sends a reply. The fixture demonstrates this with a local Node process. Emitting the ACP protocol requires a verified Moltnet release advertising `acp-bridge`, including for handwritten wiring. An adapter can declare additional requirements with `releaseCapability`. The bundled Moltnet v0.1.22 release advertises the Daimon and Pi bridges. ACP support landed after this release. The local-development build can verify an ACP-capable Moltnet archive. [Runtime registry](RUNTIMES.md)

### Training a native harness

Use `nativeTrainingCapability` from `spawnfile/adapter` when your harness can
run a turn inside its compiled Linux container. The container supplies Node.js
and the normal Spawnfile account. The driver receives the compiled workspace,
home and config paths, the session ID shared across turns and the current task.
Return the completed reply and the native observations you can tie to that
turn. Report how much tool activity the source covers. Spawnfile installs the
candidate, starts and stops the trial, collects the declared files and writes
the same portable evaluation file as the built-in adapters.

```ts
import { nativeTrainingCapability, type NativeTrainingDriver } from "spawnfile/adapter";

// The driver lives alongside this adapter. It speaks the harness's native protocol.
const loadDriver = async (): Promise<NativeTrainingDriver> =>
  (await import("./training.js")).driver;

// Set this value on the adapter's training property.
export const training = nativeTrainingCapability("my-harness", loadDriver);
```

OpenClaw reads session tool results. PicoClaw correlates tool start and end
events. A request to use a tool alone never establishes its execution.
[OpenClaw driver](../src/runtime/openclaw/training.ts) and [PicoClaw driver](../src/runtime/picoclaw/training.ts)

### Spawnfile services in training hooks

Every call to a training hook carries `options.host`, a `RuntimeTrainingHost`.
That applies to `run`, `openJudges` and `login.run`. A hook that boots its own
trials calls the host to compile, build and run the trial project. It never
imports Spawnfile's compiler, because the compiler loads every registered
adapter and the adapter would end up depending on itself.

| Host service | What it does |
|---|---|
| `compileProject`, `buildCompiledProject` | Compile a trial project and build its image |
| `createDockerRunInvocation`, `runDockerInvocation` | Prepare a `docker run` of that image and run it, removing its support files |
| `buildRuntimeImage` | Build the image of a fresh one-runtime project, for a native login with no image given |
| `invokeTrainingCore` | Run Spawnfile's training CLI in process |
| `runNativeTraining` | Spawnfile's native trial runner, which `nativeTrainingCapability` delegates to |

`nativeTrainingCapability` and `nativeLoginCapability` keep their signatures and
use the host for you. A hand-written hook receives `host` as one more option
field and can ignore it. Spawnfile itself is the only caller of these hooks, so
no earlier call shape needs to keep working.

## Run the custom harness tests

To try the two-harness case from a fresh Spawnfile checkout with Node 22.19 or newer, run the source CLI regression. It compiles the team on the first invocation in a fresh project and checks Word Count's output.

```bash
npm ci
node --experimental-strip-types --test scripts/verify-external-adapter.test.ts
```

Use a clean Moltnet checkout that supports ACP and a local Docker daemon.
Run from the Spawnfile checkout with its dependencies installed.

```bash
release_dir="$(mktemp -d)"
SPAWNFILE_MOLTNET_SOURCE_DIR=/absolute/path/to/moltnet \
  SPAWNFILE_MOLTNET_ENABLE_ACP=1 \
  SPAWNFILE_MOLTNET_LOCAL_RELEASE_OUTPUT="$release_dir" npm run build:local-moltnet
SPAWNFILE_VERIFY_ACP_RELEASE_DIR="$release_dir" npm run verify:package-closure
```

The check installs both tarballs into a temporary consumer, builds a separate
image for each harness, and verifies both start and Echo answers room and direct messages on a
published loopback port. It restarts the container, checks both old reply IDs
and new replies, and removes its containers, tags, and named volumes. The
opt-in release must match the daemon architecture. Without the opt-in, the
closure check keeps using the normal published pin.
