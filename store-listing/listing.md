# Chrome Web Store listing copy

## Name
Vivaldi AI Panel

## Short description (132 chars max)
A stylish side-panel AI chat for REACH Subscription, Codex, Devin and Cohere — streaming, themes, page context.

## Detailed description
Four AI providers. One stylish panel.

Vivaldi AI Panel puts a glass-neon chat surface in your browser's side panel and connects it to the AI tools you already use:

• REACH Subscription — sign in with your subscription and chat on the full REACH model catalog, with streaming answers and automatic fallback if an upstream provider hiccups
• Codex & Devin — chat through the secure local bridge using your existing CLI sign-ins, with live model catalogs
• Cohere — bring your own API key, models load dynamically

Designed for Vivaldi:
• Eight animated themes — aurora, ember, violet, mint, daylight, frost, paper, and a trippy checkerboard high-contrast mode
• Six-layer ambient background: drifting nebula mesh, architectural grid, sweeping light beams, aurora orbs, film grain — with a reduce-motion switch
• Boxy Vivaldi geometry, slim bottom composer, streaming cursor

Useful in real browsing:
• Attach the current page as context or summarize it in one click
• Markdown rendering with code blocks
• Keyboard-first composer (Enter sends, Shift+Enter newline)

Privacy-first architecture: keys stay in your browser profile, subscription tokens stay in the local bridge on 127.0.0.1. No analytics, no tracking, no remote code. Open source: https://github.com/falabellamichael/vivaldi-ai-panel

## Category
Productivity

## Permission justifications (paste into the privacy tab)
• storage: remembers your theme, provider choice and settings locally
• sidePanel: the extension is a side panel
• tabs / activeTab / scripting: only used when you click "Attach page" or "Summarize page" to read the current page's text into the chat as context — never in the background, never without the click
• host permissions (signalreach.ca / 192-102-139-28.sslip.io): REACH subscription sign-in and chat API
• host permission (api.cohere.com): Cohere chat API with your own key
• host permissions (127.0.0.1 / localhost): the local bridge that connects Codex/Devin CLIs; it only listens on loopback
• optional http/https hosts: REACH deployments can be self-hosted; the panel asks before connecting anywhere new

## Data use answers
• Does not collect or transmit user data to any third party beyond the AI providers the user explicitly connects
• No data sold, no data used for unrelated purposes, no creditworthiness use
