# AI Interview Coach

A browser-based mock-interview coach for aspiring junior and mid-level software engineers. Pick the topics you want to practise, and a virtual interviewer asks questions out loud, listens to your spoken answers, follows up, gives hints and feedback, and ends with an overall review. A live transcript runs alongside, and you can type an answer instead of speaking at any time.

Speech-to-text, the LLM and text-to-speech all run through [Inworld](https://inworld.ai)'s APIs.

## Requirements

- Node.js 22 or newer (developed on Node 26)
- An Inworld API key
- A browser with microphone access (Chrome, Edge or Firefox)

## Setup

```sh
npm install
```

Create a `.env` file in the project root (`.env.dev` also works):

```sh
# Required: the Base64 key from the Inworld portal, pasted as-is
INWORLD_API_KEY=your-base64-key

# Optional
INWORLD_LLM_MODEL=openai/gpt-4o-mini   # any model Inworld's chat completions API supports
INWORLD_VOICE=Dennis                   # Inworld TTS voice id
PORT=3000
```

## Run

```sh
npm start
```

Open http://localhost:3000, pick one or more topics, choose Junior or Mid, and press **Start interview**. Tap the mic to start answering, then tap it again when you're done. Press **End session** for spoken feedback on the whole interview.

## Test

```sh
npm test
```

The tests use `node:test` with stubbed Inworld calls, so they need neither a key nor a network connection.

## Notes

- Sessions are kept in memory. Restarting the server ends every interview in progress, and the page sends you back to setup.
- This is a prototype: there's no database, authentication or rate limiting.
