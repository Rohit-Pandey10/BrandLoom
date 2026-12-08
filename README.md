# BrandLoom ⚡

> **Adaptive Socratic Brand Architect & Design Token Synthesizer**  
> Formulate defensible positioning, verbal identity, vector assets, and production-ready design tokens powered by Groq & Google Gemini.

---

## 🚀 Overview

Founders often struggle to articulate their brand identity, settling for generic copy, safe aesthetics, and cookie-cutter templates. **BrandLoom** replaces generic questionnaires with an un-templated **Socratic Brand Interviewer** and an editorial brand studio:

1. **Instant Static Sample Preview:** Jump straight into a complete brand monograph for **"Blister & Beam"** (wood-fired sourdough) with 1 click — zero backend API calls, zero LLM tokens, and exempt from the 2-run guest limit.
2. **Strategic Refinement Gate:** Evaluates raw founder inputs, rejects gibberish/spam, and formulates 2 contrasting commercial directions tailored to the premise.
3. **Adaptive 7-Question Socratic Discovery Engine:** Generates seven category-specific strategic questions with dynamic stage labels and high-signal choices grounded in real commercial trade-offs.
4. **Brand Kit & Monograph Synthesis:** Distills the discovery transcript into a structured, 5-tab brand studio:
   - **Brand Strategy:** Mission, Anti-Hero Villain, Core Value Proposition, Differentiator ("Onlyness Test"), and **SWOT Analysis**.
   - **Visual Identity:** Generated **SVG Logo System**, contrast-checked color palettes (warm cream & parchment canvases for food/CPG; dark mode reserved for developer tooling), strict two-font Google Fonts pairing, and **Packaging & Signage Mockups**.
   - **Voice & Messaging:** Brand archetype, tone adjectives, dos & don'ts, signature lexicon, manifesto, hero headlines, elevator pitch, and social hooks.
   - **Website Simulator:** Interactive desktop & mobile viewport preview with zero horizontal overflow.
   - **Assets & Exports:** One-click downloads for **SVG logos**, **SVG color palettes**, **CSS design tokens**, **JSON brand kit contracts**, **Print/PDF Brand Dossier** (`@media print`), and **AI Builder Master Prompts** (for Lovable, Bolt.new, v0, Google Antigravity, and ChatGPT/Claude).

---

## 🛠️ Tech Stack

- **Frontend:** React 18, Vite, Tailwind CSS, Framer Motion, bespoke Aceternity UI components (`BentoGrid`, `FlipWords`, `CardSpotlight`, `BackgroundLines`, `TextGenerateEffect`), Lucide React, `clsx`, `tailwind-merge`, Google Fonts API.
- **Backend:** Node.js, Express, MongoDB Atlas (Mongoose), JWT, Google OAuth 2.0 (`google-auth-library`).
- **LLM Engine:** Groq SDK (`GROQ_MODEL` override → `llama-3.3-70b-versatile` → `llama-3.1-8b-instant`) with automatic failover to Google Gemini SDK (`@google/genai`, default `gemini-2.5-flash`).
- **Data Contracts:** TypeScript interfaces (`client/src/types/brand.ts`) & structured JSON schemas.

---

## ⚡ Local Quickstart

### 1. Install Dependencies

```bash
# Install root, server, and client dependencies
npm run install:all
```

### 2. Configure Environment

Copy `server/.env.example` to `server/.env` and fill in your values:

```bash
cp server/.env.example server/.env
```

*(Note: `server/.env.example` includes database and auth variables in addition to LLM keys. If no LLM keys are supplied, BrandLoom automatically falls back to domain-adaptive mock engines for offline demos.)*

### 3. Run Development Servers

```bash
npm run dev
```

- **Client:** `http://localhost:5173`
- **Backend:** `http://localhost:5001`

### 4. Run Automated Tests

```bash
npm test
```

Runs the restaurant and denim brand synthesis verification flows (`scripts/test-restaurant-flow.js` and `scripts/test-jeans-flow.js`) to validate category purity and palette/token constraints.

---

## 🔐 Environment Variables

