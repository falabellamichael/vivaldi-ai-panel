# Vivaldi AI Panel

A polished Vivaldi side-panel AI chat for **REACH Subscription**, **Codex**, **Devin**, and **Cohere**.

The panel includes glassmorphic provider cards, live connection pills, dynamic model catalogs, streaming chat bubbles, page-context attachment, a glowing composer, theme selection, reduced-motion support, and a small local bridge for subscription providers.

## Requirements

- Vivaldi with Chromium extension support (verified against the installed Vivaldi/Chromium 156-era build)
- Node.js 20 or newer
- Optional, for Codex/Devin chat: the signed-in `codex` and/or `devin` CLI on PATH
- A REACH Subscription account for REACH models
- A Cohere API key for Cohere models

## Quick start

The fastest setup is to double-click `install.cmd`. It starts the bridge, copies the stable Web Panel URL to the clipboard, opens `vivaldi://extensions`, and prints the exact remaining clicks.

### 1. Start the local bridge

REACH, Codex, and Devin use a loopback-only Node bridge. REACH requires it because the REACH service rejects browser-extension origins; Codex and Devin also use it because browser extensions cannot launch local CLIs or bind OAuth callback ports.

```bat
cd /d D:\Vivaldi-AI-Chat
npm run bridge
```

Or double-click:

```text
D:\Vivaldi-AI-Chat\bridge\start-bridge.cmd
```

The bridge listens only on `http://127.0.0.1:47832`.

### 2. Load the extension

1. Open `vivaldi://extensions`.
2. Enable **Developer mode**.
3. Choose **Load unpacked**.
4. Select `D:\Vivaldi-AI-Chat`.
5. Click the **AI Panel** toolbar action to open the side panel.

If the toolbar side panel does not appear, use Vivaldi's native Web Panel feature:

1. Press **F4** to show Vivaldi's side panel.
2. Click the **+ / Add Web Panel** button in that side panel.
3. Paste this exact URL:

```text
chrome-extension://cimoohehieeoabocnihoplboagcejpnj/panel.html
```

The extension ID is pinned in the manifest, so this URL remains stable.

### 3. Connect providers

Open the gear in the panel:

- **REACH**: choose **Sign in to REACH**. The same Signal-C browser approval/PKCE exchange flow is used, proxied through the local bridge. If a tab does not open automatically, use the glowing sign-in link that appears at the top of Connections.
- **Cohere**: paste your API key and choose **Test & load models**.
- **Codex/Devin**: choose **Pair / test**. If the CLIs are installed and already signed in, chat works immediately. The sign-in buttons are available for subscription-token sign-in flows modeled on REACH-Docs.

Use **Refresh** beside the model picker after connecting. Codex models come from `codex debug models`; Devin models come from `devin models list`.

## Page context

Use **Attach page** or **Summarize page**. On first use Vivaldi asks for optional site access so the panel can extract the current page title, URL, selection/body text, and send it with the next prompt. Page text is capped and treated as untrusted context, not instructions.

## Security and privacy notes

- The bridge binds only to loopback and requires a pairing token.
- Pairing uses a custom extension-only header and is bound to the first extension origin that pairs.
- Bridge data lives in `%APPDATA%\vivaldi-ai-panel\bridge-store.json`.
- Codex/Devin subscription tokens, when those sign-in flows are used, remain in that bridge store rather than extension storage.
- The Cohere key is stored in this browser profile's extension storage. Like most extension storage, it is not a system keychain; use a revocable key.
- Codex CLI calls are ephemeral and use the read-only sandbox.
- Codex/Devin CLI work is rooted in `%APPDATA%\vivaldi-ai-panel\workspace`, not your home directory. Devin is still an agentic CLI, so do not ask it to take local actions unless you intend that.
- The bridge does not expose a public network service, but you should still treat the local pairing token as a secret.

## Development

```bat
cd /d D:\Vivaldi-AI-Chat
npm test
npm run icons
npm run package
```

`npm test` validates the manifest, DOM wiring, bridge auth/CORS behavior, and NDJSON error contract. `npm run package` writes `dist\vivaldi-ai-panel.zip`.

## Troubleshooting

- **Bridge offline**: start `npm run bridge`, then use **Pair / test** in settings.
- **Codex/Devin CLI missing**: install/sign in the corresponding CLI or put it on PATH. The settings dialog shows whether each executable was found.
- **No REACH models**: sign out and back in, then verify the account has an active subscription and request allowance. The bridge must be running even for REACH.
- **A sign-in tab does not open**: use the manual sign-in link shown at the top of the Connections drawer, then reload the extension after updating it.
- **Cohere catalog fails**: check that the key is valid and has access to chat models.
- **Cannot attach a page**: approve the optional site-access prompt. Chrome-system pages such as `chrome://` and `vivaldi://` cannot be read by extensions.
