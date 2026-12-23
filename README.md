# ✍️ C2 English Writing Assistant

An elite, high-precision English writing and vocabulary assistant with a modern React frontend and FastAPI backend. It is powered by modern LLM APIs (**Groq**, **OpenAI**, **OpenRouter**, or custom endpoints).

Designed specifically for writers, researchers, students, and professionals who want **C1/C2 proficiency**, syntactic elegance, and deep lexical nuance without running heavy local models.

---

## ⚡ Key Highlights

- **Zero Local GPU Requirement**: Inference is performed via high-speed external LLM APIs (e.g. Groq running Llama-3.3-70B in milliseconds).
- **Extremely Lightweight**: No PyTorch, CUDA, BitsAndBytes, or multi-gigabyte model downloads needed on your machine.
- **Context-Sensitive Vocabulary**: Understands that synonyms are not universally interchangeable; explains subtle connotations, registers, and collocations.
- **Three Specialized Modes**:
  1. **✨ Enhance Phrase**: Elevates ordinary sentences into sophisticated C1/C2 English.
  2. **📚 C2 Synonyms**: Discovers nuanced alternatives with precise definitions, examples, and interchangeability warnings.
  3. **🖋️ Polish (Preserve Voice)**: Polishes prose while strictly preserving the author's authentic personal voice.
- **7 Stylistic Presets**: `Natural C2` (default), `Academic`, `Literary`, `Philosophical`, `Poetic`, `Formal`, and `Concise`.

---

## 📁 Project Structure

```text
llama3-c2-writing-assistant/
│
├── frontend/               # React (Vite) frontend application
├── api.py                  # FastAPI backend
├── llm_client.py           # Provider-agnostic API client (Groq, OpenAI, Custom)
├── prompts.py              # Elite C1/C2 system instructions, modes & style presets
├── requirements-api.txt    # Backend dependencies
├── .env.example            # Environment configuration template
├── app.py                  # Legacy Streamlit local prototype
└── training/               # Optional legacy QLoRA fine-tuning pipeline
```

---

## 🚀 Local Development Setup

### 1. Backend (FastAPI)

1. Create a virtual environment and install dependencies:
   ```bash
   python -m venv .venv
   # Windows: .\.venv\Scripts\activate
   # Mac/Linux: source .venv/bin/activate
   pip install -r requirements-api.txt
   ```
2. Copy `.env.example` to `.env` and configure your keys.
3. Start the API server:
   ```bash
   uvicorn api:app --host 0.0.0.0 --port 8000
   ```
   *The API will run on `http://localhost:8000`. Test it by visiting `http://localhost:8000/health`.*

### 2. Frontend (React + Vite)

1. Navigate to the `frontend` directory:
   ```bash
   cd frontend
   ```
2. Install Node dependencies:
   ```bash
   npm install
   ```
3. Set up the frontend environment variable (in `frontend/.env`):
   ```env
   VITE_API_BASE_URL=http://localhost:8000
   ```
4. Start the development server:
   ```bash
   npm run dev
   ```
   *The UI will be available at `http://localhost:5173`.*

---

## ☁️ Public Deployment Guide

This repository is structured for a two-service deployment on Render without committing any API keys.

The included `render.yaml` can create both services automatically:

- `eloquentedith-api`: FastAPI backend
- `eloquentedith-web`: React/Vite static frontend

### 1. Deploy the Backend (Render)

1. Go to [Render](https://render.com/) and create a new **Web Service**.
2. Connect the GitHub repository containing this code.
3. Use the following configuration:
   - **Name**: `eloquentedith-api`
   - **Root Directory**: leave blank
   - **Runtime**: Python 3
   - **Build Command**: `pip install -r requirements-api.txt`
   - **Start Command**: `uvicorn api:app --host 0.0.0.0 --port $PORT`
   - **Health Check Path**: `/health`
4. Add the following **Environment Variables** in the Render dashboard:
   - `LLM_PROVIDER`: `groq`
   - `LLM_API_KEY`: *(Your secure API key)*
   - `LLM_MODEL`: `qwen/qwen3.8-27b` (or your preferred working model)
   - `ENABLE_API_DOCS`: `false`
   - `FRONTEND_ORIGIN`: `https://eloquentedith-web.onrender.com,capacitor://localhost,https://localhost` (update web domain if Render assigns a different URL; never use `*`)

### 2. Deploy the Frontend (Render Static Site)

1. In the same Render project, create a **Static Site**.
2. Connect the same repository and branch.
3. Use the following configuration:
   - **Name**: `eloquentedith-web`
   - **Root Directory**: `frontend`
   - **Build Command**: `npm ci && npm run build`
   - **Publish Directory**: `dist`
4. Add the following **Environment Variable**:
   - `VITE_API_BASE_URL`: `https://eloquentedith-api.onrender.com` (use the actual backend URL)
5. Deploy the static site.

After both services are deployed, update the backend's `FRONTEND_ORIGIN` to the exact public frontend URL and redeploy the backend.

---

## 🛡️ Security & Privacy

- `.env` files are included in `.gitignore` to prevent committing sensitive API keys.
- **Never expose `LLM_API_KEY` to the frontend JavaScript.** It must remain securely in the backend.
- **Configure CORS properly**: Set the `FRONTEND_ORIGIN` environment variable in production so the API only accepts requests from your deployed frontend domain.

---

## 📱 Native Android & iOS App (Capacitor)

Eloquent Edith also ships as a native installable app with a Grammarly-style Orb:

- **Android:** floating Orb overlay (Kotlin foreground service + `SYSTEM_ALERT_WINDOW`), selection action (`Refine with Eloquent Edith`), Share receiver, Quick Settings tile, optional opt-in Accessibility Live Assist with hard password/OTP/card exclusions, and a manual-paste popover that works with Accessibility OFF.
- **iOS:** custom keyboard extension with the glowing Orb in the top bar, Share Extension, and App Intents for Siri / Action Button / Back Tap. Apple does not allow overlays over other apps, so the Orb lives in the keyboard and in-app.
- **Privacy:** zero draft persistence on every platform. Only non-sensitive Orb settings are stored. Provider keys stay on the FastAPI server.

Full build, signing, store-compliance, and device-test steps live in [MOBILE.md](MOBILE.md).

---

## Legacy Prototype

The previous local prototype built in Streamlit remains available in `app.py`. It can still be used locally for development or quick tests:
```bash
streamlit run app.py
```
