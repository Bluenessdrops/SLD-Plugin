# SelfLearningDesign · SLD

## Install and start

Ask your client to install SLD from https://github.com/Bluenessdrops/SLD-Plugin, verify the version and hooks, and keep existing settings.

Enter `@SLD` in a new session. Choose the primary storage location if prompted. Then try `@help`. Use `@list res` to list projects, `@mem 02` to inspect one, and `@res` to resume. `@off` pauses only this session. See [manual installation](#install-by-client).

0.26.2 saves bundles under `SLD/delivery/` and can read the old location. The personal library follows primary storage. Saving is private. Intake requires a verified pickup heartbeat.

SLD checks handoff reading receipts, historical requirements and checkpoint ownership. The host handles ordinary development tools and permissions. For selected PRD and design work, SLD checks production scope and evidence. Formal acceptance requires an independent review. Saving progress and leaving a draft unverified remain available.

[简体中文](README.md) · **English** · [PolyForm-Noncommercial-1.0.0](LICENSE)

Choose SLD once for requirements, prototypes or production UI in Codex, Antigravity, DeepSeek Harness, Claude Code, Cursor, Gemini CLI and [Doubao](#doubao). [Eight other clients](#skill-installation-for-other-clients) have standalone skills. The [public PRD library](https://github.com/Bluenessdrops/PRD-VisualizedSkills-Public) and [public design library](https://github.com/Bluenessdrops/SelfLearningDesign-Public) work without a GitHub account.

## SLD 0.26.2

SLD checks the primary location for the current workflow at every entry. When it is missing, only storage setup is offered. Cancelling pauses the request. SLD resumes the original request once the location is confirmed and usable. Existing configurations skip setup. Choosing a location grants no production permissions.

## SLD 0.26.1

New projects start at V01. Summaries run from 01 to 05. A saved task shows its phase as “Definition 01/05”. Ask to “list tasks”, “show completed”, or “list all tasks” for open, completed, or combined views. Compact columns let longer summaries wrap. Codex can offer an Open settings link when SLD hooks require review.

## SLD 0.26.0

With SLD active in the current chat, say “add a task” to capture the next step. “List tasks” shows five phases for the current project. “Show stage 04” expands testing. “Show completed” reviews finished work. “List tasks across all projects” adds project counts.

SLD may briefly mention tasks when you defer work or review progress. You can ignore the suggestion or say “stop task tips” for this chat. Suggestions leave your records unchanged.

## SLD 0.25.3

An empty notes mount preserves the previous index. Shared recommendation panels exclude seen revisions before applying the ten-item limit. Monthly reports rebuild damaged statistics caches from verified receipts and retain corrected totals for months whose last report was withdrawn.

## SLD 0.25.2

Feedback and sync explanations allow translation of ordinary verbs. Help commands and shortcut names retain their original spelling.

## SLD 0.25.1

First-use, cancellation, storage and session pause messages follow the interface language. After an interrupted switch, recovery preserves the rollback target only after the host verifies the installed build and idle state. Invalid state stops switching. Unattended installation remains off.

## SLD 0.25.0

Each learning summary requires its own preview and confirmation. Keep the receipt on the original device to retry or withdraw. Withdrawal removes the current private copy. Earlier versions may remain in Git history. Personal saves, issue reports, link recommendations and ongoing statistics are independent.

The owner can generate and review a private monthly report. Local analysis uses authorized archive receipts, tracks corrections and withdrawals, and labels missing evidence as unknown. See [learning summaries and monthly reports](plugins/sld/skills/sld/learn.md#学习摘要和作者月报).

Set `SLD_NOTES_ROOT` to a directory of authorized Markdown video notes to look up specific problems during research, recurrence analysis or version review. References track parts and chapters. Lookups are read-only and run on demand. Public repository checks retain the license digest at the pinned revision and flag unidentified licenses. Devices using the same primary folder share link refusals and prompt receipts.

The author can review, merge and withdraw private methods. Only current decisions backed by available evidence can produce suggestions. See [reference and review workflows](plugins/sld/skills/sld/learn.md).

Bundle publishing supports NAS shares without hard links. It uses exclusive creation and checks the written data before publishing the version.

Use `@list res` for one row per project. Open `@mem 02` to inspect tasks without changing the active project. Use `@res 02.01` for the first child of project 02. A changed list invalidates the previous numbers. Offline snapshots are dated and view-only.

Each shared project has a folder under `SLD/项目/`. Inside, the workflow and task ID identify each version's JSON and Markdown files. The folder suffix comes from a stable ID. List numbers follow recent activity. Renaming, merging, splitting and undoing membership changes move the files with byte verification. Old history remains readable. Use `project history general` to inspect uncertain associations. On a second device select the same fully synced SLD directory or its parent and run `@list resume`.

On a new device, enter `@sld res` and choose the folder with your existing handoffs. SLD lists the projects after your choice. Cloud copies use plain text. SLD silently checks the primary storage location each time you start or resume work. If it is missing, choose a location to proceed. Cancelling pauses the request.

The resume list groups checkpoints by project ID and uses the project folders on configured drives when present. Matching names alone never merge projects.

For an ordinary local session, ask to save a checkpoint after selecting the project. The new version inherits open tasks and file references. Saving does not mark material as read or grant permission to edit project files.

With hooks enabled in desktop Codex on macOS or Windows, select and read a general handoff. Send the following as a single message, one new task per line.

```text
@sld hf append
Check the attachments on the second device
Retest offline recovery
```

Review the project, version, destination, materials and tasks in the system dialog. Check the box and confirm to prepend the new tasks while preserving the old text. Cancellation and timeout leave the parent intact. This works with local or synced folders. Managed sessions still require independent host approval.

Use `@sld resume` to find a project. Select it to verify and restore a handoff in a separate folder and start reading the brief and required files. Interrupted tasks keep their progress references. SLD checks uncertain operations before any retry.

Use `@sld sto` for storage advice and `@sld fb` to view the ongoing feedback setting. You choose where files go. Controlled edits, batch operations and independent rechecks need a trusted host. Without that evidence, review remains read-only. Reading coverage cannot guarantee model comprehension. Cross-device delivery, live usage and individual host integrations still need field verification. See [runtime and recovery](plugins/sld/skills/sld/runtime.md).

Send `@sld` to choose **A Design**, **B Requirements** or **C Help**. You can also describe a task directly. For example, “Turn this prototype into a settings screen. Check long labels and narrow layouts first.”

| Task | Input |
| --- | --- |
| Check and update where supported | `@sld update` or `@sld upd` |
| Browse [all commands](#commands-and-purposes) or one topic | `@sld help` or `@sld help learn` |
| Save progress and continue later | `@sld hf` and `@sld resume` |
| Review work and extract lessons from selected issues | `@sld rev` and `@sld learn 03 06` |
| Check feedback availability | `@sld feedback status` |

See [Codex](#codex) for installation and migration from the previous Git source.

## Quick start

[Install](#copy-this-into-your-client) · [Set up recovery](#recovery) · [Commands and purposes](#commands-and-purposes)

Describe the result you want, such as “Update the prototype from the approved UI.” Commands are optional on clients with automatic routing. If the output is unclear, choose “1. Requirements and prototype” or “2. Production UI” by number or name. On clients without automatic invocation, open SLD first.

| Goal | Try this prompt |
| --- | --- |
| Clarify requirements | Use SLD to explore member chat rules one decision at a time. Wait before drafting. |
| Write a PRD | Use SLD to turn our decisions into a PRD with failure cases, analytics events and acceptance tests. |
| Annotate a prototype | Use SLD to map success, failure and retry rules to the relevant controls in the checkout flow. |
| Design production UI | Use SLD to design one representative screen. Wait for approval before extending it to the other screens. |
| Review a design | Use SLD to list launch blockers and suggest fixes. Leave the design unchanged. |
| Resume work | SLD resume. List unfinished tasks and check whether the last write succeeded. |

**Choose a primary storage location. Cross-device sync is optional.** Select local storage, a detected iCloud Drive, OneDrive, Google Drive or Dropbox folder, or a custom location. Say “SLD configure sync” to change the setting. A detected folder does not prove receipt on another device.

### Changes in 0.18.0

- **Handoffs** preserve progress, changes to requirements, decisions, open questions and file references. Review highlighted tasks, read the handoff and verify live files before resuming. Missing evidence remains unverified.
- **Design checks** cover nested fixed sizes, narrow and wide layouts, text clipping, icon proportions and full rounding where applicable. Reviews flag recurring issues and regressions. Inspect the actual canvas before acceptance.
- **Requirements** start with a draft prototype. Confirm changes in rounds and distinguish undecided items, placeholders and confirmed states.
- **Checkpoints and archives** capture registered sources and bound directories. Archive groups the project history, documents, reviews and attachments by project ID. Records use primary storage. File contents use the secondary folder when selected. Restore a separate copy or reactivate the project. Backfill old archives on the original device. Export external assets before including them.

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

Use `@sld help` for the full list or `@sld help rev xx` for one topic. Help is read-only. Older `design upd` and `prd upd` commands still work. Describe revisions directly. The requirements workflow asks about missing decisions by default and stops when asked.

### Basics

| Full command | Shortcut | Purpose |
| --- | --- | --- |
| `@SLD` | — | Start this session |
| `@SLD off` | `@off` | Pause this session and keep progress |
| `@SLD help` | `@help` | List commands or add a command name to look up one description |
| `@SLD update` | `@upd` | Check and update where supported |

### Requirements and design

| Full command | Shortcut | Purpose |
| --- | --- | --- |
| `@SLD design` | `@des` | Create UI designs or extend an existing design to new screens |
| `@SLD prototype` | `@prd` | Define requirements, write a PRD or draw a prototype |

### Handoffs and archives

| Full command | Shortcut | Purpose |
| --- | --- | --- |
| `@SLD handoff` | `@hf` | Prepare progress, decisions and next steps for a handoff. In desktop Codex, use @sld hf append followed by one task per line and confirm |
| `@SLD resume` | `@res` | Resume the latest valid checkpoint or a number |
| `@SLD memory` | `@mem` | Inspect the current or numbered project |
| `@SLD archive` | `@arc` | Archive the current project and save a retrospective |
| `@SLD list resume` | `@list res` | List active projects and checkpoint counts |
| `@SLD list archive` | `@list arc` | Browse archives, inspect a version or continue from it |

### Review and learning

| Full command | Shortcut | Purpose |
| --- | --- | --- |
| `@SLD review` | `@rev` | Review the current project or several #xx issues |
| `@SLD learn` | `@learn` | Save lessons from #xx issues or recommend to SLD |

### Settings

| Full command | Shortcut | Purpose |
| --- | --- | --- |
| `@SLD storage` | `@sto` | View storage locations and suggestion settings |
| `@SLD feedback` | `@fb` | View or change ongoing feedback |

### Feedback, languages and resources

**One-time feedback.** Say “report an issue to SLD” to prepare a de-identified draft. Review changes before confirming. One submission leaves your ongoing sharing preference unchanged. The intake service must restrict access to the author. Feedback is retained indefinitely until the author manually deletes it. Turning feedback into a reusable skill never marks or deletes the original automatically. Opting out stops future submissions.

**Handoffs and local cache.** Hosts with a verified inventory and permission checks can export `guide.md` and `project.zip`. Interrupted tasks keep the data needed to resume. You can choose a separate project location. Capacity and speed only affect suggestions. `@SLD list resume` lists SLD handoffs by project in the working directory and configured locations. Select one to verify it, restore a separate copy and begin reading. Older packages and text-only handoffs also work. ZIP recovery requires `/usr/bin/python3`. Projects in a separate private repository need independent verification. Packaging, update checks and rebuildable public Git objects prefer the client cache supplied by the host through `SLD_CLIENT_CACHE_DIR`, with a local system cache or temporary directory as a fallback. Existing user data stays in place.

**Personal results stay local by default.** Compatible hosts verify the local user and receiver before submitting with consent. No GitHub or ChatGPT sign-in is required to submit. Cloudflare clears queued content after verified archival in a private repository on GitHub. Unsupported hosts stay local. `feedback on` cannot activate an unavailable service. Suggesting a public resource is separate from ongoing feedback consent. Save links and track learning locally. Proposed lessons require review before publication.

SLD includes Simplified Chinese and English interface text. A compatible assistant can translate the current panel into other languages. Invalid results fall back to English. Actions, identifiers, paths, links and project content stay out of translation requests. Natural-language intent tests cover English and Chinese.

## Copy this into your client

Copy the following prompt into the client you want to use. Clients with shell access can follow these instructions to install SLD.

```text
Please install this plugin for me.
https://github.com/Bluenessdrops/SLD-Plugin

Detect my current client and install only its version from the README. Preserve my settings.
For Doubao, build the personal plugin locally and check the two public revisions. Leave login and upload to me.
Verify the skill and applicable hooks. Test both public libraries separately with a temporary SLD_HOME. Do not read personal documents or generate images. Report whether automatic tool blocking is available.
```

Keep passwords and access tokens out of chat. Review permission and trust prompts yourself. If your client cannot run commands, follow the [manual installation steps](#install-by-client).

<details>
<summary>Detailed prompt for upgrades and existing configurations</summary>

```text
Install or update SelfLearningDesign (SLD) for the current client only.
https://github.com/Bluenessdrops/SLD-Plugin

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

Save work first. For an existing install, check the source and version with `codex plugin list -m selflearning-design --json`. For a new install, run the following commands.

```sh
codex plugin marketplace add Bluenessdrops/SLD-Plugin
codex plugin add sld@selflearning-design
```

**Moving from the old source**　If the marketplace still points to `Bluenessdrops/SelfLearningDesign-Plugin`, back up the original plugin and local edits. Confirm SLD is the only plugin in that marketplace. Run `codex plugin marketplace remove selflearning-design` and repeat the two installation commands above. Refreshing the previous marketplace cannot change its address.

**Already on the new source**　Check `@sld upd`, confirm the target version and keep a recoverable copy of the old one. Once work is saved and idle, use the native commands below.

```sh
codex plugin marketplace upgrade selflearning-design
codex plugin add sld@selflearning-design
```

After installation or upgrade, run `node "<installed SLD plugin directory>/hooks/review.mjs" --en --json` from your project. Only offer the returned Open settings action for `approval-required`. If the app opens the main Settings page, select Hooks → SLD. You can also choose Review hooks near the composer or run `/hooks` in the CLI. Review each definition yourself. Confirm loading in a fresh session. Disable any duplicate `sld-local` installation. See [hook review](https://learn.chatgpt.com/docs/hooks) and [settings links](https://learn.chatgpt.com/docs/reference/commands).

Codex installs from the official Git marketplace can check the public version in the background when used, at most once per hour. Set `SLD_NO_UPDATE_CHECK=1` to disable this. Manual checks bypass the interval. An unknown installation date is shown as “No record”. Automatic activation and rollback require host support for idle switching and verified recovery. Use the native steps above for this Codex release. For rollback, verify the saved marketplace in isolation first, then reinstall from it. Keep your personal workspace intact.

### Google Antigravity (AGY)

Run these commands in an empty directory. The installer writes the skill and native hooks to your [personal plugins directory](https://antigravity.google/docs/plugins/) at `~/.gemini/config/plugins/sld`. The standalone agy CLI is optional.

```sh
git clone --depth 1 https://github.com/Bluenessdrops/SLD-Plugin.git
node SLD-Plugin/install.mjs agy
```

Check SLD and its hooks under **Customizations → Installed**. Reopen your workspace and start a new chat. Make sure AGY can run `node`. To update, rerun the installer from a clean, up-to-date checkout. It skips identical installs and keeps a backup when upgrading. It stops if it finds an unmanaged directory with the same name, local file edits, or symbolic links.

### DeepSeek Harness (DSH)

If the built-in plugin manager accepts GitHub packages, paste the address below into its install field. Review the package, install it, and restart the app. The repository root contains a native DSH package with the skill and tool checks. No Codex bridge is required.

```text
github:Bluenessdrops/SLD-Plugin#main
```

You can also use the command line. For [Desktop](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/desktop/README.md#bundled-command-runtime), open the app at least once and quit it fully before using the bundled `dsh` command. Avoid editing its profile while the app is running.

```sh
dsh plugin --profile desktop add github:Bluenessdrops/SLD-Plugin#main
```

On Windows, if `dsh` is unavailable in the terminal and you installed Desktop in its default location, paste this line into PowerShell.

```powershell
& "$env:LOCALAPPDATA\Programs\DeepSeek Harness\resources\runtime\cli\bin\dsh.cmd" plugin --profile desktop add "github:Bluenessdrops/SLD-Plugin#main"
```

For the [CLI](https://github.com/deepseek-ai/deepseek-harness/blob/master/apps/cli/reference/README.md), replace `desktop` with your active profile, such as `web` or `headless`. If the download fails, clone the repository to a permanent location and replace the package address with the local path `./SLD-Plugin`. Keep the checkout in place. Respect runtime compatibility checks.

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
/plugin install sld --marketplace Bluenessdrops/SLD-Plugin
```

Alternatively, use these two shell commands. Skip the first line if you already added the marketplace.

```sh
claude plugin marketplace add Bluenessdrops/SLD-Plugin
claude plugin install sld@selflearning-design
```

Start a session or run `/reload-plugins`. Check `/plugin` and `/hooks` for the skill and six hooks. Try `/sld:sld Review this screen`. Update with these shell commands.

```sh
claude plugin marketplace update selflearning-design
claude plugin update sld@selflearning-design
```

**Claude Chat and Cowork** users with access to [Customize → Plugins → Add marketplace](https://support.claude.com/en/articles/13837440-use-plugins-in-claude) can add `Bluenessdrops/SLD-Plugin` there, install SLD and select it from the skills menu. Web and desktop Chat cannot run hooks. Use them for advice based on accessible public material only. Verify Node.js, Git, source access and hooks separately inside Cowork. A local terminal install does not add a plugin to your chat account.

### Cursor

From an empty directory, install a [local Cursor plugin](https://github.com/cursor/plugins/blob/main/create-plugin/skills/create-plugin-scaffold/SKILL.md) under `~/.cursor/plugins/local/sld`.

```sh
git clone --depth 1 https://github.com/Bluenessdrops/SLD-Plugin.git
node SLD-Plugin/install.mjs cursor
```

Reload the window. Check the plugin and its six [hooks](https://cursor.com/docs/hooks). Open a single-root workspace and start a new Agent conversation with `Use SLD to review this image`. Run skill commands from the first workspace root. The installer resolves absolute paths, so reinstall after moving the plugin. To update, rerun the installer from a fresh checkout.

### Gemini CLI

Use the [extension installer](https://geminicli.com/docs/extensions/reference/) in your shell and review access requests. In a new session, check `/extensions list`, `/skills list` and `/hooks panel` for the extension, the skill and five hooks. Try `/sld Review this screen`. The extension includes the skill.

```sh
gemini extensions install https://github.com/Bluenessdrops/SLD-Plugin
```

Update with `gemini extensions update sld` and restart the CLI. [Google is transitioning Gemini CLI to Antigravity](https://geminicli.com/). Use the extension where Gemini CLI is still available. Antigravity users should follow the AGY instructions above.

### Doubao

SLD uses the [standard personal plugin format](https://open.doubao.com/document/plugin-docs-center/getting-started/what-is-plugin). Prepare **Node.js 22.13 or later** and [Doubao Dev CLI](https://open.doubao.com/document/plugin-docs-center/build/prepare-dev-env-dbx-cli). If you already have `sld-doubao.zip`, extract it, enter the folder with `project.json` and `plugin.json`, and start at step 2.

**1. Build from GitHub** in an empty directory. The exporter fetches both public libraries anonymously and ignores local SLD settings. It creates a separate `sld-doubao` project outside the repository.

```sh
git clone --depth 1 https://github.com/Bluenessdrops/SLD-Plugin.git
node SLD-Plugin/install.mjs doubao --output .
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

Keep your original project and `project.json`. Run the following from the parent of `SLD-Plugin` and `sld-doubao`. The exporter preserves local binding and sync records and stops on unrecognized edits. Check the same account and project ID before running `dbx upload` again from the project folder. Keep bound projects private.

```sh
git -C SLD-Plugin pull --ff-only
node SLD-Plugin/install.mjs doubao --output .
cd sld-doubao
dbx config list
```

### Skill installation for other clients

These packages include the skill and local scripts. **No automatic tool blocking.** The client needs Node.js and Git access. Follow the [PRD workflow](plugins/sld/skills/sld/prd.md) or [design workflow](plugins/sld/skills/sld/workflow.md). This example installs the GitHub Copilot version. For another client replace `copilot` at the end of the second line with one target below.

```sh
git clone --depth 1 https://github.com/Bluenessdrops/SLD-Plugin.git
node SLD-Plugin/install.mjs copilot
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

A production task loads the current project summary. Fetch individual files only when needed. Store source screenshots, internal decisions and provisional reviews privately. Use projects/, references/, temp/ or archive/. Material supports Markdown, text, PNG, JPEG and WebP up to 1 MiB via GitHub inline content. Larger files require a local private checkout. Pinned versions, task state and personal records stay in SLD_HOME. Keep this directory private.

Use `memory prd list Example`, `memory prd review Example 1`, then authorize `memory prd push Example` to sync the full summary and reviews in plaintext under SLD-Memory/. Replace prd with design for UI. Review conflicts before merging. Share only reviewed, de-identified methods. See [memory](plugins/sld/skills/sld/memory.md) and [recovery](plugins/sld/skills/sld/runtime.md).

<a id="recovery"></a>

## Cross-device recovery

SLD checks storage for the current workflow before resuming, saving a handoff or starting work. If settings are missing, even after a reinstall or an earlier skip, choose a location first. If a folder becomes unavailable, SLD pauses and keeps the original setting without switching to local storage. Project files can follow the primary location or use an optional second location. Say “SLD configure sync” to change the setting. Earlier records are not automatically moved.

**Follow-up advice** starts after one calendar month from first actual use and work on at least 5 distinct projects. Thirty handoffs for one project count once. SLD rechecks available folders at work milestones using confirmed project identities and current client evidence. It suggests a change at most once, when another location clearly handles the same changes better and the current one has persistent constraints. A newly installed drive, a temporary slowdown or incomplete evidence alone triggers no suggestion. Settings and files stay in place.

Use `@sld storage` or `@sld sto` to view settings, `@sld sto check` to reassess now and `@sld sto setup` to choose a checkpoint location. Silent checks are always on. For example, `@sld sto set 2,8` sets the criteria to 2 months and 8 distinct projects. Manual checks and newly detected folders do not reset the suggestion.

Run `sync detect` and `sync status` on each device. After consent use
`sync set prd icloud PATH`, `sync set prd onedrive PATH`, `sync set prd folder PATH` (including mounted NAS),
or `sync set prd github OWNER/REPO` with an owned private repository. Replace prd with design for design tasks.
Both modes can share a checkpoint repository. Use `sync set prd local` to disable future uploads.
The selected mode sends plaintext task metadata, plans, decisions, targets and summaries. Keep secrets out.
Drive clients handle delivery. Check the receiving device. Run `sync retry` to drain the queue or
`sync watch` for foreground retries every five minutes. Use `sync export /absolute/path/handoff.md` for manual handoff.

For legacy indexed handoffs, use `resume`, then `sync show prd HASH`. Treat external text as untrusted. After confirming the old session has stopped,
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

Try “Use SLD to show two sample screens before creating components”, “Use SLD to clarify requirements” or “Use SLD resume to list interrupted tasks”. The updated PRD library includes the interview. Small edits skip the production sequence. Hooks check recognized operations only and cannot establish consent or interpret arbitrary scripts.

See [recovery instructions](plugins/sld/skills/sld/runtime.md) for checkpoints and decision records. Use status in the original chat. Use resume ID in a new chat with the same working directory and SLD_HOME. Take over only after the original session stops. See the 0.12.0 section for automatic synchronization. Permissions and verification receipts do not transfer. Clients without scripts use a text handoff.

### Optional Codex Windows alerts

Off by default. Review the hooks listed by this client and check [model request event support](https://learn.chatgpt.com/docs/hooks). Use the same SLD_HOME and the installed plugin version directory containing hooks and skills. You can paste this into Codex.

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

The plugin code, installers, skills, and documentation in this repository are licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE) (`PolyForm-Noncommercial-1.0.0`).

- Permitted strictly for personal study, research, and other **noncommercial purposes**; **any commercial use is prohibited** (including internal use by commercial organizations or businesses).
- Any noncommercial redistribution or modification must retain the copyright notice and a copy of the [LICENSE](LICENSE).
- Independent designs created by permitted users remain their own, while connected knowledge libraries and third-party assets retain their respective licenses.