Configure these in `server/.env` locally or in **Vercel Project Settings → Environment Variables**:

| Variable | Required? | Category | Description & Example |
| :--- | :---: | :---: | :--- |
| `GROQ_API_KEY` | **Recommended** | LLM Engine | Groq API key for fast Socratic discovery & synthesis ([console.groq.com](https://console.groq.com)). `gsk_...` |
| `GROQ_MODEL` | Optional | LLM Engine | Preferred Groq model ID override. Falls back to `llama-3.3-70b-versatile`, then `llama-3.1-8b-instant`. |
| `LLM_PROVIDER` | Optional | LLM Engine | Primary provider (`groq` or `gemini`). Default: `groq`. |
| `GEMINI_API_KEY` | Optional | LLM Engine | Google Gemini API key for fallback/primary requests ([aistudio.google.com](https://aistudio.google.com)). `AIzaSy...` |
| `GEMINI_MODEL` | Optional | LLM Engine | Gemini model ID. Default: `gemini-2.5-flash`. |
| `MONGODB_URI` | **Recommended** | Database | MongoDB Atlas connection string for persisting user accounts and saved brand kits. |
| `JWT_SECRET` | **Required** | Auth | Secret key used to sign JWT auth tokens. |
| `CLIENT_URL` | Optional | CORS | Frontend origin URL (default `http://localhost:5173`; `*.vercel.app` origins are accepted on Vercel). |
| `GOOGLE_CLIENT_ID` | Optional | OAuth | Google OAuth 2.0 Client ID for ID-token verification on Google Sign-In. |
| `VITE_GOOGLE_CLIENT_ID` | Optional | Client OAuth | Client-side Google OAuth Client ID (same value as `GOOGLE_CLIENT_ID`). |
| `VITE_API_URL` | Optional | Client API | Base API URL. Leave empty on Vercel to use same-origin `/api`. |

> **Auth Note:** Local email/password registration and login enforce `@gmail.com` addresses; Google Sign-In is also supported via OAuth ID tokens.

---

## 🌐 Deploying to Vercel

BrandLoom is pre-configured for full-stack deployment on Vercel using `vercel.json` and the serverless entry point at `api/index.js`.

### Option A: Vercel CLI

```bash
npm install -g vercel
vercel
```

### Option B: Vercel Dashboard

1. Push your repository to GitHub / GitLab / Bitbucket.
2. Open [Vercel Dashboard](https://vercel.com/new) → **Import Project**.
3. Configure Project Settings:
   - **Framework Preset:** Vite
   - **Root Directory:** `./`
   - **Build Command:** `cd client && npm run build`
   - **Output Directory:** `client/dist`
4. Add your **Environment Variables** from the table above.
5. Click **Deploy**.

---

## 📁 Project Structure

```text
BrandLoom/
├── api/                 # Vercel serverless entry point (api/index.js)
├── client/              # React + Vite + Tailwind editorial frontend
│   ├── public/          # Editorial imagery, favicons, OG image, SEO assets
│   └── src/
│       ├── components/  # Intake, Interview, BrandKitDashboard, UI & Aceternity primitives
│       ├── context/     # AuthContext (guest quotas, JWT, Google OAuth, brand library)
│       ├── data/        # Sample brand kit ("Blister & Beam"), mocks, domain config
│       └── utils/       # SVG logo generator, CSS/JSON/SVG/AI prompt exporters
├── server/              # Express API, LLM client (Groq + Gemini), MongoDB models
├── shared/              # Shared domain configuration
├── scripts/             # Dev runner & end-to-end flow verification scripts
├── DESIGN.md            # Editorial design system & typography specification
└── vercel.json          # Full-stack Vercel routing & build config
```

---

## 📜 License
MIT License — see LICENSE for details.
Copyright © 2026 Rosander0, Rohit-Pandey10, Vignesh-Nair07, Shauryajainit.

MIT License — see [LICENSE](./LICENSE) for details.  
Copyright © 2026 Rosander0, Rohit-Pandey10, Vignesh-Nair07, Shauryajainit.
