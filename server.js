import { existsSync } from 'node:fs';
import { createApp } from './src/app.js';
import { createInworldClient } from './src/inworld.js';

for (const file of ['.env', '.env.dev']) {
  if (existsSync(file)) process.loadEnvFile(file);
}

const apiKey = process.env.INWORLD_API_KEY;
if (!apiKey) {
  console.error('INWORLD_API_KEY is not set. Add it to .env (see README).');
  process.exit(1);
}

const ai = createInworldClient({
  apiKey,
  llmModel: process.env.INWORLD_LLM_MODEL || 'openai/gpt-4o-mini',
  voice: process.env.INWORLD_VOICE || 'Dennis',
});

const port = Number(process.env.PORT) || 3000;
createApp({ ai }).listen(port, () => {
  console.log(`Interview coach running at http://localhost:${port}`);
});
