# Welcome page

The Welcome page runs on a fresh local installation to help you verify an agent, optionally import existing projects and conversations, and connect the mobile app. Only one ready agent is required to start.

- Reopen it anytime from **Settings → About → Welcome page → Open**.
- To import more projects later, open **Settings → Projects → Import projects and their threads**. It scans the environment shown there and opens the full project list; pick another environment in Settings to import from it.
- To import conversations from every folder at once, choose **Settings → Projects → Import conversations**. It lists the folders that have Claude Code, Codex, or Pi conversations; check a folder to import all of its conversations, or open it to pick some. A folder that is not a project yet becomes one.
- To pick individual conversations, open a project in **Settings → Projects** and choose **Import conversations** next to its checkout. It lists Claude Code, Codex, Pi, and Gemini CLI conversations from that folder that are not imported yet, newest first; check the ones you want. Conversations you pick appear in Active. Gemini CLI conversations bring their messages only and continue with the project's default agent (Claude by default), like a [portable handoff](./portable-handoffs.md).

## Agents

CajuCode lists detected agents first (ready ones on top), followed by **Add more agents** for all other supported providers:

- **Turn on**: Enables a disabled provider and checks its install and sign-in status.
- **Claude Code**: **Install** or **Sign in** opens a setup terminal using the vendor's installer (so **Update now** keeps working in Settings).
- **Codex**: **Set up** offers ChatGPT sign-in or your existing Codex CLI.
- **Outdated or other agents**: **Update** or selecting the agent opens its page in **Settings → Providers**. **Browse** opens the ACP Registry.
- **Desktop CLI**: Click **Add to PATH** if the `cajucode` command isn't yet on your shell `PATH`.

Click **Start** once at least one agent is ready, or **Start without an agent** to enter the app immediately (checked projects still import).

## Phone

Select **Set up** to scan the QR code for iOS or Android, then pair with a code from **Settings → Sharing & access**.

## Projects and conversation import

CajuCode scans directories used by Claude Code, Codex, and Pi (turn on Pi under **Add more agents** to include Pi sessions).

- Git repositories active in the last 30 days with at least three conversations are pre-selected (excluding already-added projects, Codex scratch directories, and `Downloads`). Use **Review all** to customize the selection.
- Each selected project's most recent conversations are imported so you can continue them in CajuCode.

### Import limits

Conversation import is best-effort:

- Keeps the first user prompt and the most recent visible user/assistant messages (up to 200 messages total), omitting tool activity and attachments.
- Skips malformed/empty sessions, files over 4 GiB, sessions over 32 MiB of kept text/metadata, or sessions with over 100,000 records.
- Each import pass reads up to 100 conversations and 4 GiB per project. **Settings → Projects → Import conversations** keeps going until a folder has nothing left; from the Welcome page, select the project again in **Review all** to continue a larger batch. Already-imported conversations are skipped.
