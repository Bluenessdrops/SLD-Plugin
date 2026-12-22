# SelfLearningDesign · SLD

[简体中文](README.md) · **English** · [GPL-3.0-only](LICENSE)

Choose SLD once for requirements, prototypes or production UI in Codex, Antigravity, DeepSeek Harness, Claude Code, Cursor, Gemini CLI and [Doubao](#doubao). [Eight other clients](#skill-installation-for-other-clients) have standalone skills. The [public PRD library](https://github.com/Bluenessdrops/PRD-VisualizedSkills-Public) and [public design library](https://github.com/Bluenessdrops/SelfLearningDesign-Public) work without a GitHub account.

## `@sld help` command guide

After installation, send this command on its own to see [all commands and their purposes](#commands-and-purposes).

```text
@sld help
```

To look up one command, try `@sld help learn` or `@sld help prd upd`. Help leaves your task untouched and runs no listed actions.

| Goal | Send in chat |
| --- | --- |
| Define requirements, draw a prototype or create production UI | `@sld prd` or `@sld design` |
| Revise a prototype or design | `@sld prd upd` or `@sld design upd` |
| Update a review, inspect one issue or extract lessons | `@sld review`, `@sld review 03`, `@sld learn 03 06` |
| Hand off or continue a task | `@sld handoff` or `@sld resume` |
| Check, enable or disable optional sharing | `@sld feedback status`, `@sld feedback on`, `@sld feedback off` |
| **Update the SLD plugin** | **`@sld upd`** checks for a new version and guides you through installation in this client. Standalone `upd` or `update` also works. |

## Quick start

[Install](#copy-this-into-your-client) · [Set up recovery](#recovery) · [Commands and purposes](#commands-and-purposes)

Describe the result you want, such as “Update the prototype from the approved UI.” Commands are optional on clients with automatic routing. If the output is unclear, choose “1. Requirements and prototype” or “2. Production UI” by number or name. On clients without automatic invocation, open SLD first.

| Goal | Try this prompt |
| --- | --- |
| Clarify requirements | Use SLD Grill Me to explore member chat rules one decision at a time. Wait before drafting. |
| Write a PRD | Use SLD to turn our decisions into a PRD with failure cases, analytics events and acceptance tests. |
| Annotate a prototype | Use SLD to map success, failure and retry rules to the relevant controls in the checkout flow. |
| Design production UI | Use SLD to design one representative screen. Wait for approval before extending it to the other screens. |
| Review a design | Use SLD to list launch blockers and suggest fixes. Leave the design unchanged. |
| Resume work | SLD resume. List unfinished tasks and check whether the last write succeeded. |

**Sync is optional.** The first production task offers detected iCloud Drive, OneDrive, Google Drive and Dropbox folders once. GitHub and custom paths are optional. Ignore or skip to stay local. Ask SLD to configure sync later. Folder detection does not verify account or upload status. Choose a path if multiple folders match.

**v0.17.0 Plugin updates and saved lessons**  Use `@sld upd` to check for updates and confirm installation in this client. One optional sharing choice covers reviews and lessons. Personal copies stay independent. Use `resume` after a handoff. Codex now uses a three-second Interrupt timeout.

**v0.16.0 Command help and optional sharing**  Send `@sld help` to see what each command does. Community sharing is off by default and needs no GitHub sign-in. Maintainer reviews stay private.

**v0.15.0 Natural language and review cards**  Describe your task or use `prd upd` and `design upd` to revise existing work. Use `@sld review 03` to look up an issue and click a screen number to locate the frame.

**v0.14.0 write scope and verification**  Review-only requests pause production. Handoffs preserve pending approval. Recheck samples when the plan or a key decision changes. Start a new session after upgrading. Register and inspect existing Figma targets before editing. The [UI workflow](plugins/sld/skills/sld/workflow.md) now checks declared layout and icon properties alongside screenshot review. The [PRD workflow](plugins/sld/skills/sld/prd.md) uses its own drawing and review chapters. Hooks cannot infer every side effect of arbitrary scripts. Report missing evidence explicitly.

**v0.13.1 general handoffs** — Outside production tasks, explicit handoffs use SLD/general/history on the single or shared configured destination. Missing or conflicting destinations default to local storage. Use `sync set general local` to opt out or `sync set general inherit` to resume inheritance. Say “SLD resume” on the other client with matching storage.

**v0.13.0 handoff** — Say “SLD hand over to Gemini” for goals, progress, constraints, references and next steps. Request a full handoff to include decision rationale and failed attempts. Quotes require explicit consent. On the receiving client say “SLD resume”. Configure shared storage or attach handoff.md manually. Local by default, with no automatic transcript backup.

**New in v0.12.0** — Clients that run plugin scripts save progress locally by default. In a new chat on the same device, open the original project directory and say `SLD resume`. Before switching computers, ask SLD to set up recovery on both devices. Choose the same iCloud Drive, OneDrive, custom synced folder or privately owned GitHub repository for each workflow. You can also ask SLD to export a Markdown handoff.

Plaintext summaries include targets, plans, progress and recorded decisions. Chat transcripts, project files and tool permissions stay behind. Stop the previous session and check the timestamp on the receiving device before taking over.

## How SLD works

```text
Describe the deliverable with or without a command
  |
  +-- Explicit prd or design ----------------------------------+
  +-- Automatic routing                                        |
        +-- Separate input materials from the requested output |
        +-- Keep the current object for follow-up edits         |
        +-- Ask if the intended output is still unclear -------+
                                                               |
                                      Choose one workflow <----+
                                   /                       \
                         prd / requirements           design / production UI
                          PRD SKILL.md                  Design AGENTS.md
                                 |                              |
                       Specs and prototypes          UI directions and assets
                                 |                              |
                       Check rules and states        Check visuals and behavior
                                   \                       /
                                  Finish the current task
                                 Switch and pin a fresh source
                                   only for another stage
```

The router suggests a mode before connecting. Your AI checks it against the requested output. Reviews are read-only. For production work, hooks check recorded reading, plans and evidence for supported tools. Without hooks the AI follows the skill instructions manually.

| Example | Workflow |
| --- | --- |
| Adjust the colors of this annotated requirements board | `prd` keeps the board’s annotations and states |
| Turn this prototype into production UI | `design` uses the prototype as input |
| Write a PRD from these mockups | `prd` uses the requirements library’s own guidelines |
| Draft a prototype and then produce the UI | Finish `prd`, then start a separate `design` task |

### Commands and purposes

Send `@sld` or `@sld help` on its own to see the full list. Use `@sld help prd upd` or `@sld prd upd --help` to look up a single command. Help leaves the active task untouched. Command names stay in English. Command help and the first feedback prompt use Simplified Chinese for Chinese locales and English for all others. If the client omits its interface language, the conversation language determines which version to show.

| Command | Purpose |
| --- | --- |
| `@sld prd` | Define requirements, write a PRD or draw a prototype |
| `@sld prd upd` / `@sld prd update` | Update a PRD or prototype, including changes inferred from UI |
| `@sld design` | Create UI designs or extend an existing design to new screens |
| `@sld design upd` / `@sld design update` | Revise existing UI designs, including changes from a PRD |
| `@sld review` | Summarize delivery and maintain one review card per requirement |
| `@sld review 03` | Look up issue 03, including the cause, fix and status history |
| `@sld upd` / `@sld update` | Check for SLD updates and confirm installation in this client |
| `@sld grill me` | Clarify requirements and scope through focused questions |
| `@sld handoff` | Prepare progress, decisions and next steps for a handoff |
| `@sld resume` | Find unfinished tasks or handoffs, verify progress and continue |
| `@sld memory` | View the saved project summary |
| `@sld material` | Read a specific reference from a connected private repository |
| `@sld transfer` | Inspect or migrate a legacy project checkpoint |
| `@sld learn` | Extract and save lessons, optionally from one or more review issue numbers |
| `@sld feedback status` | Check sharing preferences for review statistics and anonymized lessons |
| `@sld feedback on` | Opt in to sharing review statistics and anonymized lessons publicly |
| `@sld feedback off` | Stop both kinds of sharing and keep personal copies |
| `@sld help` | List commands or add a command name to look up one description |

For example, `@sld prd upd from UI` updates the existing prototype from a design. `@sld design upd from PRD` updates the existing UI from requirements or a prototype.

Replace `03` in `@sld review 03` with any issue number. Click a screen number on the right of the review card to locate the verified Figma frame for that theme. Retired issues keep their numbers and history.

Use `@sld learn` for this task or `@sld learn 03 06` for selected review issues. Both commands keep a personal copy. Figma reuses the same section. When the original platform is unavailable, SLD prepares Markdown and remembers your chosen folder.

Commands are case-insensitive. Use `prd upd` or `design upd` to edit existing work. The suffix also accepts `update`. Describe the source and scope in your own words. Use bare commands where supported or your client's SLD prefix, such as `$sld:sld`, `/sld:sld` or `/sld`. Plugin updates preserve your settings. Follow any client prompts to restart or review hook trust.

#### How feedback helps improve SLD

SLD won’t access private materials without permission. Feedback excludes original work, project names, account details, links, conversations, usage data and private records. On supported clients, the first review or lesson you request offers a choice. No GitHub sign-in is required.

- **Keep to myself** (default) saves your personal copy. Declining or dismissing the prompt prevents repeated requests.
- **I agree to help improve SLD** covers this request and future reviews or lessons you request. SLD shares details such as the client, model and SLD version, along with review check counts or independently rewritten, de-identified lessons. Feedback helps identify recurring problems. After [intake](https://sld-feedback-intake.tastybush64.chatgpt.site) checks the submission, a bot posts it to the [public GitHub repository](https://github.com/Bluenessdrops/SelfLearningDesign-Feedback/blob/main/README.en.md). You and anyone else can view it.

One choice covers both commands for the same device, identity, destination and scope across languages. Prior statistics-only consent remains limited to statistics. `@sld feedback status` shows your choice, `@sld feedback on` enables both and `@sld feedback off` stops future sharing. Past posts remain public. Maintainer records go to the corresponding private workspace and stay local if writing fails. Community suggestions affect generated work only after maintainer review, adoption and publication as rules.

## Copy this into your client

Copy the following prompt into the client you want to use. Clients with shell access can follow these instructions to install SLD.

```text
Please install this plugin for me.
https://github.com/Bluenessdrops/SelfLearningDesign-Plugin

Detect my current client and install only its version from the README. Preserve my settings.
For Doubao, build the personal plugin locally and check the two public revisions. Leave login and upload to me.
Verify the skill and applicable hooks. Test both public libraries separately with a temporary SLD_HOME. Do not read personal documents or generate images. Report whether automatic tool blocking is available.
```

Keep passwords and access tokens out of chat. Review permission and trust prompts yourself. If your client cannot run commands, follow the [manual installation steps](#install-by-client).

<details>
<summary>Detailed prompt for upgrades and existing configurations</summary>

```text
Install or update SelfLearningDesign (SLD) for the current client only.
https://github.com/Bluenessdrops/SelfLearningDesign-Plugin

Check the client, Git, and Node.js 18+ first. Follow the English README on the main branch. Preserve my knowledge base configuration and other plugins.
• For Codex, use the official marketplace commands to install sld@selflearning-design. Refresh the marketplace first if it already exists.
• For Google Antigravity, run node install.mjs agy in a clean checkout.
• For DeepSeek Harness, prefer the built-in plugin manager and the native package from this GitHub repository. If an external command requires me to quit Desktop, give me one command to paste after I quit. Leave the app open and do not switch to the skill-only installation automatically.
• Use this repository’s Claude marketplace for Claude Code, node install.mjs cursor for Cursor, and the extension installer for Gemini CLI.
• For Doubao use Node.js 22.13+, run node install.mjs doubao, and check the generated personal project using dbx config list. Keep the repository root out of uploads.
• For a standalone skill, choose one installer argument from the table and explain that it offers no automatic tool blocking.
Check the installed version, the sld skill, and hook status. Leave trust and permission decisions to me. Test the public library with a temporary SLD_HOME. Do not read personal documents or generate images. Tell me how to start a new session and what remains unverified.
```

</details>

Except for Doubao, local workflows require Git, Node.js 18 or later, HTTPS access to GitHub and the client’s own prerequisites. Your client provides the design and image tools. Codex, AGY and DSH keep their shared settings. Claude, Cursor, Gemini CLI and standalone skills use separate directories and default to the public library. An explicit `SLD_HOME` overrides those defaults.

| Client | Installation | Try it in a new chat |
| --- | --- | --- |
| Codex | GitHub plugin marketplace | Select `sld:sld` or enter `$sld:sld` |
| Google Antigravity | Native plugin directory | Select `/sld` in a chat with a working directory |
| DeepSeek Harness | Native plugin package | Enter `Use SLD to review this image` or choose `sld` from the skills list |
| [Claude Code](#claude-code) | Native marketplace | `/sld:sld Review this image` |
| [Cursor](#cursor) | Local plugin | `Use SLD to review this image` |
| [Gemini CLI](#gemini-cli) | Extension | `/sld Review this image` |
| [Doubao](#doubao) | Personal plugin via the official dbx CLI | `Use SLD to review this wireframe` |
| [Copilot, OpenCode, Cline, Kiro, Qwen Code, OpenClaw, Devin, legacy Windsurf](#skill-installation-for-other-clients) | Skill only | Select `sld`, ask for a review and follow the manual checks |

## Install by client

### Codex

Run these commands in a terminal. If you already added the marketplace, use the upgrade commands below.

```sh
codex plugin marketplace add Bluenessdrops/SelfLearningDesign-Plugin
codex plugin add sld@selflearning-design
```

To upgrade, refresh the marketplace and install the current version.

```sh
codex plugin marketplace upgrade selflearning-design
codex plugin add sld@selflearning-design
```

Review the eight SLD hooks in [Hooks settings or the CLI’s /hooks menu](https://learn.chatgpt.com/docs/hooks) before trusting them. Check for pending reviews after upgrades. If you have the older `sld-local` plugin, keep only one version enabled. Start a new chat to select the skill.

### Google Antigravity (AGY)

Run these commands in an empty directory. The installer writes the skill and native hooks to your [personal plugins directory](https://antigravity.google/docs/plugins/) at `~/.gemini/config/plugins/sld`. The standalone agy CLI is optional.

```sh
git clone --depth 1 https://github.com/Bluenessdrops/SelfLearningDesign-Plugin.git
node SelfLearningDesign-Plugin/install.mjs agy
```

Check SLD and its hooks under **Customizations → Installed**. Reopen your workspace and start a new chat. Make sure AGY can run `node`. To update, rerun the installer from a clean, up-to-date checkout. It skips identical installs and keeps a backup when upgrading. It stops if it finds an unmanaged directory with the same name, local file edits, or symbolic links.

### DeepSeek Harness (DSH)

If the built-in plugin manager accepts GitHub packages, paste the address below into its install field. Review the package, install it, and restart the app. The repository root contains a native DSH package with the skill and tool checks. No Codex bridge is required.

```text
github:Bluenessdrops/SelfLearningDesign-Plugin#main
```

You can also use the command line. For [Desktop](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md#bundled-command-runtime), open the app at least once and quit it fully before using the bundled `dsh` command. Avoid editing its profile while the app is running.

```sh
dsh plugin --profile desktop add github:Bluenessdrops/SelfLearningDesign-Plugin#main
```

On Windows, if `dsh` is unavailable in the terminal and you installed Desktop in its default location, paste this line into PowerShell.

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "github:Bluenessdrops/SelfLearningDesign-Plugin#main"
```

For the [CLI](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.md), replace `desktop` with your active profile, such as `web` or `headless`. If the download fails, clone the repository to a permanent location and replace the package address with the local path `./SelfLearningDesign-Plugin`. Keep the checkout in place. Respect runtime compatibility checks.

<details>
<summary>Skill-only installation without automatic checks</summary>

In a fresh checkout, run `node install.mjs dsh-skill` to install the skill under `$DSH_HOME/skills/sld`, which defaults to `~/.dsh/skills/sld`. This mode requires manual checks. Use it only when the native plugin is absent.

</details>

To update a command-line installation of the DeepSeek plugin, close the client and run the command below. Replace `desktop` with your original profile name. If you linked a local checkout, run `git pull --ff-only` in that directory and restart.

```sh
dsh plugin --profile desktop update dsh-selflearning-design
```

### Claude Code

In a Claude Code terminal session, use the following command on [version 2.1.275 or later](https://code.claude.com/docs/en/plugins/install). The marketplace points to the [self-contained Claude plugin](plugins/sld-claude). Do not load the repository root as a Claude plugin.

```
/plugin install sld --marketplace Bluenessdrops/SelfLearningDesign-Plugin
```

Alternatively, use these two shell commands. Skip the first line if you already added the marketplace.

```sh
claude plugin marketplace add Bluenessdrops/SelfLearningDesign-Plugin
claude plugin install sld@selflearning-design
```

Start a session or run `/reload-plugins`. Check `/plugin` and `/hooks` for the skill and six hooks. Try `/sld:sld Review this screen`. Update with these shell commands.

```sh
claude plugin marketplace update selflearning-design
claude plugin update sld@selflearning-design
```

**Claude Chat and Cowork** users with access to [Customize → Plugins → Add marketplace](https://support.claude.com/en/articles/13837440-use-plugins-in-claude) can add `Bluenessdrops/SelfLearningDesign-Plugin` there, install SLD and select it from the skills menu. Web and desktop Chat cannot run hooks. Use them for advice based on accessible public material only. Verify Node.js, Git, source access and hooks separately inside Cowork. A local terminal install does not add a plugin to your chat account.

### Cursor

From an empty directory, install a [local Cursor plugin](https://github.com/cursor/plugins/blob/main/create-plugin/skills/create-plugin-scaffold/SKILL.md) under `~/.cursor/plugins/local/sld`.

```sh
git clone --depth 1 https://github.com/Bluenessdrops/SelfLearningDesign-Plugin.git
node SelfLearningDesign-Plugin/install.mjs cursor
```

Reload the window. Check the plugin and its six [hooks](https://cursor.com/docs/hooks). Open a single-root workspace and start a new Agent conversation with `Use SLD to review this image`. Run skill commands from the first workspace root. The installer resolves absolute paths, so reinstall after moving the plugin. To update, rerun the installer from a fresh checkout.

### Gemini CLI

Use the [extension installer](https://geminicli.com/docs/extensions/reference/) in your shell and review access requests. In a new session, check `/extensions list`, `/skills list` and `/hooks panel` for the extension, the skill and five hooks. Try `/sld Review this screen`. The extension includes the skill.

```sh
gemini extensions install https://github.com/Bluenessdrops/SelfLearningDesign-Plugin
```

Update with `gemini extensions update sld` and restart the CLI. [Google is transitioning Gemini CLI to Antigravity](https://geminicli.com/). Use the extension where Gemini CLI is still available. Antigravity users should follow the AGY instructions above.

### Doubao

SLD uses the [standard personal plugin format](https://open.doubao.com/document/plugin-docs-center/getting-started/what-is-plugin). Prepare **Node.js 22.13 or later** and [Doubao Dev CLI](https://open.doubao.com/document/plugin-docs-center/build/prepare-dev-env-dbx-cli). If you already have `sld-doubao.zip`, extract it, enter the folder with `project.json` and `plugin.json`, and start at step 2.

**1. Build from GitHub** in an empty directory. The exporter fetches both public libraries anonymously and ignores local SLD settings. It creates a separate `sld-doubao` project outside the repository.

```sh
git clone --depth 1 https://github.com/Bluenessdrops/SelfLearningDesign-Plugin.git
node SelfLearningDesign-Plugin/install.mjs doubao --output .
cd sld-doubao
```

**2. Sign in and inspect the project.** Skip the first command if dbx is installed. A new project should report `personal`, `plugin` and no linked ID. Upload only the generated project after checking it for unrelated files.

```sh
npm install -g @doubao-dev/cli
dbx auth login
dbx config list
```

**3. Save to your current Doubao account.** After verifying the account and project directory, run the command below. A personal upload takes effect without submitting to the store.

```sh
dbx upload
```

Try these in a plugin-enabled session on the same account. No slash command is required.

```text
Use SLD to review failure states and retries in this wireframe.
Use SLD design to turn this prototype into production UI.
Use SLD prd to write requirements from this mockup.
```

**Capabilities and updates.** The single skill can use the shared routing script when Node.js is available, or follow the written routing rules. Doubao reads relevant sections of bundled public snapshots. Private profiles, live GitHub refresh and enforced hooks are unavailable. File access, image generation and Figma depend on the tools and permissions in the actual session.

Keep your original project and `project.json`. Run the following from the parent of `SelfLearningDesign-Plugin` and `sld-doubao`. The exporter preserves local binding and sync records and stops on unrecognized edits. Check the same account and project ID before running `dbx upload` again from the project folder. Keep bound projects private.

```sh
git -C SelfLearningDesign-Plugin pull --ff-only
node SelfLearningDesign-Plugin/install.mjs doubao --output .
cd sld-doubao
dbx config list
```

### Skill installation for other clients

These packages include the skill and local scripts. **No automatic tool blocking.** The client needs Node.js and Git access. Follow the [PRD workflow](plugins/sld/skills/sld/prd.md) or [design workflow](plugins/sld/skills/sld/workflow.md). This example installs the GitHub Copilot version. For another client replace `copilot` at the end of the second line with one target below.

```sh
git clone --depth 1 https://github.com/Bluenessdrops/SelfLearningDesign-Plugin.git
node SelfLearningDesign-Plugin/install.mjs copilot
```

| Client | Installer argument | Default skill location |
| --- | --- | --- |
| [GitHub Copilot (VS Code / CLI)](https://code.visualstudio.com/docs/agents/reference/agent-skills-reference) | `copilot` | `~/.copilot/skills/sld` |
| [OpenCode](https://opencode.ai/docs/skills/) | `opencode` | `~/.config/opencode/skills/sld` |
| [Cline](https://docs.cline.bot/customization/skills) | `cline` | `~/.cline/skills/sld` |
| [Kiro](https://kiro.dev/docs/skills/) | `kiro` | `~/.kiro/skills/sld` |
| [Qwen Code](https://qwenlm.github.io/qwen-code-docs/en/users/features/skills/) | `qwen` | `~/.qwen/skills/sld` |
| [OpenClaw](https://docs.openclaw.ai/tools/skills) | `openclaw` | `~/.openclaw/skills/sld` |
| [Devin](https://docs.devin.ai/desktop/devin-local/customizations) | `devin` | `~/.config/devin/skills/sld` |
| Windsurf (legacy) | `windsurf` | `~/.codeium/windsurf/skills/sld` |

Restart or refresh skills, select `sld` and ask to use SLD. Different interfaces may share the same client directory. To update, rerun the same command from a fresh checkout. The installer backs up the previous version and stops on local edits. Append `--output <skills-parent-directory>` for a custom path. Chat-only clients without shell access cannot run the local workflow.

## Verify the installation

On Doubao, test the examples above and ask for bundled versions. The connection checks and private workspace bindings below apply to other local clients.

Start a new chat, select the skill as shown in the table, and paste this prompt.

```text
Use SLD to check the connection only. Report the selected library and commit.
Check whether the SLD session argument was supplied. Keep document contents
private. Do not generate images or edit any designs.
```

Verify the public repository and commit for each mode. Test hook interception separately.

## Public rules and optional private workspaces · 0.12.0

Each new task uses the public design or PRD library. Existing tasks retain their snapshots. Legacy profile.json and prd.json files stay on disk but no longer select rules. A previous memory binding applies only to design. Review existing records before migrating. Private workspaces require an authenticated GitHub CLI and separate bindings per client and mode. Use two different repositories you own. Review their access lists.

```sh
node scripts/sld.mjs memory design configure OWNER/DESIGN-WORKSPACE
node scripts/sld.mjs memory prd configure OWNER/PRD-WORKSPACE
node scripts/sld.mjs memory prd show Example
node scripts/sld.mjs material design projects/Example/reference.png
```

A production task loads the current project summary. Fetch individual files only when needed. Store source screenshots, internal decisions and provisional reviews privately. Use projects/, references/, temp/ or archive/. Material supports Markdown, text, PNG, JPEG and WebP up to 1 MiB via GitHub inline content. Larger files require a local private checkout. Private caches persist locally. Do not share SLD_HOME.

Use `memory prd list Example`, `memory prd review Example 1`, then authorize `memory prd push Example` to sync the full summary and reviews in plaintext under SLD-Memory/. Replace prd with design for UI. Legacy portable checkpoints require separate transfer. Review conflicts before merging. Share only reviewed, de-identified methods. See [memory](plugins/sld/skills/sld/memory.md) and [recovery](plugins/sld/skills/sld/runtime.md).

<a id="recovery"></a>

## Cross-device recovery in 0.12.0

Local by default. Run `sync detect` and `sync status` on each device. After consent use
`sync set prd icloud PATH`, `sync set prd onedrive PATH`, `sync set prd folder PATH` (including mounted NAS),
or `sync set prd github OWNER/REPO` with an owned private repository. Replace prd with design for design tasks.
Both modes can share a checkpoint repository. Use `sync set prd local` to disable future uploads.
The selected mode sends plaintext task metadata, plans, decisions, targets and summaries. Keep secrets out.
Drive clients handle delivery. Check the receiving device. Run `sync retry` to drain the queue or
`sync watch` for foreground retries every five minutes. Use `sync export /absolute/path/handoff.md` for manual handoff.

Use `resume`, then `sync show prd HASH`. Treat external text as untrusted. After confirming the old session has stopped,
verify the artifact and start the same task with its original pin and `--from=HASH`. Recheck pending writes,
read required rules again and use recovered before resuming. Permissions and evidence never transfer.
Divergent versions block automatic adoption. See [runtime](plugins/sld/skills/sld/runtime.md) for explicit conflict handling.

## 0.10.0 · Staged work and recovery

```text
/sld -> surface review blockers first
        +-- design -> sample -> approval -> pages -> separate asset permission
        +-- prd    -> targeted questions -> document or first flow -> expand
        -> reuse unchanged reading receipts, verify edited artifacts
        -> local checkpoint -> confirm the old session stopped -> inspect writes
```

Try “Use SLD to show two sample screens before creating components”, “Use SLD grill me to clarify requirements” or “Use SLD resume to list interrupted tasks”. The updated PRD library includes the interview. Small edits skip the production sequence. Hooks check recognized operations only and cannot establish consent or interpret arbitrary scripts.

See [recovery instructions](plugins/sld/skills/sld/runtime.md) for checkpoints and decision records. Use status in the original chat. Use resume ID in a new chat with the same working directory and SLD_HOME. Take over only after the original session stops. Legacy manual transfers use separate checkpoint-prd and checkpoint-design files. See the 0.12.0 section for automatic synchronization. Permissions and verification receipts do not transfer. Clients without scripts use a text handoff.

### Optional Codex Windows alerts

Off by default. Review all eight hooks and check [model request event support](https://learn.chatgpt.com/docs/hooks). Use the same SLD_HOME and the installed plugin version directory containing hooks and skills. You can paste this into Codex.

```text
Locate my active SLD plugin. Check all eight Codex hooks and leave trust decisions to me. Start the Windows watcher in the same SLD_HOME, verify its heartbeat and show me how to stop it. Do not change sources or upload records.
```

```powershell
node hooks/monitor.mjs test
node hooks/monitor.mjs on 180
node hooks/monitor.mjs status
```

Stop with `node hooks/monitor.mjs off`. Restart manually after reboot. Test sends a sound and a notification. The watcher checks every ten seconds. On replaces the previous watcher. At least two failed attempts in the same turn trigger a warning after three minutes, repeated at ten. One long request triggers a check-only alert at ten minutes. Choose 30–3600 seconds for the first threshold. The later threshold is the larger of 600 seconds and twice the first.

Only active SLD tasks emit signals. Waiting for user input, permission or sample review suppresses alerts. Missing events, sleep and muted notifications can prevent alerts. UI reconnects, tool stalls and ordinary chats may go undetected. No automatic replay, model calls or prompt/error body logging. Simulated events were tested. Verify real disconnections and notifications on the target desktop.

## Optional reading plan

The PRD entry selects guides through `SKILL.md`. A PRD repository can declare mandatory reading in `sld-plan.json` using `base`, `packs.board`, `packs.document` and `packs.review`. The AI can select new Markdown guides with `add doc` without a plugin release. Hooks only verify registered documents and plan entries.

Add `sld-plan.json` to the root of your design repository. The example below loads a general guide, selects specific sections for extension work, and adds a checklist for review. Replace the paths with files from your repository.

```json
{
  "base": ["guide.md"],
  "packs": {
    "extend": [["layout.md", [1, 3]]],
    "review": ["checklist.md"]
  }
}
```

Section numbers start at 1 and follow Markdown level-two headings (`## `). SLD also returns the text before the first such heading. Supported modules are `concept`, `extend`, `platform`, `ui`, `figma`, `component`, `assets`, `interaction`, and `review`. Loading stops if a required file or section is missing. The public library has a built-in plan for its public documents. Other repositories without a plan start with `AGENTS.md`.

## Updates and privacy

- Outside Doubao, each new task checks the default branch again. Active tasks keep the same source and commit. Plugin and library updates are independent.
- Local data lives in `%USERPROFILE%\Documents\Codex\SLD-User` on Windows and `~/.local/share/selflearningdesign` elsewhere. Set `SLD_HOME` to an absolute path to use another personal directory.
- New adapters default to `clients/<installer-argument>` under that directory. Claude uses `claude` and Gemini CLI uses `gemini`. To reuse an approved source, configure it in the new client or explicitly set that process’s `SLD_HOME` to an existing profile directory. A system-wide override affects multiple clients.
- Your machine retains shallow Git objects, document snapshots, and task records. Keep this directory out of shared projects, public repositories, and installation packages. Revoking GitHub access does not erase downloaded copies. Document excerpts enter the current AI conversation. Use only approved clients and grant access only to trusted people.
- Hooks cover recognized Figma, FigJam, and image generation calls. Read-only detection uses heuristics. It cannot constrain arbitrary scripts or prove the model understood each rule. Check results manually if tool names change or hooks are disabled or time out.

## Tests

Run `node --test` in the repository root. Tests use temporary directories and simulated events. After editing the shared code, run `node adapters/build.mjs` to sync the Claude and Gemini packages, then `node adapters/build.mjs --check` to detect drift.

Version 0.9.0 tests private sync with a simulated GitHub API, including conflicts and lost receipts. Tests also cover Doubao personal projects, routing and update protection. Local project recognition was checked with dbx 1.0.4. Upload and signed-in sessions on actual devices remain unverified.

## License

The plugin code, installers, skills, and documentation in this repository are licensed under the [GNU General Public License, version 3 only](LICENSE) (`GPL-3.0-only`).

- Running the plugin, privately modifying it, or using it within your organization does not by itself require publishing your source code.
- When distributing a modified work covered by the GPL, license it under GPLv3, retain the applicable notices, identify the changes and their dates, and include the license. When distributing object code, provide recipients with the corresponding source or a compliant way to obtain it under Section 6.
- Independent designs do not automatically fall under the GPL just because you used SLD. Connected libraries and third-party assets retain their own licenses.
