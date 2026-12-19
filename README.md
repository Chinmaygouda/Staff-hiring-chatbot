# Aster HR Hiring Assistant

Aster collects HR hiring requirements in a multi-turn chat, validates the completed request, asks for confirmation, and submits it to a local mock ATS endpoint.

## Run locally

Requirements: Node.js 20.9 or newer and pnpm.

```powershell
pnpm install
Copy-Item .env.example .env.local
pnpm dev
```

Add one or more provider keys to `.env.local`, then restart the dev server:

```dotenv
GROQ_API_KEY=your_groq_key
GEMINI_API_KEY=your_gemini_key
NVIDIA_API_KEY=your_nvidia_key
```

The app tries configured providers in this order: Groq, Gemini, then NVIDIA. On the first app load with configured keys, it checks each provider's model catalog, filters to compatible text models, and automatically chooses a model for each provider. The catalog is saved in `.cache/provider-model-catalog.json`; it stores model IDs and one-way key fingerprints, never the API keys. On later starts, a successful catalog is reused while its key fingerprint matches; changing a key triggers discovery for that provider again. Failed catalog checks are not cached, so a later start can retry. If a provider changes its catalog or permissions without a key change, remove the cache file to request a fresh check.

The **AI provider** panel shows the available model IDs and each provider's automatically selected model. It does not let users choose a provider or model. During chat, if the selected model/provider fails, Aster tries the next configured provider. If no key is configured, chat requests explain how to configure one.

Provider keys are read only by server code. Do not add a `NEXT_PUBLIC_` prefix or commit `.env.local`. `.env.example` contains placeholders only.

## HR request flow

The assistant collects:

- Hiring area: Teaching, Marketing, Admin, or IT Support
- Experience range, qualification, eligibility criteria, shift, and location
- Salary band and joining timeline

It also asks whether there are any other requirements. These freeform criteria are kept with the request in browser history and included in its printable summary. The assessment's documented ATS payload contains only `role`, `domain`, `experience_years`, `qualification`, `location`, and `joining_timeline`; eligibility, shift, salary, and extra criteria are deliberately not sent as unsupported fields. The assistant makes this distinction clear before confirmation.

The assistant waits for explicit confirmation before submitting. `POST /api/v1/erp/hr/requisitions` is implemented as a local mock for the assessment; it strictly validates the documented payload and returns a mock requisition ID. It does not contact or persist data to an external ATS. After the request is complete, use **Print / Save PDF** and choose the browser's **Save as PDF** option to create a formatted summary without the conversation transcript. Contextual quick-reply chips send the selected answer as a chat message; answers can also be typed normally.

## Conversation history and privacy

Chat history is stored in this browser's local storage so it survives refreshes and restarting the app. The History list lets you reopen or delete conversations. Browser storage is device- and browser-specific; it is not synchronized to a server. API keys are never stored with chat history.

When chat is used, the conversation is sent to whichever configured external AI provider handles the request. Avoid entering sensitive personal information that is not needed for the hiring request.

## API endpoints

- `POST /api/chat` — extracts hiring details, asks the next required question, or returns a submit action after confirmation.
- `GET /api/providers/status` — checks provider catalogs and reports compatible model IDs and automatic selections; it never returns API keys or key fingerprints.
- `POST /api/v1/erp/hr/requisitions` — validates and accepts a request in the local mock ATS.

## Validation

```powershell
pnpm test
pnpm lint
pnpm build
```
