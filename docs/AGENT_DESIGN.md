# Agent design

Where the pet is going: from an animated desktop character to an interactive
companion that talks, remembers and helps, with Claude, ChatGPT, DeepSeek or
a local model behind her voice. This document is the plan; the progress
ledger ([PROGRESS.md](PROGRESS.md)) tracks what is done.

## Goal, and what it is not

**Goal:** an embodied character with a mind of her own. The language model
is one replaceable part of that mind: the part that writes words and makes
plans.

**Not a chat wrapper.** The test:

1. With the model switched off she is still alive and consistent: she has
   moods, she remembers you, she reacts, and she speaks in her own scripted
   voice.
2. Switching Claude for DeepSeek changes how clever she is, not who she is.
   Persona, mood, memory and body belong to the pet, not to the provider.
3. The model never moves the body directly. It asks; the body decides how and
   when.

## Principles

- **Local first, private by default.** Memory, mood and perception stay on the
  user's machine. Nothing is sent to a provider until the user agrees to that
  destination (provider and address) by name; a key is needed where the
  provider takes one. Endpoint locality is not inference locality: a model
  server on loopback may still forward chats, so no provider is treated as
  local inference (`electron/companion-consent.cjs`).
- **Two speeds of mind.** The 60 fps fast mind (today's brain) never waits on
  the network. The slow mind runs asynchronously and can take seconds.
- **Cheap by default.** Most of what she does needs no model call. Calls that
  are made are capped: 6 a minute and 200 a day (in memory, reset when the app
  restarts), one at a time, replies at most 2048 tokens and 256 KB. There is
  no money-based budget (the app does not know prices).
- **Extensible through registries**, like moves and characters today:
  providers, tools, perception sources and personas are all plugins.

## Architecture

```
            ┌──────────────────────────── slow mind ─────────────────────────────┐
            │  Mind (interface)                                                    │
 events ──► │    ScriptedMind   (offline, rule-based — Phase 1)                   │
 state  ──► │    RemoteMind     (model in the main process — Phase 2, started)    │
 memory ──► │  → returns intents: say, act, express, remember, forget             │
            └────────────────────────────────┬────────────────────────────────────┘
                                             │ intents (validated, expiring)
 EventBus ◄── brain / input / perception     ▼
            ┌──────────────────────────── IntentQueue ────────────────────────────┐
            │  carries out each intent when the body can: not while dragged,      │
            │  falling or mid-dance; drops ones that have gone stale             │
            └────────────────────────────────┬────────────────────────────────────┘
                                             ▼
            fast mind: Brain (states, reflexes, habits) → Animator → Avatar
                         ▲
            InnerState ──┘ mood, energy, boredom, affinity bias her habits and lines
```

| Component | Where | Responsibility |
| --- | --- | --- |
| `EventBus` | `agent/event-bus.js` | Typed events from the brain, chat and (later) perception, plus `bored`, which the agent raises itself when she has been ignored for long. Everything the agent learns arrives here. |
| `InnerState` | `agent/inner-state.js` | Mood (valence), energy, boredom and affinity. Changes with events and time, with no model involved. Biases habits, expressions and line choice; describes itself for prompts. |
| `MemoryStore` | `agent/memory.js` | Recent episodes (capped log) and facts about the user. Saved through the host; the user can view and clear it. |
| `Intents` / `IntentQueue` | `agent/intents.js` | The only way a mind affects the world. Validated against the move registry, expires when stale, waits for the body. |
| `Mind` | `agent/minds/` | `respond(message, context) → intents`, and `react(event, context) → intents`. ScriptedMind offline; RemoteMind asks a model through the host (`respond` takes an abort signal). |
| `Agent` | `agent/agent.js` | Wires the parts together, persists state, shows "thinking" while a mind works. |
| Chat input | `app/chat-input.js` | "Talk to her" from the menu, or the global shortcut (`chatShortcut` setting), opens a text box at her feet. |
| Persistence | host `loadAgentState` / `saveAgentState` | `agent.json` in the user-data folder (Electron), `localStorage` (browser). |

### Intents

```js
{ type: 'say', text, mood? }          // speech bubble (later TTS + lip-sync)
{ type: 'act', move }                 // any registered state move by name
{ type: 'express', meaning }          // body language by meaning: 'agree', 'happy', 'confused', …
{ type: 'remember', key, value }      // a fact about the user
{ type: 'forget', key }
```

`express` is how a model asks for body language without knowing move names:
moves carry `meanings` tags in the registry (`wave` → greet, `nod` → agree,
`shrug` → unsure, …) and the queue picks a fitting move.

### Inner state

Each value is 0..1 and drifts back toward a resting level.

| Value | Goes up when | Goes down when | Shows as |
| --- | --- | --- | --- |
| mood | petted, talked to kindly, dancing | dropped from high, ignored for long | joy / smug lines, cheerful habits |
| energy | after a nap, mornings | late at night, after dances | sleepy habits, yawns |
| boredom | nothing happens | anything happens | looking around, peeking, chatter; at 0.75 she speaks up (see below) |
| affinity | every friendly interaction (slowly) | — (does not decay) | warmer lines, greetings by name |

### Speaking up when ignored

When boredom reaches 0.75 (about six minutes of nothing from rest), she is
awake, free to move and speech bubbles are on, the agent raises a `bored`
event and the mind answers it like any other: `ScriptedMind` says a
`chatBored` line (with the user's name if known) or, sometimes, asks about a
favorite she was told (`chatBoredFavorite`); a sleepy pet only stretches. The
first remark comes at least 10 minutes after start-up or the last time the
user paid attention (click, pet, pick-up, message); while she stays ignored
the gap doubles (20, 40, then 60 minutes at most), so she never nags.

## Status

Phase 1 (agent core) is built: talk to her from the menu or a global
shortcut, offline; she speaks up when ignored, and her mood shows in the tray.
Phase 0 is partly done (meaning tags on every move). Phase 2 has its smallest
useful slice (2026-12-03): `RemoteMind` in the renderer, `CompanionService` in
the main process with Anthropic (Messages API) and Ollama adapters, one request
at a time with cancel / timeout / stale-reply protection, keys in `safeStorage`
(refused when no OS store), and consent per destination before any chat is
sent. Request caps (per minute and per day), bounded reply bodies, and
privacy commands ("forget everything") handled by the agent before any mind
sees them were added in the second review round. Replies are a JSON object
(`say`, `express`, `act`, `remember`) rather than tool calls; remembered
facts carry their source and go to the model as a delimited data block. No
streaming or persona cards yet; verified against a fake provider only. See
[PROGRESS.md](PROGRESS.md).

## Phases

| Phase | Scope | Done when |
| --- | --- | --- |
| **0 — body** | Meaning tags on moves; mouth shapes for lip-sync; gaze targets; more motions | A mind can ask for "agree" or "happy" and get a fitting move |
| **1 — agent core** | Event bus, inner state, memory, intent queue, ScriptedMind, chat input, persistence | She answers typed messages offline, remembers facts across restarts, and mood visibly changes her behavior; unit and smoke tests cover it |
| **2 — LLM** | Provider adapters (Anthropic, OpenAI, DeepSeek, Ollama) in the **main process**; keys in `safeStorage`; persona cards per character; intents as tool calls; streamed speech; budget caps; ScriptedMind as offline fallback | Same conversation works on any provider and offline, with the same personality |
| **3 — awareness** | Opt-in perception (active app, idle time, calendar); proactive remarks with a quiet switch; memory summarized while idle; retrieval into prompts | She notices context and brings up things you told her days ago |
| **4 — voice and tools** | Speech-to-text and text-to-speech with visemes driving mouth morphs; MCP tool plugins (timers, reminders, notes) with permission prompts | Spoken conversation; she can set a reminder when asked |

## Security and privacy

- Provider calls run in the main process. The renderer never sees API keys
  and cannot reach the network (CSP plus a session-wide guard that also
  closes WebRTC: `electron/network-guard.cjs`, checked by
  `test/electron-egress.mjs`).
- Privacy commands typed in chat are carried out by the agent itself
  (`agent/privacy-commands.js`), never sent to a mind or provider.
- Memory goes to a model as data, not instructions: a `<pet_memory>` block of
  JSON lines with each fact's source. The structure cannot be broken by a
  fact; the model can still be influenced by what a fact says, so notes the
  model wrote itself are marked as such.
- Memory and transcripts are plain local files the user can open, edit and
  delete from the menu. Nothing is uploaded except the prompt of a call the
  user enabled.
- Perception sources are off until switched on one by one.
- Tools that act on the system ask first, every time, unless the user
  explicitly allows that tool.
- Persona cards and lines are original writing; no quoting of games or shows.

## Open questions

- Prompt budget: how much memory and state per call, and summarizing policy.
- Streaming speech vs. whole replies (bubble length, interruption).
- Whether some minds should run in a worker (local models in the browser).
